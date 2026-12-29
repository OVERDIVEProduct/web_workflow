import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { tools84, withTemporaryMysql } from '../../../scripts/database/local-backup.mjs';
import { createTeamRepository } from '../src/teamRepository.js';
import { createMetadataJournal } from '../src/metadataJournal.js';
import { createProjectRepository } from '../src/projectRepository.js';
import { createProjectInvitationRepository } from '../src/projectInvitationRepository.js';
import { createTeamBoardAclAdapter } from '../src/boardModules/teamBoardAcl.js';
import { createBoardPersistenceService } from '../src/boardModules/index.js';
import { createBoardShareRepository, TEAM_ACCESS } from '../src/boardModules/boardShareRepository.js';
import { assertSchemaVersion, schemaChecksum, schemaContract, schemaVersion } from '../src/schemaContract.js';

// This test starts its own MySQL 8.4 server with a new data directory and random port.
// It never reads MYSQL_* developer credentials or connects to an existing instance.
test('S26 team, project and board permissions survive invitations, removal and rejoining', {
  skip: process.env.S26_MYSQL_TEST !== '1', timeout: 180_000,
}, async () => {
  await withTemporaryMysql(tools84(), async ({ db, options }) => {
    assert.equal(options.host, '127.0.0.1');
    assert.notEqual(options.port, 3306);
    for (const table of schemaContract.tables) await db.query(table.ddl);
    await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',
      [schemaVersion, schemaChecksum]);
    await assertSchemaVersion(db);
    const pool = mysql.createPool({ ...options, connectionLimit: 4 });
    try {
      const people = Object.fromEntries(['owner', 'bob', 'carol', 'dave'].map(name => [name, {
        id: randomUUID(), email: `${name}-${randomUUID()}@example.test`,
      }]));
      for (const [name, person] of Object.entries(people)) {
        await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)',
          [person.id, person.email, name]);
      }
      const { owner, bob, carol, dave } = people;
      const teamId = randomUUID(), projectId = randomUUID(), excludedProjectId = randomUUID();
      const boardId = `board-${randomUUID()}`, excludedBoardId = `board-${randomUUID()}`;
      await db.execute('INSERT INTO teams(id,name,owner_email,owner_user_id) VALUES (?,?,?,?)',
        [teamId, 'S26 isolated team', owner.email, owner.id]);
      for (const [person, role] of [[owner, '擁有者'], [bob, '編輯者']]) {
        await db.execute('INSERT INTO team_members(team_id,email,role,user_id) VALUES (?,?,?,?)',
          [teamId, person.email, role, person.id]);
      }
      for (const [id, name] of [[projectId, 'Main'], [excludedProjectId, 'Excluded']]) {
        await db.execute("INSERT INTO projects(id,team_id,name,owner_user_id,visibility) VALUES (?,?,?,?,'Public')",
          [id, teamId, name, owner.id]);
      }
      for (const [id, project] of [[boardId, projectId], [excludedBoardId, excludedProjectId]]) {
        await db.execute("INSERT INTO boards(id,project_id,created_by_user_id,name,metadata_json) VALUES (?,?,?,?, '{}')",
          [id, project, owner.id, 'S26 isolated board']);
      }
      const teams = createTeamRepository(pool);
      const projects = createProjectRepository(pool);
      const invitations = createProjectInvitationRepository(pool);
      const sharing = createBoardShareRepository(pool);
      const acl = createTeamBoardAclAdapter(pool);
      const persistence = createBoardPersistenceService(pool);
      const roleOf = (person, board = boardId) => acl.getBoardRole(pool, {
        boardId: board, userId: person.id, email: person.email,
      });
      const exportActor = person => ({ userId: person.id,
        authorizeBoard: (connection, id, action) => acl.authorizeBoard(connection, {
          boardId: id, userId: person.id, email: person.email, action,
        }),
      });
      assert.equal(await roleOf(bob), 'editor');

      // Project override, exclusion, then explicit return to inherited team role.
      await db.execute("INSERT INTO project_members(project_id,user_id,role,source) VALUES (?,?,'檢視者','team')",
        [projectId, bob.id]);
      assert.equal(await roleOf(bob), 'viewer');
      await persistence.loadReactFlowBoardGraph(boardId, exportActor(bob));
      await assert.rejects(persistence.exportBoardJson(boardId, exportActor(bob)), { status: 403 });
      async function changeProjectRole(nextRole) {
        const grant = (await projects.members(owner, projectId)).find(row => row.userId === bob.id);
        assert.ok(grant);
        await projects.patchMembers(owner, projectId, {
          teamId, changes: [{ userId: bob.id, role: nextRole, expected: {
            role: grant.role, source: grant.source, membershipVersion: grant.membershipVersion,
          } }],
        });
      }
      await changeProjectRole('編輯者');
      assert.equal(await roleOf(bob), 'editor');
      assert.equal((await persistence.exportBoardJson(boardId, exportActor(bob))).format, 'overdrive.board');
      await changeProjectRole(null);
      assert.equal(await roleOf(bob), null);
      await assert.rejects(projects.update(owner, projectId, {
        name: 'Main', teamId, ownerEmail: bob.email,
      }), { status: 409, code: 'PROJECT_OWNER_EXCLUDED' });
      assert.equal(await roleOf(bob), null);
      await changeProjectRole('inherit');
      assert.equal(await roleOf(bob), 'editor');

      // Board exclusion is independent of the Project role and can be reset.
      async function setBoardRule(person, permission) {
        const current = await sharing.sharing(owner, boardId);
        await sharing.updateRules(owner, boardId, {
          version: current.version, accessMode: TEAM_ACCESS, allowedMemberIds: [],
          memberPermissions: permission ? [{ userId: person.id, permission }] : [],
        });
      }
      await setBoardRule(bob, 'blocked');
      assert.equal(await roleOf(bob), null);
      await setBoardRule(bob, null);
      assert.equal(await roleOf(bob), 'editor');

      // A pre-017 project guest could already have a different role on one
      // board. Show it once, and retire the old grant only upon an explicit save.
      const legacy = { id: randomUUID(), email: randomUUID() + '@example.test' };
      await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)',
        [legacy.id, legacy.email, 'Legacy']);
      const oldShare = await sharing.invite(owner, boardId, { email: legacy.email, permission: '編輯者' });
      await sharing.respond(legacy, oldShare.id, true);
      await db.execute("INSERT INTO project_members(project_id,user_id,role,source) VALUES (?,?,'檢視者','external')",
        [projectId, legacy.id]);
      assert.equal(await roleOf(legacy), 'guest-editor');
      const previous = await sharing.sharing(owner, boardId);
      assert.equal(previous.members.find(member => member.userId === legacy.id).currentRole, 'guest-editor');
      assert.equal(previous.memberPermissions.find(rule => rule.userId === legacy.id).permission, '編輯者');
      const directGrant = async () => (await db.execute(
        'SELECT revoked_at FROM board_members WHERE board_id=? AND user_id=?', [boardId, legacy.id]))[0][0];
      assert.equal((await directGrant()).revoked_at, null);
      await setBoardRule(legacy, null);
      assert.equal(await roleOf(legacy), 'guest-viewer');
      assert.ok((await directGrant()).revoked_at);

      // A non-team member accepts a Project invitation; joining the team later
      // must preserve the external Project role and an explicit Board exclusion.
      const projectInvite = await invitations.sendInvite(owner, projectId, {
        email: carol.email, role: '檢視者', duration: '7d',
      });
      await invitations.respond(carol, projectInvite.id, true);
      assert.equal(await roleOf(carol), 'guest-viewer');
      await setBoardRule(carol, 'blocked');
      assert.equal(await roleOf(carol), null);
      const staleProjectInvite = randomUUID(), staleBoardInvite = randomUUID();
      await db.execute(`INSERT INTO project_invitations
        (id,project_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,created_at,pending_slot)
        VALUES (?,?,?,?,?,?,'pending',CURRENT_TIMESTAMP(3),1)`,
      [staleProjectInvite, excludedProjectId, carol.id, carol.email, owner.id, '檢視者']);
      await db.execute(`INSERT INTO board_invitations
        (id,board_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,origin,created_at,pending_slot)
        VALUES (?,?,?,?,?,?,?,'direct',CURRENT_TIMESTAMP(3),1)`,
      [staleBoardInvite, excludedBoardId, carol.id, carol.email, owner.id, '檢視者', '待接受']);
      const teamInvite = await teams.sendInvite(owner, teamId, { email: carol.email, role: '檢視者' });
      await teams.respond(carol, teamInvite.id, true);
      const [[closedChildInvites]] = await db.execute(`SELECT
        (SELECT status FROM project_invitations WHERE id=?) AS projectStatus,
        (SELECT pending_slot FROM project_invitations WHERE id=?) AS projectSlot,
        (SELECT status FROM board_invitations WHERE id=?) AS boardStatus,
        (SELECT pending_slot FROM board_invitations WHERE id=?) AS boardSlot`,
      [staleProjectInvite, staleProjectInvite, staleBoardInvite, staleBoardInvite]);
      assert.deepEqual(closedChildInvites, {
        projectStatus: 'revoked', projectSlot: null, boardStatus: '已撤銷', boardSlot: null,
      });
      const [[carolProject]] = await db.execute('SELECT role,source FROM project_members WHERE project_id=? AND user_id=?',
        [projectId, carol.id]);
      assert.deepEqual(carolProject, { role: '檢視者', source: 'external' });
      assert.equal(await roleOf(carol), null);
      await setBoardRule(carol, null);
      assert.equal(await roleOf(carol), 'viewer');

      // Team removal revokes all descendant direct grants, pending invitations
      // and requests, while explicit denial survives a later re-invitation.
      await db.execute("INSERT INTO project_members(project_id,user_id,role,source) VALUES (?,?,'blocked','team')",
        [excludedProjectId, bob.id]);
      await db.execute('INSERT INTO board_member_rules(board_id,user_id,is_allowed,role_override) VALUES (?,?,0,?)',
        [excludedBoardId, bob.id, 'blocked']);
      const acceptedBoardInvite = randomUUID(), pendingBoardInvite = randomUUID();
      for (const [id, status, pendingSlot] of [[acceptedBoardInvite, '已接受', null], [pendingBoardInvite, '待接受', 1]]) {
        await db.execute(`INSERT INTO board_invitations
          (id,board_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,origin,created_at,pending_slot)
          VALUES (?,?,?,?,?,?,?,'direct',CURRENT_TIMESTAMP(3),?)`,
        [id, boardId, bob.id, bob.email, owner.id, '編輯者', status, pendingSlot]);
      }
      await db.execute(`INSERT INTO board_members(board_id,user_id,source_invitation_id,role,granted_at,updated_at)
        VALUES (?,?,?,'編輯者',CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3))`,
      [boardId, bob.id, acceptedBoardInvite]);
      const pendingProjectInvite = randomUUID();
      await db.execute(`INSERT INTO project_invitations
        (id,project_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,created_at,pending_slot)
        VALUES (?,?,?,?,?,?,'pending',CURRENT_TIMESTAMP(3),1)`,
      [pendingProjectInvite, projectId, bob.id, bob.email, owner.id, '編輯者']);
      const requestId = randomUUID();
      await db.execute("INSERT INTO board_access_requests(id,board_id,user_id,role,reason,status,pending_slot) VALUES (?,?,?,'編輯者','','pending',1)",
        [requestId, boardId, bob.id]);
      await teams.memberChange(owner, teamId, bob.id, null, true);
      assert.equal(await roleOf(bob), null);
      const [[afterRemoval]] = await db.execute(`SELECT
        (SELECT COUNT(*) FROM project_members WHERE project_id=? AND user_id=? AND role<>'blocked') AS grants,
        (SELECT COUNT(*) FROM board_members WHERE board_id=? AND user_id=? AND revoked_at IS NULL) AS boardGrants,
        (SELECT COUNT(*) FROM board_member_rules WHERE board_id=? AND user_id=? AND role_override='blocked') AS exclusions,
        (SELECT status FROM board_invitations WHERE id=?) AS boardInvite,
        (SELECT status FROM project_invitations WHERE id=?) AS projectInvite,
        (SELECT status FROM board_access_requests WHERE id=?) AS requestStatus`,
      [projectId, bob.id, boardId, bob.id, excludedBoardId, bob.id, pendingBoardInvite, pendingProjectInvite, requestId]);
      assert.equal(afterRemoval.grants, 0);
      assert.equal(afterRemoval.boardGrants, 0);
      assert.equal(afterRemoval.exclusions, 1);
      assert.equal(afterRemoval.boardInvite, '已撤銷');
      assert.equal(afterRemoval.projectInvite, 'revoked');
      assert.equal(afterRemoval.requestStatus, 'cancelled');
      const [[excludedProjectGrant]] = await db.execute('SELECT role,source FROM project_members WHERE project_id=? AND user_id=?',
        [excludedProjectId, bob.id]);
      assert.deepEqual(excludedProjectGrant, { role: 'blocked', source: 'external' });
      const reinviteProject = await invitations.sendInvite(owner, excludedProjectId, {
        email: bob.email, role: '檢視者',
      });
      await invitations.respond(bob, reinviteProject.id, true);
      const [[restoredProjectGrant]] = await db.execute('SELECT role,source FROM project_members WHERE project_id=? AND user_id=?',
        [excludedProjectId, bob.id]);
      assert.deepEqual(restoredProjectGrant, { role: '檢視者', source: 'external' });
      assert.equal(await roleOf(bob, excludedBoardId), null);
      const rejoin = await teams.sendInvite(owner, teamId, { email: bob.email, role: '檢視者' });
      await teams.respond(bob, rejoin.id, true);
      assert.equal(await roleOf(bob), 'viewer');
      assert.equal(await roleOf(bob, excludedBoardId), null);

      // Accepted board-only shares must not vanish when the recipient later
      // joins the Team. An existing board block and legacy Private Project
      // still deny access until their own parent ACL allows it.
      const directTeamBoard = `board-${randomUUID()}`;
      const privateProject = randomUUID(), privateBoard = `board-${randomUUID()}`;
      await db.execute(`INSERT INTO boards(id,direct_team_id,created_by_user_id,name,metadata_json,access_mode)
        VALUES (?,?,?,?,'{}','僅限指定成員')`,
      [directTeamBoard, teamId, owner.id, 'S26 restricted direct team board']);
      await db.execute("INSERT INTO projects(id,team_id,name,owner_user_id,visibility) VALUES (?,?,?,?,'Private')",
        [privateProject, teamId, 'Legacy private', owner.id]);
      await db.execute("INSERT INTO boards(id,project_id,created_by_user_id,name,metadata_json) VALUES (?,?,?,?, '{}')",
        [privateBoard, privateProject, owner.id, 'S26 legacy private board']);
      for (const [id, role] of [[directTeamBoard, '編輯者'], [boardId, '編輯者'],
        [privateBoard, '編輯者'], [excludedBoardId, '檢視者']]) {
        const invitation = await sharing.invite(owner, id, { email: dave.email, permission: role });
        await sharing.respond(dave, invitation.id, true);
      }
      assert.equal(await roleOf(dave, directTeamBoard), 'guest-editor');
      assert.equal(await roleOf(dave, boardId), 'guest-editor');
      assert.equal(await roleOf(dave, privateBoard), 'guest-editor');
      await db.execute("INSERT INTO board_member_rules(board_id,user_id,is_allowed,role_override) VALUES (?,?,0,'blocked')",
        [excludedBoardId, dave.id]);
      const daveTeamInvite = await teams.sendInvite(owner, teamId, { email: dave.email, role: '檢視者' });
      await teams.respond(dave, daveTeamInvite.id, true);
      assert.equal(await roleOf(dave, directTeamBoard), 'editor');
      assert.equal(await roleOf(dave, boardId), 'editor');
      assert.equal(await roleOf(dave, privateBoard), null);
      assert.equal(await roleOf(dave, excludedBoardId), null);
      const [[migrated]] = await db.execute(`SELECT
        (SELECT role_override FROM board_member_rules WHERE board_id=? AND user_id=?) AS directRole,
        (SELECT role_override FROM board_member_rules WHERE board_id=? AND user_id=?) AS privateRole,
        (SELECT role_override FROM board_member_rules WHERE board_id=? AND user_id=?) AS blockedRole,
        (SELECT COUNT(*) FROM board_members WHERE board_id=? AND user_id=? AND revoked_at IS NULL) AS directGrants`,
      [directTeamBoard, dave.id, privateBoard, dave.id, excludedBoardId, dave.id, directTeamBoard, dave.id]);
      assert.equal(migrated.directRole, '編輯者');
      assert.equal(migrated.privateRole, '編輯者');
      assert.equal(migrated.blockedRole, 'blocked');
      assert.equal(migrated.directGrants, 0);
      await db.execute("INSERT INTO project_members(project_id,user_id,role,source) VALUES (?,?,'檢視者','team')",
        [privateProject, dave.id]);
      assert.equal(await roleOf(dave, privateBoard), 'editor');
    await verifyInvitationAuthority({ db, pool, owner, bob, carol, dave, roleOf });
    } finally {
      await pool.end();
    }
  });
});

async function verifyInvitationAuthority({ db, pool, owner, bob, carol, dave, roleOf }) {
  const journal = createMetadataJournal();
  const teams = createTeamRepository(pool, { journal });
  const projects = createProjectRepository(pool, { journal });
  const invitations = createProjectInvitationRepository(pool, { journal });
  const sharing = createBoardShareRepository(pool, { journal });
  const { id: teamId } = await teams.create(owner, { name: 'Invitation authority' });
  const { id: projectId } = await projects.create(owner, { teamId, name: 'Sharing' });
  const { id: otherId } = await projects.create(owner, { teamId, name: 'Other' });
  const board = randomUUID(), other = randomUUID();
  for (const [id, project] of [[board, projectId], [other, otherId]]) {
    await db.execute("INSERT INTO boards(id,project_id,created_by_user_id,name,metadata_json) VALUES (?,?,?,?, '{}')",
      [id, project, owner.id, 'Invitation board']);
  }
  const join = async id => {
    const invite = await teams.sendInvite(owner, id, { email: bob.email, role: '編輯者' });
    await teams.respond(bob, invite.id, true);
  };
  const exclude = async id => {
    const roster = (await teams.list(owner)).find(t => t.id === teamId).members;
    const { membershipVersion } = roster.find(m => m.userId === bob.id);
    await projects.patchMembers(owner, id, { teamId, changes: [{
      expected: null, userId: bob.id, email: bob.email, role: null, membershipVersion,
    }] });
  };
  const setOverride = async permission => {
    const { version } = await sharing.sharing(owner, board);
    await sharing.updateRules(owner, board, { version, accessMode: TEAM_ACCESS, allowedMemberIds: [],
      memberPermissions: permission ? [{ userId: bob.id, permission }] : [] });
  };
  const inviteProject = (actor, id = projectId) => invitations.sendInvite(actor, id, { email: carol.email, role: '檢視者' });
  const inviteBoard = (actor, id = board, target = carol) => sharing.invite(actor, id, { email: target.email, permission: '檢視者' });
  const state = async (project, sheet, expected) => {
    const [[row]] = await db.execute(`SELECT p.status AS projectStatus,p.pending_slot AS projectSlot,
      b.status AS boardStatus,b.pending_slot AS boardSlot
      FROM project_invitations p JOIN board_invitations b ON b.id=? WHERE p.id=?`, [sheet.id, project.id]);
    assert.deepEqual([row.projectStatus, row.projectSlot, row.boardStatus, row.boardSlot], expected);
  };
  const revoked = ['revoked', null, '已撤銷', null];
  await join(teamId);
  const accepted = await inviteBoard(bob, board, dave);
  await sharing.respond(dave, accepted.id, true);
  const first = await inviteProject(bob), second = await inviteBoard(bob);
  const ownProject = await inviteProject(owner, otherId), ownBoard = await inviteBoard(owner, other);
  await setOverride('編輯者');
  await teams.memberChange(owner, teamId, bob.id, '檢視者');
  // Bob still manages this board via an explicit rule, but no longer manages the project.
  await state(first, second, ['revoked', null, '待接受', 1]);
  const [notices] = await db.execute("SELECT resource_id FROM notifications WHERE recipient_id=? AND event_kind='project.revoked' AND event_key=?",
    [carol.id, first.id]);
  assert.deepEqual(notices, [{ resource_id: projectId }]);
  await setOverride(null);
  await state(first, second, revoked);
  await teams.memberChange(owner, teamId, bob.id, '編輯者');
  await assert.rejects(sharing.respond(carol, second.id, true), { status: 404 });
  await assert.rejects(invitations.respond(carol, first.id, true), { status: 404 });

  const projectInvite = await inviteProject(bob), boardInvite = await inviteBoard(bob);
  await exclude(projectId);
  await state(projectInvite, boardInvite, revoked);
  assert.equal(await roleOf(carol, board), null);
  assert.equal(await roleOf(dave, board), 'guest-viewer');

  // Simulate invitations written by previous releases. A failed acceptance must free the slot.
  async function legacy() {
    const project = await inviteProject(owner), sheet = await inviteBoard(owner);
    await db.execute('UPDATE project_invitations SET invited_by_user_id=? WHERE id=?', [bob.id, project.id]);
    await db.execute('UPDATE board_invitations SET invited_by_user_id=? WHERE id=?', [bob.id, sheet.id]);
    return [project, sheet];
  }
  const [oldProject, oldBoard] = await legacy();
  assert.equal((await invitations.inbox(carol)).some(item => item.id === oldProject.id), false);
  assert.equal((await invitations.invitations(owner, projectId)).some(item => item.id === oldProject.id), false);
  assert.equal((await sharing.inbox(carol)).some(item => item.id === oldBoard.id), false);
  assert.equal((await sharing.own(carol, board)).invitationId, null);
  assert.equal((await sharing.sharing(owner, board)).guests.some(item => item.id === oldBoard.id), false);
  await state(oldProject, oldBoard, ['pending', 1, '待接受', 1]);
  await assert.rejects(sharing.respond(carol, oldBoard.id, true), { status: 409 });
  await assert.rejects(invitations.respond(carol, oldProject.id, true), { status: 409 });
  await state(oldProject, oldBoard, revoked);
  assert.equal(await roleOf(carol, board), null);
  const [staleProject, staleBoard] = await legacy();
  await inviteProject(owner);
  await inviteBoard(owner);
  await state(staleProject, staleBoard, revoked);
  await assert.rejects(inviteProject(owner), { status: 409 });
  await assert.rejects(inviteBoard(owner), { status: 409 });

  // A block alone does not prevent moving an empty project. A move cannot grant Bob ownership.
  const { id: empty } = await projects.create(owner, { teamId, name: 'Empty' });
  const { id: target } = await teams.create(owner, { name: 'Destination' });
  const { id: ownedByBob } = await teams.create(bob, { name: 'Bob destination' });
  const ownerInvite = await teams.sendInvite(bob, ownedByBob, { email: owner.email, role: '編輯者' });
  await teams.respond(owner, ownerInvite.id, true);
  await exclude(empty);
  await assert.rejects(projects.update(owner, empty, { teamId: ownedByBob, name: 'Empty' }), { code: 'PROJECT_DESTINATION_OWNER_EXCLUDED' });
  const moveInvite = await inviteProject(owner, empty);
  await assert.rejects(projects.update(owner, empty, { teamId: target, name: 'Empty' }), { status: 409 });
  await db.execute('UPDATE project_invitations SET invited_by_user_id=? WHERE id=?', [bob.id, moveInvite.id]);
  await projects.update(owner, empty, { teamId: target, name: 'Empty' });
  await join(target);
  await assert.rejects(projects.get(bob, empty), { status: 404 });
  assert.equal((await projects.get(owner, empty)).teamId, target);

  const outgoing = await invitations.sendInvite(bob, otherId, { email: dave.email, role: '編輯者' });
  const pending = await inviteBoard(bob, other, dave);
  await teams.memberChange(owner, teamId, bob.id, null, true);
  await state(outgoing, pending, revoked);
  await state(ownProject, ownBoard, ['pending', 1, '待接受', 1]);
  assert.equal(await roleOf(dave, board), 'guest-viewer');
  await assert.rejects(sharing.respond(dave, pending.id, true), { status: 404 });
  await assert.rejects(invitations.respond(dave, outgoing.id, true), { status: 404 });
}
