import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dataProof, tools84, withTemporaryMysql } from '../../../scripts/database/local-backup.mjs';
import { schemaChecksum, schemaContract, schemaVersion } from '../src/schemaContract.js';
import { registerAccount } from '../src/registerAccount.js';
import { MysqlBoardRepository } from '../src/boardModules/index.js';
import { createTeamBoardAclAdapter } from '../src/boardModules/teamBoardAcl.js';
import { addBoard, prepareDemo } from '../../../seeds/seed-demo.js';
import { discussionBoard } from '../../../seeds/demo-graphs.js';
import { demoBoards, demoTeams } from '../../../seeds/demo-workspace.js';

const skip = process.env.OVERDRIVE_DEMO_SEED_TEST !== '1';
const teamId = '8165b084-9c4b-4ecc-bbfd-0b5a8b1c0151';
const projectId = '7a6cc613-57a7-4416-9ca2-65c397fd0152';
const oldBoards = ['01', '02', '03'].map(n => 'board-1766000000000-oddemo' + n);
const testPassword = () => 'Aa1' + randomUUID().slice(0, 18);

// Never use .env, an installed MySQL service or the interactive seed launcher.
async function isolated(run) {
  await withTemporaryMysql(tools84(), async ({ db, options }) => {
    assert.equal(options.host, '127.0.0.1');
    assert.notEqual(options.port, 3306);
    for (const table of schemaContract.tables) await db.query(table.ddl);
    await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',
      [schemaVersion, schemaChecksum]);
    const password = testPassword();
    async function seed(checkOnly = false, input = password) {
      await db.query(checkOnly ? 'START TRANSACTION READ ONLY' : 'START TRANSACTION');
      try {
        const result = await prepareDemo(db, input, checkOnly);
        await db.commit();
        return result;
      } catch (error) {
        await db.rollback();
        throw error;
      }
    }
    await run(db, seed, password);
  });
}

async function verifyCounts(db) {
  const proof = await dataProof(db, schemaContract);
  for (const [table, count] of Object.entries({
    user_accounts: 5, teams: 4, projects: 8, boards: 28, workflows: 28, board_yjs_snapshots: 28,
  })) assert.equal(proof[table].count, count, table);
  return proof;
}

test('Demo creates five accounts, is idempotent and never re-grants revoked access', { skip }, async () => {
  await isolated(async (db, seed) => {
    await assert.rejects(seed(true));
    const result = await seed();
    assert.equal(result.members.length, 5);
    assert.equal(result.boards.length, 28);
    assert.equal(result.verifiedWorkflows, 12);
    assert.deepEqual(result.warnings, []);
    const before = await verifyCounts(db);
    const [accounts] = await db.execute('SELECT id,email FROM user_accounts');
    const [owner, editor, viewer, memberD, guest] = ['demo','edit','view','member','guest']
      .map(name => accounts.find(a => a.email === name + '@od.test'));
    const access = createTeamBoardAclAdapter(db);
    for (const board of demoBoards) {
      const subjects = [owner,editor,viewer,memberD,guest].map(account =>
        ({ boardId: board.id, userId: account.id, email: account.email }));
      const crossTeam = ['星選電商團隊','活動企劃小組'].includes(board.project?.team.name);
      const expected = board.project
        ? ['owner','editor','viewer',crossTeam ? 'editor' : board.key === 'discussion' ? 'guest-editor' : null,
          board.key === 'architecture' ? 'guest-viewer' : null]
        : ['owner',null,null,null,null];
      assert.deepEqual(await access.getBoardRoles(db, subjects), expected, board.key);
    }
    const [[{ armed }]] = await db.execute("SELECT COUNT(*) AS armed FROM board_modules WHERE module_type='workflow-trigger'");
    assert.equal(armed, 0);
    const [flows] = await db.execute('SELECT graph_json FROM workflows');
    const kinds = flows.flatMap(({ graph_json }) => (typeof graph_json === 'string' ? JSON.parse(graph_json) : graph_json).nodes)
      .map(node => node.type);
    for (const type of ['manualTrigger','webhookTrigger','scheduleTrigger']) {
      assert.equal(kinds.filter(k => k === type).length, 4, type);
    }
    assert.equal((await seed(true)).verifiedWorkflows, 12);
    assert.deepEqual((await seed()).warnings, []);
    await assert.rejects(seed(false, testPassword()));
    assert.deepEqual(await dataProof(db, schemaContract), before);

    const email = 'member@od.test';
    const [[member]] = await db.execute('SELECT id FROM user_accounts WHERE email=?', [email]);
    const acl = createTeamBoardAclAdapter(db);
    const role = () => acl.getBoardRole(db, { boardId: oldBoards[1], userId: member.id, email });
    assert.equal(await role(), 'guest-editor');
    await db.execute('UPDATE board_members SET revoked_at=CURRENT_TIMESTAMP(3) WHERE board_id=? AND user_id=?',
      [oldBoards[1], member.id]);
    const revoked = await dataProof(db, schemaContract);
    const check = await seed();
    assert.ok(check.warnings.some(line => line.includes('Guest editor')));
    assert.equal(await role(), null);
    assert.deepEqual(await dataProof(db, schemaContract), revoked);
  });
});

async function createLegacy(db, password) {
  const users = [];
  for (const [email, displayName, role] of [
    ['demo@od.test', '林若晴', '擁有者'], ['edit@od.test', '林子維', '編輯者'], ['view@od.test', '許子涵', '檢視者'],
  ]) {
    const result = await registerAccount(db, { email, displayName, password });
    assert.equal(result.status, 201);
    users.push({ id: result.body.id, email, displayName, role });
  }
  const [owner] = users;
  await db.execute('INSERT INTO teams(id,name,owner_email,owner_user_id) VALUES (?,?,?,?)',
    [teamId, '城市移動小組', owner.email, owner.id]);
  for (const { email, role, id } of users) {
    await db.execute('INSERT INTO team_members(team_id,email,role,user_id) VALUES (?,?,?,?)', [teamId, email, role, id]);
  }
  await db.execute("INSERT INTO projects(id,team_id,name,owner_user_id,visibility) VALUES (?,?,?,?,'Public')",
    [projectId, teamId, '台北單車情報站', owner.id]);
  const repo = new MysqlBoardRepository(db);
  await db.beginTransaction();
  try {
    for (const id of oldBoards) {
      const board = demoBoards.find(b => b.id === id);
      const graph = board.key === 'discussion' ? discussionBoard() : board.graph();
      graph.nodes.find(node => node.type === 'manualTrigger').position.x += 42;
      await addBoard(db, repo, { ...board, graph: () => graph }, users);
    }
    await db.commit();
  } catch (error) {
    await db.rollback();
    throw error;
  }
  return users;
}

async function legacyState(db) {
  const [boards] = await db.execute(`SELECT b.id,b.name,b.revision,b.metadata_json,b.access_mode,
    SHA2(CAST(m.data_json AS BINARY),256) AS canvas,SHA2(CAST(w.graph_json AS BINARY),256) AS workflow,
    SHA2(y.state_update,256) AS snapshot
    FROM boards b JOIN board_modules m ON m.board_id=b.id AND m.module_type='canvas'
    JOIN workflows w ON w.board_id=b.id JOIN board_yjs_snapshots y ON y.board_id=b.id
    WHERE b.id IN (?,?,?) ORDER BY b.id`, oldBoards);
  assert.equal(boards.length, 3);
  const [rules] = await db.execute('SELECT * FROM board_member_rules WHERE board_id=? ORDER BY user_id', [oldBoards[1]]);
  return { boards, rules };
}

test('Demo expands the three-member workspace without replacing edits or access rules', { skip }, async () => {
  await isolated(async (db, seed, password) => {
    const [owner, editor, viewer] = await createLegacy(db, password);
    await db.execute("UPDATE user_accounts SET display_name='自訂名稱' WHERE id=?", [owner.id]);
    await db.execute("UPDATE boards SET name='我的討論區',metadata_json=JSON_SET(metadata_json,'$.description','保留手動編輯') WHERE id=?",
      [oldBoards[1]]);
    const [denied] = await db.execute('UPDATE board_member_rules SET is_allowed=0 WHERE board_id=? AND user_id=?',
      [oldBoards[1], viewer.id]);
    assert.equal(denied.affectedRows, 1);
    const before = await legacyState(db);
    const result = await seed();
    assert.ok(result.warnings.some(line => line.includes('Board roles')));
    assert.ok(result.warnings.some(line => line.includes('test skipped')));
    assert.equal(result.verifiedWorkflows, 10);
    await verifyCounts(db);
    assert.deepEqual(await legacyState(db), before);
    const [names] = await db.execute('SELECT display_name FROM user_accounts WHERE id IN (?,?,?) ORDER BY email',
      [owner.id, editor.id, viewer.id]);
    assert.deepEqual(names.map(row => row.display_name), ['自訂名稱', 'B｜林子維（編輯者）', 'C｜許子涵（檢視者）']);
    await seed(true);
  });
});

test('an existing three-team edition cannot silently change owners or be mistaken for a fresh workspace', { skip }, async () => {
  await isolated(async (db, seed, password) => {
    const [owner, editor] = await createLegacy(db, password);
    for (const team of demoTeams.slice(1, 3)) {
      const original = team === demoTeams[1] ? editor : owner;
      await db.execute('INSERT INTO teams (id,name,owner_email,owner_user_id) VALUES (?,?,?,?)',
        [team.id,team.name,original.email,original.id]);
    }
    const before = await dataProof(db, schemaContract);
    await assert.rejects(seed(), /four-team demo/);
    await assert.rejects(seed(true), /four-team demo/);
    assert.deepEqual(await dataProof(db, schemaContract), before);
  });
});

for (const email of ['member@od.test', 'guest@od.test']) {
  test('Demo preserves the original workspace on email conflict with ' + email, { skip }, async () => {
    await isolated(async (db, seed, password) => {
      await createLegacy(db, password);
      const occupied = await registerAccount(db, { email, displayName: '非展示帳號', password });
      assert.equal(occupied.status, 201);
      const before = await dataProof(db, schemaContract);
      await assert.rejects(seed());
      assert.deepEqual(await dataProof(db, schemaContract), before);
    });
  });
}
