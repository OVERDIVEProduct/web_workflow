import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';
import * as Y from 'yjs';
import { createComment, getCommentStore, readCommentThreads } from '../../web/src/features/workflow/comments/commentStore.ts';
import { prepareImport, runImport } from '../scripts/importS1014.js';
import { sha256, stableJson } from '../scripts/s10LegacyPlan.js';

const owner = 'c310bada-b5f2-4cfa-b89e-ad4d21841a10';
const other = 'de14bc3e-fc9e-4002-a698-0019a9879bbe';
const boardId = '088c651d-1e88-4c48-a9bc-f430d0f49ccc';
const secondId = 'd4572bb0-4b99-444a-ae55-222386d0ecee';
const date = '2026-01-14T00:00:00.000Z';
const dbName = 'overdrive_s1014_import_test';
const doc = new Y.Doc();
const commentId = createComment(getCommentStore(doc), { id: owner, name: 'Synthetic' }, { x: 1, y: 2 }, 'Imported fixture comment');
const yjs = { update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'),
  vector: Buffer.from(Y.encodeStateVector(doc)).toString('base64') };
doc.destroy();
const board = {
  id: boardId, name: 'Synthetic board', workflowName: 'Original workflow', createdAt: date, updatedAt: date,
  ownerId: owner, createdBy: owner, teamId: null, projectId: null, acl: [], metadata: { mode: 'n8n' },
  graph: { nodes: [{ id: 'node', type: 'manualTrigger', position: { x: 0, y: 0 }, data: { pinnedData: [{ json: { fixture: 42 } }] } }], edges: [], groups: [] },
  yjs,
};

function bundle(boards, target = { serverUuid: owner, datadir: '/unused', port: 33306 }, restoreSha256 = '0'.repeat(64)) {
  const payloadJson = JSON.stringify({ boards });
  const envelope = { format: 'overdrive.s1014.personal-board-source.v1', payloadJson, sha256: sha256(payloadJson) };
  return [envelope, { sourceSha256: envelope.sha256, target, restoreSha256, reviewer: 'Synthetic test evidence',
    records: boards.map(row => ({ id: row.id, ownerId: row.ownerId, evidence: 'Synthetic ownership', recordSha256: sha256(stableJson(row)) })) }];
}

test('S10.14 importer rejects tampering, duplicate IDs, foreign relations and incomplete snapshots', () => {
  const [source, review] = bundle([board]);
  assert.equal(prepareImport(source, review).boards[0].record.id, boardId);
  assert.throws(() => prepareImport({ ...source, payloadJson: source.payloadJson + ' ' }, review), /integrity/);
  assert.throws(() => prepareImport(source, { ...review, records: [{ ...review.records[0], ownerId: other }] }), /reviewed owner/);
  assert.throws(() => prepareImport(...bundle([board, { ...board, id: board.id.toUpperCase() }])), /duplicate/);
  assert.throws(() => prepareImport(...bundle([{ ...board, projectId: other }])), /Organization/);
  assert.throws(() => prepareImport(...bundle([{ ...board, acl: [{ userId: other }] }])), /ACL/);
  assert.throws(() => prepareImport(...bundle([{ ...board, yjs: { ...yjs, vector: 'AA==' } }])), /vector/);
});

const enabled = process.env.S1014_IMPORT_TEST === '1';
test('S10.14 real isolated MySQL import: dry run, atomic failure, concurrent replay, original content and ACL', { skip: !enabled }, async t => {
  const port = Number(process.env.S1014_PORT);
  assert.ok(port >= 33306 && process.env.S1014_ROOT_PASSWORD && process.env.S1014_IMPORT_PASSWORD);
  const db = await mysql.createConnection({ host: '127.0.0.1', port, database: dbName, user: 'root', password: process.env.S1014_ROOT_PASSWORD });
  t.after(() => db.end());
  const [[target]] = await db.query('SELECT @@port AS port, @@server_uuid AS serverUuid, @@datadir AS datadir');
  assert.equal(target.port, port);
  assert.match(target.datadir.replaceAll('\\', '/'), /\/overdrive-s101[45]-[a-f0-9]{32}\/data-\d+\/$/);
  const make = rows => bundle(rows, target, process.env.S1014_RESTORE_SHA256);
  const args = { password: process.env.S1014_IMPORT_PASSWORD, serverPublicKey: readFileSync(process.env.S1014_IMPORT_PUBLIC_KEY_FILE, 'ascii') };
  const counts = async () => (await db.query("SELECT (SELECT COUNT(*) FROM boards) AS boards,(SELECT COUNT(*) FROM audit_logs) AS receipts"))[0][0];
  assert.deepEqual(await counts(), { boards: 0, receipts: 0 });
  const batch = make([board]);
  const dryRun = await runImport(...batch, args);
  assert.deepEqual(dryRun.results, ['ready']);
  assert.deepEqual(await counts(), { boards: 0, receipts: 0 });
  await assert.rejects(runImport(...batch, { ...args, apply: '0'.repeat(64) }), /approval/);
  await assert.rejects(runImport(...make([{ ...board, ownerId: other, createdBy: other }]), args), /owner is missing/);
  const failed = make([board, { ...board, id: secondId, name: 'Force rollback' }]);
  const preview = await runImport(...failed, args);
  await assert.rejects(runImport(...failed, { ...args, apply: preview.approval }), { code: 'ER_NO_REFERENCED_ROW_2' });
  assert.deepEqual(await counts(), { boards: 0, receipts: 0 });
  const apply = { ...args, apply: dryRun.approval };
  const outcomes = await Promise.all([runImport(...batch, apply), runImport(...batch, apply)]);
  assert.deepEqual(outcomes.flatMap(result => result.results).sort(), ['already-imported', 'inserted']);
  assert.deepEqual(await counts(), { boards: 1, receipts: 1 });
  const [[row]] = await db.execute('SELECT owner_user_id,created_by_user_id,project_id,direct_team_id FROM boards WHERE id=?', [boardId]);
  assert.deepEqual(row, { owner_user_id: owner, created_by_user_id: owner, project_id: null, direct_team_id: null });
  const [[workflow]] = await db.execute('SELECT id,board_id,name,graph_json FROM workflows WHERE id=?', [boardId]);
  assert.deepEqual(workflow, { id: boardId, board_id: boardId, name: board.workflowName, graph_json: { nodes: board.graph.nodes, edges: [] } });
  const [[stored]] = await db.execute('SELECT state_update,state_vector FROM board_yjs_snapshots WHERE board_id=?', [boardId]);
  const replayed = new Y.Doc();
  Y.applyUpdate(replayed, stored.state_update);
  assert.deepEqual(readCommentThreads(getCommentStore(replayed)).map(thread => [thread.id, thread.root.body]), [[commentId, 'Imported fixture comment']]);
  assert.equal(stored.state_vector.toString('base64'), yjs.vector);
  replayed.destroy();
  await assert.rejects(runImport(...make([{ ...board, name: 'Changed source' }]), args), /conflicts/);
});
