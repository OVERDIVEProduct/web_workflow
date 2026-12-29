import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { dataProof, tools84, withTemporaryMysql } from '../../../scripts/database/local-backup.mjs';
import { schemaContract, schemaChecksum, schemaVersion } from '../src/schemaContract.js';
import { createTeamRepository } from '../src/teamRepository.js';
import { createProjectRepository } from '../src/projectRepository.js';
import { createProjectInvitationRepository } from '../src/projectInvitationRepository.js';
import { notificationInbox } from '../src/sharingNotifications.js';
import { createBoardShareRepository } from '../src/boardModules/boardShareRepository.js';
import { createTeamBoardAclAdapter } from '../src/boardModules/teamBoardAcl.js';
import { createBoardPersistenceService } from '../src/boardModules/index.js';

const script = fileURLToPath(new URL('../../../seeds/seed.js', import.meta.url));
const boards = ['01', '02', '03', '04', '05'].map(suffix => 'board-1766000000000-s14seeds26' + suffix);

test('S26 standard seed covers all ten scenarios and preserves later permission changes', {
  skip: process.env.S26_SEED_MYSQL_TEST !== '1', timeout: 180_000,
}, async () => {
  await withTemporaryMysql(tools84(), async ({ db, options, uuid, scratch }) => {
    assert.equal(options.host, '127.0.0.1');
    assert.notEqual(options.port, 3306);
    for (const table of schemaContract.tables) await db.query(table.ddl);
    await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',
      [schemaVersion, schemaChecksum]);

    // Pass only this disposable server's credentials, never a developer's environment.
    const env = {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, MYSQL_SEED_ISOLATED: 'YES',
      MYSQL_SEED_HOST: options.host, MYSQL_SEED_PORT: String(options.port), MYSQL_SEED_SERVER_UUID: uuid,
      MYSQL_SEED_SERVER_PUBLIC_KEY_PATH: join(scratch, 'data', 'public_key.pem'),
      MYSQL_SEED_USER: options.user, MYSQL_SEED_PASSWORD: options.password, MYSQL_SEED_DATABASE: options.database,
      SEED_TEST_PASSWORD: 'Aa1!' + randomUUID().slice(0,18),
    };
    function run(mode) {
      const result = spawnSync(process.execPath, [script, mode], { env, windowsHide: true, encoding: 'utf8', timeout: 45_000 });
      assert.equal(result.status, 0, 'isolated seed.js ' + mode + ' failed');
      const summary = JSON.parse(result.stdout);
      assert.equal(summary.accounts, 5);
      assert.equal(summary.boards, 10);
      assert.equal(summary.s26.total, 10);
      return summary;
    }
    const initial = run('seed');
    assert.deepEqual(initial.s26, { added: true, total: 10, matched: 10, changed: [] });
    assert.deepEqual(initial.warnings, []);
    const before = await dataProof(db, schemaContract);
    assert.deepEqual(run('check').s26, { ...initial.s26, added: false });
    assert.deepEqual(await dataProof(db, schemaContract), before);

    const [accounts] = await db.query('SELECT id,email FROM user_accounts');
    const [alice, bob, carol, dave, erin] = ['alice', 'bob', 'carol', 'dave', 'erin']
      .map(name => accounts.find(row => row.email === 's14-seed-' + name + '@example.test'));
    const [view, edit, excluded, removed, personal] = boards;
    const [[{ teamId, projectId, removedProject }]] = await db.execute(
      'SELECT p.team_id AS teamId,p.id AS projectId,r.project_id AS removedProject ' +
      'FROM boards b JOIN projects p ON p.id=b.project_id JOIN boards r ON r.id=? WHERE b.id=?', [removed, view]);
    const pool = mysql.createPool({ ...options, connectionLimit: 3 });
    try {
      const teams = createTeamRepository(pool);
      const projects = createProjectRepository(pool);
      const invitations = createProjectInvitationRepository(pool);
      const sharing = createBoardShareRepository(pool);
      const acl = createTeamBoardAclAdapter(pool);
      const roles = user => acl.getBoardRoles(db, boards.map(boardId => ({ boardId, userId: user.id, email: user.email })));
      assert.equal((await teams.list(bob)).find(team => team.id === teamId)?.accessRole, '編輯者');
      assert.equal((await projects.get(bob, projectId)).accessRole, '檢視者');
      await assert.rejects(projects.get(bob, removedProject), { status: 404 });
      assert.deepEqual(await roles(alice), Array(5).fill('owner'));
      assert.deepEqual(await roles(bob), ['viewer', 'editor', null, null, 'guest-editor']);
      assert.deepEqual(await roles(carol), [null, null, null, null, 'guest-viewer']);
      assert.deepEqual(await roles(dave), ['guest-viewer', 'guest-viewer', 'guest-viewer', null, null]);
      assert.deepEqual(await roles(erin), [null, null, null, null, null]);
      assert.ok(!(await teams.list(dave)).some(team => team.id === teamId));
      assert.ok((await invitations.invitations(alice, projectId)).some(i => i.userId === dave.id && i.status === 'accepted'));
      assert.ok((await teams.inbox(carol)).some(i => i.teamId === teamId && i.role === '檢視者' && i.expiresAt === null));
      const pending = (await invitations.inbox(erin)).find(i => i.projectId === projectId);
      assert.equal(pending?.role, '編輯者');
      assert.equal(pending.expiresAt, null);
      assert.ok((await sharing.inbox(dave)).some(i => i.boardId === personal && i.permission === '檢視者' && i.expiresAt === null));
      const personalShare = await sharing.sharing(alice, personal);
      assert.equal(personalShare.teamId, null);
      assert.equal(personalShare.projectId, null);
      for (const [user, kind, id] of [[carol, 'team.invited', teamId], [erin, 'project.invited', projectId], [dave, 'board.invited', personal]]) {
        const { items } = await notificationInbox(db, user, { filter: 'invitations' });
        assert.equal(items.filter(item => item.kind === kind && item.resourceId === id).length, 1);
      }

      const persistence = createBoardPersistenceService(pool);
      const download = (user, boardId) => persistence.exportBoardJson(boardId, {
        userId: user.id, authorizeBoard: (connection, id, action) =>
          acl.authorizeBoard(connection, { boardId: id, userId: user.id, email: user.email, action }),
      });
      await assert.rejects(download(bob, view), { status: 403 });
      await assert.rejects(download(carol, personal), { status: 403 });
      assert.equal((await download(bob, edit)).format, 'overdrive.board');
      assert.equal((await download(bob, personal)).format, 'overdrive.board');

      // Restore through the same conflict and authorization checks used by the UI.
      const { role, source, membershipVersion } = (await projects.members(alice, removedProject)).find(m => m.userId === bob.id);
      assert.equal(role, 'blocked');
      await projects.patchMembers(alice, removedProject, { teamId, changes: [
        { userId: bob.id, role: 'inherit', expected: { role, source, membershipVersion } },
      ] });
      const state = await sharing.sharing(alice, excluded);
      assert.ok(state.memberPermissions.some(m => m.userId === bob.id && m.permission === 'blocked'));
      await sharing.updateRules(alice, excluded, {
        version: state.version, accessMode: state.accessMode, allowedMemberIds: state.allowedMemberIds,
        memberPermissions: state.memberPermissions.filter(m => m.userId !== bob.id),
      });
      assert.deepEqual(await roles(bob), ['viewer', 'editor', 'viewer', 'editor', 'guest-editor']);
      await invitations.respond(erin, pending.id, true);
      assert.equal((await roles(erin))[0], 'guest-editor');
      const changed = await dataProof(db, schemaContract);
      for (const mode of ['seed', 'check']) {
        const summary = run(mode);
        assert.deepEqual(summary.s26, { added: false, total: 10, matched: 5, changed: ['03','04','06','08','10'] });
        assert.ok(summary.warnings.length > 0);
        assert.deepEqual(await dataProof(db, schemaContract), changed);
      }
    } finally {
      await pool.end();
    }
  });
});
