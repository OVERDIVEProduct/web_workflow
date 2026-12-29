import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { schemaContract, schemaChecksum, schemaVersion } from '../src/schemaContract.js';
import { createProjectInvitationRepository } from '../src/projectInvitationRepository.js';
import { createTeamRepository } from '../src/teamRepository.js';
import { createTeamBoardAclAdapter } from '../src/boardModules/teamBoardAcl.js';
import { createMetadataJournal } from '../src/metadataJournal.js';
import { notificationInbox } from '../src/sharingNotifications.js';
import { tools84, withTemporaryMysql } from '../../../scripts/database/local-backup.mjs';

// This test starts its own disposable MySQL 8.4 instance on a random non-3306 port.
// It never reads the developer's .env or personal database.
test('project invitation acceptance preserves a direct board share and revocation blocks stale acceptance',
  { skip: process.env.S26_INVITATION_MYSQL_TEST !== '1' }, async () => {
    await withTemporaryMysql(tools84(), async ({ db, options }) => {
      assert.notEqual(options.port, 3306);
      for (const table of schemaContract.tables) await db.query(table.ddl);
      await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))', [schemaVersion, schemaChecksum]);
      const owner = { id: randomUUID(), email: 'owner@example.test' };
      const guest = { id: randomUUID(), email: 'guest@example.test' };
      const teamId = randomUUID(), projectId = randomUUID();
      const boardId = 'board-s26-project-invite';
      const boardInviteId = randomUUID();
      for (const user of [owner, guest]) await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)', [user.id, user.email, user.email]);
      await db.execute('INSERT INTO teams(id,name,owner_email,owner_user_id) VALUES (?,?,?,?)', [teamId, 'S26 team', owner.email, owner.id]);
      await db.execute("INSERT INTO team_members(team_id,email,role,user_id) VALUES (?,?,'擁有者',?)", [teamId, owner.email, owner.id]);
      await db.execute("INSERT INTO projects(id,team_id,name,owner_user_id,visibility) VALUES (?,?,?,?,'Public')", [projectId, teamId, 'S26 project', owner.id]);
      await db.execute('INSERT INTO boards(id,project_id,created_by_user_id,name,metadata_json) VALUES (?,?,?, ?,?)', [boardId, projectId, owner.id, 'S26 board', '{}']);
      await db.execute(`INSERT INTO board_invitations(id,board_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,origin,created_at,responded_at)
        VALUES (?,?,?,?,?,'編輯者','已接受','live',CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3))`,
      [boardInviteId, boardId, guest.id, guest.email, owner.id]);
      await db.execute(`INSERT INTO board_members(board_id,user_id,source_invitation_id,role,granted_at,updated_at)
        VALUES (?,?,?,'編輯者',CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3))`, [boardId, guest.id, boardInviteId]);
      const pool = {
        execute: (...args) => db.execute(...args),
        async getConnection() {
          return {
            execute: (...args) => db.execute(...args),
            beginTransaction: () => db.beginTransaction(),
            commit: () => db.commit(),
            rollback: () => db.rollback(),
            release() {},
          };
        },
      };
      const journal = createMetadataJournal();
      async function editConcurrently(type, createRepository, scopeId, invitationId) {
        // Two management windows read the same original role. Only one edit should commit.
        const concurrentPool = mysql.createPool({ ...options, connectionLimit: 2 });
        try {
          const editor = createRepository(concurrentPool, { journal });
          const results = await Promise.allSettled([0, 1].map(() => editor.editInvitationRole(owner, scopeId, invitationId, edit)));
          assert.deepEqual(results.map(r => r.status === 'fulfilled' ? 200 : r.reason.status).sort(), [200, 409]);
        } finally { await concurrentPool.end(); }
        const [events] = await db.execute(`SELECT o.recipient_ids FROM audit_logs a JOIN event_outbox o ON o.audit_id=a.id
          WHERE a.resource_id=? AND a.action=?`, [scopeId, type + '.invitation.role.changed']);
        assert.equal(events.length, 1);
        assert.ok(events[0].recipient_ids.includes(guest.id));
        const [notices] = await db.execute('SELECT id FROM notifications WHERE recipient_id=? AND event_kind=? AND event_key=?',
          [guest.id, type + '.invited', invitationId]);
        assert.equal(notices.length, 1, 'the original invitation remains the only notice');
      }
      const repo = createProjectInvitationRepository(pool, { journal });
      const pending = await repo.sendInvite(owner, projectId, { email: guest.email, role: '編輯者', duration: '7d' });
      const edit = { expectedRole: '編輯者', role: '檢視者' };
      const [initial] = await repo.inbox(guest);
      await editConcurrently('project', createProjectInvitationRepository, projectId, pending.id);
      assert.deepEqual(await repo.inbox(guest), [{ ...initial, role: '檢視者' }]);
      assert.equal((await db.execute('SELECT COUNT(*) AS count FROM project_members WHERE project_id=? AND user_id=?', [projectId, guest.id]))[0][0].count, 0);
      assert.equal((await repo.inbox(guest)).length, 1);
      const pendingPage = await notificationInbox(db, guest, { filter: 'invitations' });
      assert.equal(pendingPage.items.find(item => item.kind === 'project.invited')?.projectName, 'S26 project');
      await repo.respond(guest, pending.id, true);
      await assert.rejects(repo.editInvitationRole(owner, projectId, pending.id, edit), { status: 404 });
      const [[grant]] = await db.execute('SELECT role,source FROM project_members WHERE project_id=? AND user_id=?', [projectId, guest.id]);
      assert.deepEqual(grant, { role: '檢視者', source: 'external' });
      const [[rule]] = await db.execute('SELECT is_allowed,role_override FROM board_member_rules WHERE board_id=? AND user_id=?', [boardId, guest.id]);
      assert.equal(rule.is_allowed, 1);
      assert.equal(rule.role_override, '編輯者');
      const [[direct]] = await db.execute('SELECT revoked_at FROM board_members WHERE board_id=? AND user_id=?', [boardId, guest.id]);
      assert.notEqual(direct.revoked_at, null);
      const [[accepted]] = await db.execute('SELECT status,pending_slot FROM project_invitations WHERE id=?', [pending.id]);
      assert.deepEqual(accepted, { status: 'accepted', pending_slot: null });
      await db.execute("UPDATE project_members SET role='blocked' WHERE project_id=? AND user_id=?", [projectId, guest.id]);
      const stale = await repo.sendInvite(owner, projectId, { email: guest.email, role: '編輯者' });
      await repo.revoke(owner, projectId, stale.id);
      await assert.rejects(repo.respond(guest, stale.id, true), { status: 404 });
      const [[blocked]] = await db.execute('SELECT role FROM project_members WHERE project_id=? AND user_id=?', [projectId, guest.id]);
      assert.equal(blocked.role, 'blocked');
      const expired = await repo.sendInvite(owner, projectId, { email: guest.email, role: '檢視者' });
      await db.execute('UPDATE project_invitations SET expires_at=DATE_SUB(CURRENT_TIMESTAMP(3),INTERVAL 1 SECOND) WHERE id=?', [expired.id]);
      await assert.rejects(repo.editInvitationRole(owner, projectId, expired.id, { expectedRole: '檢視者', role: '編輯者' }), { status: 404 });
      const inbox = await notificationInbox(db, guest, { filter: 'invitations' });
      const notice = inbox.items.find(item => item.kind === 'project.expired');
      assert.ok(notice);
      assert.equal(notice.projectName, undefined);
      const noExpiry = await repo.sendInvite(owner, projectId, { email: guest.email, role: '檢視者', duration: 'forever' });
      const [[unlimited]] = await db.execute('SELECT expires_at,pending_slot FROM project_invitations WHERE id=?', [noExpiry.id]);
      assert.equal(unlimited.expires_at, null);
      assert.equal(unlimited.pending_slot, 1);
      const teams = createTeamRepository(pool, { journal });
      const teamInvite = await teams.sendInvite(owner, teamId, { email: guest.email, role: '編輯者', duration: '3d' });
      const [originalTeamInvite] = await teams.invitations(owner, teamId);
      await editConcurrently('team', createTeamRepository, teamId, teamInvite.id);
      assert.deepEqual(await teams.invitations(owner, teamId), [{ ...originalTeamInvite, role: '檢視者' }]);
      const [teamOffer] = await teams.inbox(guest);
      assert.equal(teamOffer.role, '檢視者');
      assert.equal(teamOffer.joinImpact, 'project,removed');
      await teams.revoke(owner, teamId, teamInvite.id);
      await assert.rejects(teams.editInvitationRole(owner, teamId, teamInvite.id, edit), { status: 404 });

      // A board-only share is usable before joining, but a prior explicit
      // removal takes precedence once the user becomes a team member.
      const acl = createTeamBoardAclAdapter(pool);
      const sharedId = 'board-s26-guest', pendingId = 'board-s26-pending';
      const acceptedId = randomUUID(), pendingBoardInvite = randomUUID();
      for (const id of [sharedId, pendingId]) {
        await db.execute("INSERT INTO boards(id,direct_team_id,created_by_user_id,name,metadata_json) VALUES (?,?,?,?,'{}')",
          [id, teamId, owner.id, id]);
      }
      await db.execute(`INSERT INTO board_invitations(id,board_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,origin,created_at,pending_slot)
        VALUES (?,?,?,?,?,'檢視者','已接受','live',CURRENT_TIMESTAMP(3),NULL),(?,?,?,?,?,'檢視者','待接受','live',CURRENT_TIMESTAMP(3),1)`,
        [acceptedId, sharedId, guest.id, guest.email, owner.id, pendingBoardInvite, pendingId, guest.id, guest.email, owner.id]);
      await db.execute(`INSERT INTO board_members(board_id,user_id,source_invitation_id,role,granted_at,updated_at)
        VALUES (?,?,?,'檢視者',CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3))`, [sharedId, guest.id, acceptedId]);
      const shareRole = () => acl.getBoardRole(db, { userId: guest.id, email: guest.email, boardId: sharedId });
      const renewed = await teams.sendInvite(owner, teamId, { email: guest.email, role: '檢視者' });
      const [before] = await teams.inbox(guest);
      assert.equal(before.joinImpact, 'project,board,removed');
      await db.execute("INSERT INTO board_member_rules(board_id,user_id,is_allowed,role_override) VALUES (?,?,0,'blocked')", [sharedId, guest.id]);
      assert.equal(await shareRole(), 'guest-viewer');
      await assert.rejects(teams.respond(guest, renewed.id, true, before.role, before.joinImpact), { status: 409 });
      assert.equal(await shareRole(), 'guest-viewer');
      assert.equal((await repo.inbox(guest)).length, 1);
      const [reviewed] = await teams.inbox(guest);
      assert.equal(reviewed.joinImpact, 'project,board,removed,lostShare');
      await teams.respond(guest, renewed.id, true, reviewed.role, reviewed.joinImpact);
      assert.equal(await shareRole(), null);
      assert.equal((await repo.inbox(guest)).length, 0);
      const [[closed]] = await db.execute('SELECT status,pending_slot FROM board_invitations WHERE id=?', [pendingBoardInvite]);
      assert.deepEqual(closed, { status: '已撤銷', pending_slot: null });
      const [[projectState]] = await db.execute('SELECT role FROM project_members WHERE project_id=? AND user_id=?', [projectId, guest.id]);
      assert.equal(projectState.role, 'blocked');
    });
  });
