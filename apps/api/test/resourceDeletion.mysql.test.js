import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { tools84, withTemporaryMysql } from '../../../scripts/database/local-backup.mjs';
import { assertSchemaVersion, schemaChecksum, schemaContract, schemaVersion } from '../src/schemaContract.js';
import { createTeamRepository } from '../src/teamRepository.js';
import { createProjectRepository } from '../src/projectRepository.js';
import { createProjectInvitationRepository } from '../src/projectInvitationRepository.js';
import { createTeamBoardAclAdapter } from '../src/boardModules/teamBoardAcl.js';
import { createBoardPersistenceService } from '../src/boardModules/index.js';

// Opt in to a new, disposable MySQL 8.4 instance. Never use the developer's database.
test('resource deletion checks current ownership even after a list has been loaded', {
  skip: process.env.RESOURCE_DELETION_MYSQL_TEST !== '1', timeout: 180_000,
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
      const teams = createTeamRepository(pool);
      const projects = createProjectRepository(pool);
      const acl = createTeamBoardAclAdapter(pool);
      const persistence = createBoardPersistenceService(pool);
      async function account(name) {
        const id = randomUUID(), email = `${name}@example.test`;
        await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)', [id, email, name]);
        return { id, email };
      }
      const owner = await account('owner'), bob = await account('bob');
      const carol = await account('carol'), external = await account('external');
      const { id: teamId } = await teams.create(owner, { name: 'Deletion checks' });
      for (const person of [bob, carol]) {
        const invite = await teams.sendInvite(owner, teamId, { email: person.email, role: '編輯者' });
        await teams.respond(person, invite.id, true);
      }
      const { id: projectId } = await projects.create(owner, { teamId, name: 'Project', ownerEmail: bob.email });
      const invitations = createProjectInvitationRepository(pool);
      const invite = await invitations.sendInvite(owner, projectId, { email: external.email, role: '編輯者', duration: '7d' });
      await invitations.respond(external, invite.id, true);
      for (const person of [carol, external]) {
        const info = await projects.get(person, projectId);
        assert.equal(info.canManage, true);
        assert.equal(info.canDelete, false);
        await assert.rejects(projects.remove(person, projectId), { status: 403 });
        await assert.rejects(projects.update(person, projectId, {
          teamId, name: info.name, ownerEmail: person.email,
        }), { status: 403 });
      }
      await projects.update(carol, projectId, { teamId, name: 'Updated' });
      assert.equal((await projects.get(owner, projectId)).ownerUserId, bob.id);
      assert.equal((await projects.list(bob)).find(p => p.id === projectId).canDelete, true);

      function actor({ id: userId, email }) {
        return {
          userId, personalBoard: true,
          authorizeProjectCreate: (connection, projectId, action) =>
            acl.authorizeProjectCreate(connection, { userId, email, projectId, action }),
          authorizeBoard: (connection, boardId, action) =>
            acl.authorizeBoard(connection, { userId, email, boardId, action }),
        };
      }
      const listed = async (person, id) => (await acl.listBoards(pool, {
        userId: person.id, email: person.email,
      })).find(board => board.id === id);
      const create = async (person, name, projectId) =>
        (await persistence.createReactFlowBoard({ name, projectId }, actor(person))).boardId;
      const personal = await create(carol, 'Personal', null);
      assert.equal((await listed(carol, personal)).canDelete, true);
      await assert.rejects(persistence.deleteBoard(personal, actor(owner)), { status: 403 });
      await persistence.deleteBoard(personal, actor(carol));

      const board = await create(carol, 'Internal', projectId);
      const other = await create(external, 'External', projectId);
      assert.equal((await listed(bob, board)).canMove, false);
      for (const person of [owner, bob, carol]) assert.equal((await listed(person, board)).canDelete, true);
      for (const person of [carol, external]) {
        assert.equal((await listed(person, other)).canDelete, false);
        await assert.rejects(persistence.deleteBoard(other, actor(person)), { status: 403 });
      }
      await assert.rejects(teams.remove(owner, teamId), { status: 409 });
      await assert.rejects(projects.remove(bob, projectId), { status: 409 });
      await persistence.deleteBoard(other, actor(bob));
      await projects.update(owner, projectId, { teamId, name: 'Team owned', ownerEmail: '' });
      assert.equal((await listed(bob, board)).canDelete, false);
      await assert.rejects(persistence.deleteBoard(board, actor(bob)), { status: 403 });
      await teams.memberChange(owner, teamId, carol.id, '檢視者');
      assert.equal((await listed(carol, board)).canDelete, false);
      await assert.rejects(persistence.deleteBoard(board, actor(carol)), { status: 403 });
      await teams.memberChange(owner, teamId, carol.id, '編輯者');
      await persistence.deleteBoard(board, actor(carol));
      await assert.rejects(projects.remove(bob, projectId), { status: 403 });
      const remaining = async () => (await db.execute('SELECT deleted_at FROM boards WHERE project_id=?', [projectId]))[0];
      const deleted = await remaining();
      assert.equal(deleted.length, 2);
      assert.ok(deleted.every(row => row.deleted_at));
      await projects.remove(owner, projectId);
      assert.deepEqual(await remaining(), []);
      await assert.rejects(teams.remove(bob, teamId), { status: 403 });

      // A legacy team board has no project. Soft deletion must not leave the
      // parent team eligible for hard deletion while the board still exists.
      const direct = 'board-' + randomUUID();
      await db.execute('INSERT INTO boards(id,created_by_user_id,name,metadata_json,direct_team_id) VALUES (?,?,?,?,?)',
        [direct, carol.id, 'Direct', '{}', teamId]);
      assert.equal((await listed(owner, direct)).canDelete, true);
      assert.equal((await listed(carol, direct)).canDelete, true);
      assert.equal((await listed(bob, direct)).canDelete, false);
      await assert.rejects(persistence.deleteBoard(direct, actor(bob)), { status: 403 });
      await assert.rejects(teams.remove(owner, teamId), { status: 409 });
      await persistence.deleteBoard(direct, actor(owner));
      await assert.rejects(teams.remove(owner, teamId), { status: 409 });
      const empty = await teams.create(owner, { name: 'Empty team' });
      await teams.remove(owner, empty.id);
    } finally {
      await pool.end();
    }
  });
});
