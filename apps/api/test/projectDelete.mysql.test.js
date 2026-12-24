import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { createProjectRepository } from '../src/projectRepository.js';
import { assertSchemaVersion } from '../src/schemaContract.js';

const env = process.env;
const enabled = env.S14_MYSQL_TEST === '1'
  && env.MYSQL_TEST_HOST === '127.0.0.1'
  && Number(env.MYSQL_TEST_PORT) === 3308
  && env.MYSQL_TEST_DATABASE === 'overdrive'
  && typeof env.MYSQL_TEST_USER === 'string' && env.MYSQL_TEST_USER.length > 0
  && typeof env.MYSQL_TEST_PASSWORD === 'string' && env.MYSQL_TEST_PASSWORD.length > 0;

function createPool() {
  return mysql.createPool({
    host: '127.0.0.1',
    port: 3308,
    database: 'overdrive',
    user: env.MYSQL_TEST_USER,
    password: env.MYSQL_TEST_PASSWORD,
    connectionLimit: 2,
    waitForConnections: true,
    queueLimit: 2,
    multipleStatements: false,
  });
}

function fixtureIds() {
  return {
    ownerId: randomUUID(),
    memberId: randomUUID(),
    teamId: randomUUID(),
    projectId: randomUUID(),
    otherProjectId: randomUUID(),
    boardId: `board-${randomUUID()}`,
    otherBoardId: `board-${randomUUID()}`,
    invitationId: randomUUID(),
  };
}

async function createFixture(pool, ids, { deleted = true, children = true } = {}) {
  const ownerEmail = `${ids.ownerId}@example.test`;
  const memberEmail = `${ids.memberId}@example.test`;
  const db = await pool.getConnection();
  try {
    await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)', [ids.ownerId, ownerEmail, 'Project delete test owner']);
    await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)', [ids.memberId, memberEmail, 'Project delete test member']);
    await db.execute('INSERT INTO teams(id,name,owner_email,owner_user_id) VALUES (?,?,?,?)', [ids.teamId, 'Project delete integration fixture', ownerEmail, ids.ownerId]);
    await db.execute('INSERT INTO projects(id,team_id,name,visibility) VALUES (?,?,?,?)', [ids.projectId, ids.teamId, 'Delete target', 'Private']);
    await db.execute('INSERT INTO projects(id,team_id,name,visibility) VALUES (?,?,?,?)', [ids.otherProjectId, ids.teamId, 'Unrelated project', 'Private']);
    await db.execute('INSERT INTO project_members(project_id,user_id,role,source) VALUES (?,?,?,?)', [ids.projectId, ids.memberId, '檢視者', 'external']);
    await db.execute('INSERT INTO project_members(project_id,user_id,role,source) VALUES (?,?,?,?)', [ids.otherProjectId, ids.memberId, '檢視者', 'external']);
    await db.execute('INSERT INTO boards(id,project_id,created_by_user_id,name,metadata_json) VALUES (?,?,?,?,?)', [ids.boardId, ids.projectId, ids.ownerId, 'Deleted fixture board', '{}']);
    await db.execute('INSERT INTO boards(id,project_id,created_by_user_id,name,metadata_json) VALUES (?,?,?,?,?)', [ids.otherBoardId, ids.otherProjectId, ids.ownerId, 'Unrelated fixture board', '{}']);
    if (deleted) await db.execute('UPDATE boards SET deleted_at=CURRENT_TIMESTAMP WHERE id=? AND project_id=?', [ids.boardId, ids.projectId]);

    await db.execute('INSERT INTO board_modules(board_id,module_type,schema_version,data_json) VALUES (?,?,?,?)', [ids.boardId, 'canvas', 1, JSON.stringify({ objects: [], connections: [], groups: [] })]);
    await db.execute('INSERT INTO board_modules(board_id,module_type,schema_version,data_json) VALUES (?,?,?,?)', [ids.otherBoardId, 'canvas', 1, JSON.stringify({ marker: 'keep' })]);
    await db.execute('INSERT INTO workflows(id,board_id,graph_json) VALUES (?,?,?)', [ids.boardId, ids.boardId, JSON.stringify({ nodes: [], edges: [] })]);
    await db.execute('INSERT INTO workflows(id,board_id,graph_json) VALUES (?,?,?)', [ids.otherBoardId, ids.otherBoardId, JSON.stringify({ marker: 'keep' })]);

    if (children) {
      await db.execute('INSERT INTO board_yjs_snapshots(board_id,state_update,state_vector) VALUES (?,?,?)', [ids.boardId, Buffer.from([1]), Buffer.from([2])]);
      await db.execute('INSERT INTO board_yjs_updates(board_id,update_hash,update_data) VALUES (?,?,?)', [ids.boardId, createHash('sha256').update(ids.boardId).digest(), Buffer.from([3])]);
      await db.execute(`INSERT INTO board_invitations
        (id,board_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,origin,created_at)
        VALUES (?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP(3))`, [ids.invitationId, ids.boardId, ids.memberId, memberEmail, ids.ownerId, '檢視者', '已接受', '專案']);
      await db.execute(`INSERT INTO board_members(board_id,user_id,source_invitation_id,role,granted_at,updated_at)
        VALUES (?,?,?,?,CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3))`, [ids.boardId, ids.memberId, ids.invitationId, '檢視者']);
      await db.execute('INSERT INTO board_member_rules(board_id,user_id,is_allowed,role_override) VALUES (?,?,?,?)', [ids.boardId, ids.memberId, 1, '檢視者']);
      await db.execute('INSERT INTO board_favorites(user_account_id,board_id) VALUES (?,?)', [ids.memberId, ids.boardId]);
      await db.execute('INSERT INTO board_comment_projection_state(board_id,board_revision,through_update_seq) VALUES (?,?,?)', [ids.boardId, 1, 0]);
      await db.execute(`INSERT INTO comments
        (board_id,comment_id,thread_id,user_account_id,author_id,author_name,body,point_x,point_y,resolved,created_at_ms)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [ids.boardId, 'root-1', 'root-1', ids.ownerId, `account:${ids.ownerId}`, 'Fixture owner', 'root', 1, 2, 0, 1]);
      await db.execute(`INSERT INTO comments
        (board_id,comment_id,thread_id,user_account_id,author_id,author_name,body,created_at_ms)
        VALUES (?,?,?,?,?,?,?,?)`, [ids.boardId, 'reply-1', 'root-1', ids.memberId, `account:${ids.memberId}`, 'Fixture member', 'reply', 2]);
      await db.execute(`INSERT INTO comment_notifications
        (board_id,comment_id,update_seq,event_kind,actor_id,recipient_id)
        VALUES (?,?,?,?,?,?)`, [ids.boardId, 'reply-1', 1, 'reply', ids.ownerId, ids.memberId]);
    }
    return ids;
  } finally {
    db.release();
  }
}

async function cleanupFixture(pool, ids) {
  const db = await pool.getConnection();
  try {
    for (const boardId of [ids.boardId, ids.otherBoardId]) {
      await db.execute('DELETE FROM comment_notifications WHERE board_id=?', [boardId]);
      await db.execute('DELETE FROM comments WHERE board_id=? AND comment_id<>thread_id', [boardId]);
      await db.execute('DELETE FROM comments WHERE board_id=? AND comment_id=thread_id', [boardId]);
      await db.execute('DELETE FROM workflows WHERE board_id=?', [boardId]);
      await db.execute('DELETE FROM boards WHERE id=? AND project_id IN (?,?)', [boardId, ids.projectId, ids.otherProjectId]);
    }
    await db.execute('DELETE FROM projects WHERE id IN (?,?) AND team_id=?', [ids.projectId, ids.otherProjectId, ids.teamId]);
    await db.execute('DELETE FROM teams WHERE id=? AND owner_user_id=?', [ids.teamId, ids.ownerId]);
    await db.execute('DELETE FROM user_accounts WHERE id IN (?,?)', [ids.ownerId, ids.memberId]);
  } finally {
    db.release();
  }
}

async function countBy(db, table, column, value) {
  const [rows] = await db.execute(`SELECT COUNT(*) AS count_rows FROM ${table} WHERE ${column}=?`, [value]);
  return Number(rows[0].count_rows);
}

async function runIsolatedCase(work) {
  const pool = createPool();
  let ids;
  try {
    const db = await pool.getConnection();
    try { await assertSchemaVersion(db); }
    finally { db.release(); }
    ids = fixtureIds();
    await createFixture(pool, ids, work.fixture);
    await work.run(pool, ids);
  } finally {
    try { if (ids) await cleanupFixture(pool, ids); }
    finally { await pool.end(); }
  }
}

test('project deletion clears soft-deleted board RESTRICT rows and cascades, preserving another project', { skip: !enabled }, async () => {
  await runIsolatedCase({ fixture: { deleted: true, children: true }, run: async (pool, ids) => {
    const repo = createProjectRepository(pool);
    const result = await repo.remove({ id: ids.ownerId, email: `${ids.ownerId}@example.test` }, ids.projectId);
    assert.deepEqual(result, { ok: true });
    const db = await pool.getConnection();
    try {
      assert.equal(await countBy(db, 'projects', 'id', ids.projectId), 0);
      assert.equal(await countBy(db, 'boards', 'id', ids.boardId), 0);
      for (const table of ['board_modules', 'workflows', 'board_yjs_snapshots', 'board_yjs_updates', 'board_invitations', 'board_members', 'board_member_rules', 'board_favorites', 'comments', 'comment_notifications', 'board_comment_projection_state']) {
        assert.equal(await countBy(db, table, 'board_id', ids.boardId), 0, `${table} rows should be removed with the board`);
      }
      assert.equal(await countBy(db, 'project_members', 'project_id', ids.projectId), 0);
      assert.equal(await countBy(db, 'projects', 'id', ids.otherProjectId), 1);
      assert.equal(await countBy(db, 'boards', 'id', ids.otherBoardId), 1);
      assert.equal(await countBy(db, 'workflows', 'board_id', ids.otherBoardId), 1);
      assert.equal(await countBy(db, 'board_modules', 'board_id', ids.otherBoardId), 1);
      assert.equal(await countBy(db, 'project_members', 'project_id', ids.otherProjectId), 1);
    } finally { db.release(); }
  } });
});

test('project deletion returns 409 with an active board and leaves its data intact', { skip: !enabled }, async () => {
  await runIsolatedCase({ fixture: { deleted: false, children: false }, run: async (pool, ids) => {
    const repo = createProjectRepository(pool);
    await assert.rejects(repo.remove({ id: ids.ownerId }, ids.projectId), { status: 409 });
    const db = await pool.getConnection();
    try {
      assert.equal(await countBy(db, 'projects', 'id', ids.projectId), 1);
      assert.equal(await countBy(db, 'boards', 'id', ids.boardId), 1);
    } finally { db.release(); }
  } });
});

test('project deletion rolls back board and child cleanup when the audit append fails', { skip: !enabled }, async () => {
  await runIsolatedCase({ fixture: { deleted: true, children: true }, run: async (pool, ids) => {
    const journal = {
      async capture() { return { state: { fixture: true }, audience: [] }; },
      async append() { throw new Error('synthetic audit append failure'); },
    };
    const repo = createProjectRepository(pool, { journal });
    await assert.rejects(repo.remove({ id: ids.ownerId }, ids.projectId), /synthetic audit append failure/);
    const db = await pool.getConnection();
    try {
      assert.equal(await countBy(db, 'projects', 'id', ids.projectId), 1);
      assert.equal(await countBy(db, 'boards', 'id', ids.boardId), 1);
      assert.equal(await countBy(db, 'workflows', 'board_id', ids.boardId), 1);
      assert.equal(await countBy(db, 'comments', 'board_id', ids.boardId), 2);
      assert.equal(await countBy(db, 'comment_notifications', 'board_id', ids.boardId), 1);
      assert.equal(await countBy(db, 'board_modules', 'board_id', ids.boardId), 1);
    } finally { db.release(); }
  } });
});
