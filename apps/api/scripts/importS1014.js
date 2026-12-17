import mysql from 'mysql2/promise';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as Y from 'yjs';
import { assertSchemaVersion } from '../src/schemaContract.js';
import { isBoardId } from '../src/boardModules/mysqlBoardRepository.js';
import { splitReactFlowBoardGraph } from '../src/boardModules/reactFlowBoardGraph.js';
import { MysqlYjsRepository } from '../src/boardModules/mysqlYjsRepository.js';
import { readPrivateJson, sha256, stableJson } from './s10LegacyPlan.js';

import { validateImportedScope, verifyImportedScope, writeImportedAcl } from './s1015ImportAcl.js';

const schema = 'overdrive_s1014_import_test';
const user = 'overdrive_s1014_import';
const format = 'overdrive.s1014.personal-board-source.v1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const digest = /^[0-9a-f]{64}$/;
const limit = 8 * 1024 * 1024;
const receiptAction = 'board.legacy_imported';
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).length === keys.length &&
  keys.every(key => Object.hasOwn(value, key));
const note = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 256;
const hash = value => sha256(stableJson(value));

function verifyBytes(value, size) {
  if (typeof value !== 'string' || value.length > Math.ceil(size / 3) * 4) throw Error('Invalid Yjs bytes.');
  const bytes = Buffer.from(value, 'base64');
  if (!bytes.length || bytes.length > size || bytes.toString('base64') !== value) throw Error('Invalid Yjs bytes.');
  return bytes;
}

function snapshot(value) {
  if (value === null) return null;
  if (!exact(value, ['update', 'vector'])) throw Error('Complete Yjs state and vector are required.');
  const update = verifyBytes(value.update, limit);
  const vector = verifyBytes(value.vector, 4 * 1024 * 1024);
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, update);
    if (doc.store.pendingStructs || doc.store.pendingDs || !Buffer.from(Y.encodeStateVector(doc)).equals(vector)) {
      throw Error('Yjs state is incomplete or the state vector differs.');
    }
  } finally {
    doc.destroy();
  }
  return { update, vector };
}

export function prepareImport(envelope, review) {
  if (!exact(envelope, ['format', 'payloadJson', 'sha256']) || ![format, 'overdrive.s1015.reviewed-board-source.v2'].includes(envelope.format) ||
      typeof envelope.payloadJson !== 'string' || Buffer.byteLength(envelope.payloadJson) > limit ||
      envelope.sha256 !== sha256(envelope.payloadJson)) throw Error('Source integrity check failed.');
  const extended = envelope.format !== format;
  const source = JSON.parse(envelope.payloadJson);
  if (!exact(source, ['boards']) || !Array.isArray(source.boards) || source.boards.length < 1 || source.boards.length > 20) {
    throw Error('Import requires one bounded board batch.');
  }
  if (!exact(review, ['sourceSha256', 'reviewer', 'target', 'restoreSha256', 'records']) ||
      review.sourceSha256 !== envelope.sha256 || !note(review.reviewer) || !digest.test(review.restoreSha256) ||
      !Array.isArray(review.records) || review.records.length !== source.boards.length ||
      !exact(review.target, ['serverUuid', 'datadir', 'port']) || !uuid.test(review.target.serverUuid) ||
      typeof review.target.datadir !== 'string' || !Number.isInteger(review.target.port) ||
      review.target.port < 33306 || review.target.port > 65535) throw Error('Review or isolated restore evidence is incomplete.');
  const approved = new Map();
  for (const entry of review.records) {
    if (!exact(entry, ['id', 'recordSha256', 'ownerId', 'evidence']) || !isBoardId(entry.id) ||
        approved.has(entry.id.toLowerCase()) || (!uuid.test(entry.ownerId) && !(extended && entry.ownerId === null)) || !digest.test(entry.recordSha256) ||
        !note(entry.evidence)) throw Error('Invalid or duplicate identity review.');
    approved.set(entry.id.toLowerCase(), entry);
  }
  const ids = new Set();
  const boards = source.boards.map(record => {
    if (!exact(record, ['id', 'name', 'workflowName', 'createdAt', 'updatedAt', 'ownerId', 'createdBy',
      'teamId', 'projectId', 'acl', 'metadata', 'graph', 'yjs']) || !isBoardId(record.id) ||
        ids.has(record.id.toLowerCase())) throw Error('Invalid or duplicate source board ID.');
    ids.add(record.id.toLowerCase());
    const recordSha256 = hash(record);
    const identity = approved.get(record.id.toLowerCase());
    if (!identity || identity.id !== record.id || identity.recordSha256 !== recordSha256 ||
        identity.ownerId !== record.ownerId || (!extended && record.createdBy !== record.ownerId)) {
      throw Error('Source board and manually reviewed owner do not match.');
    }
    if (extended) validateImportedScope(record);
    else if (record.teamId !== null || record.projectId !== null ||
        !Array.isArray(record.acl) || record.acl.length) throw Error('Organization links and non-owner ACL require a separate reviewed migration.');
    const timestamp = text => typeof text === 'string' &&
      /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/.test(text) &&
      Number.isFinite(Date.parse(text)) && new Date(text).toISOString() === text;
    if (!note(record.name) || !note(record.workflowName) || [...record.name].length > 255 ||
        [...record.workflowName].length > 255 || !timestamp(record.createdAt) || !timestamp(record.updatedAt) ||
        record.createdAt > record.updatedAt || !object(record.metadata) ||
        !exact(record.graph, ['nodes', 'edges', 'groups'])) throw Error('Board metadata or graph is incomplete.');
    return { record, recordSha256, modules: splitReactFlowBoardGraph(record.graph), snapshot: snapshot(record.yjs) };
  });
  const invitationIds = boards.flatMap(({record}) => record.acl.grants?.map(grant => grant.invitationId) ?? []);
  if (new Set(invitationIds).size !== invitationIds.length) throw Error('Duplicate source invitation ID.');
  return { boards, review, approval: hash(review) };
}

async function assertTarget(db, target) {
  const [[actual]] = await db.query('SELECT DATABASE() AS db, CURRENT_USER() AS account, VERSION() AS version, @@port AS port, @@server_uuid AS serverUuid, @@datadir AS datadir');
  const directory = resolve(actual.datadir);
  if (actual.db !== schema || actual.account.split('@')[0] !== user || !/^8\.4\./.test(actual.version) ||
      actual.port !== target.port || actual.serverUuid !== target.serverUuid || directory !== resolve(target.datadir) ||
      !/(?:^|[\\/])overdrive-s101[45]-[0-9a-f]{8,32}[\\/]data-\d+$/.test(directory)) {
    throw Error('Target is not the reviewed isolated MySQL instance.');
  }
  await assertSchemaVersion(db);
}

const utc = value => value.slice(0, 19).replace('T', ' ');

export async function runImport(envelope, review, { password, serverPublicKey, apply } = {}) {
  const prepared = prepareImport(envelope, review);
  if (apply !== undefined && apply !== prepared.approval) throw Error('Explicit approval digest does not match the reviewed batch.');
  if (!password) throw Error('Dedicated import database password required.');
  const db = await mysql.createConnection({
    host: '127.0.0.1', port: review.target.port, database: schema, user, password,
    charset: 'utf8mb4', timezone: 'Z', serverPublicKey,
  });
  let locked = false;
  let started = false;
  try {
    await assertTarget(db, review.target);
    await db.query("SET SESSION time_zone = '+00:00'");
    if (apply !== undefined) {
      const [[lock]] = await db.query("SELECT GET_LOCK('overdrive:s1014:import',5) AS acquired");
      if (lock.acquired !== 1) throw Error('Another import holds the database lock.');
      locked = true;
      await db.beginTransaction();
    } else {
      await db.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    }
    started = true;
    const results = [];
    for (const { record, recordSha256 } of prepared.boards) {
      const [[existing]] = await db.execute('SELECT id, owner_user_id, created_by_user_id, project_id, direct_team_id, deleted_at FROM boards WHERE id=?', [record.id]);
      const [receipts] = await db.execute('SELECT details_json FROM audit_logs WHERE resource_type=? AND resource_id=? AND action=?',
        ['board', record.id, receiptAction]);
      await verifyImportedScope(db, record, locked, { replay: receipts.length === 1 });
      if (existing || receipts.length) {
        const receipt = receipts[0]?.details_json;
        const facts = typeof receipt === 'string' ? JSON.parse(receipt) : receipt;
        if (existing?.owner_user_id !== record.ownerId || existing.created_by_user_id !== record.createdBy ||
            existing.project_id !== record.projectId || existing.direct_team_id !== (record.projectId ? null : record.teamId) || existing.deleted_at !== null ||
            receipts.length !== 1 || facts?.recordSha256 !== recordSha256 || facts.sourceSha256 !== envelope.sha256) {
          throw Error('Existing board or migration receipt conflicts with this source.');
        }
        results.push('already-imported');
        continue;
      }
      const [[workflow]] = await db.execute('SELECT id FROM workflows WHERE id=? OR board_id=? LIMIT 1', [record.id, record.id]);
      if (workflow) throw Error('Existing workflow conflicts with the original ID.');
      results.push(locked ? 'inserted' : 'ready');
    }
    if (locked) {
      const yjs = new MysqlYjsRepository();
      for (const [index, item] of prepared.boards.entries()) {
        if (results[index] !== 'inserted') continue;
        const { record, modules, snapshot: state, recordSha256 } = item;
        const dates = [utc(record.createdAt), utc(record.updatedAt)];
        await db.execute('INSERT INTO boards (id,created_by_user_id,owner_user_id,name,metadata_json,created_at,updated_at,direct_team_id,project_id) VALUES (?,?,?,?,?,?,?,?,?)',
          [record.id, record.createdBy, record.ownerId, record.name, JSON.stringify(record.metadata), ...dates, record.projectId ? null : record.teamId, record.projectId]);
        await db.execute("INSERT INTO board_modules (board_id,module_type,schema_version,data_json,created_at,updated_at) VALUES (?,'canvas',1,?,?,?)",
          [record.id, JSON.stringify(modules.canvas), ...dates]);
        await db.execute('INSERT INTO workflows (id,board_id,name,graph_json,created_at,updated_at) VALUES (?,?,?,?,?,?)',
          [record.id, record.id, record.workflowName, JSON.stringify(modules.workflow), ...dates]);
        await writeImportedAcl(db, record);
        if (state) {
          await yjs.saveSnapshot(db, { boardId: record.id, stateUpdate: state.update, stateVector: state.vector,
            expectedRevision: 0, throughUpdateSeq: 0 });
        }
        await db.execute("INSERT INTO audit_logs (action,resource_type,resource_id,request_id,details_json,created_at) VALUES (?,'board',?,?,?,UTC_TIMESTAMP(3))",
          [receiptAction, record.id, randomUUID(), JSON.stringify({ sourceSha256: envelope.sha256, recordSha256, approval: prepared.approval })]);
      }
      await db.commit();
      started = false;
    }
    return { approval: prepared.approval, mode: locked ? 'apply' : 'dry-run', results };
  } finally {
    try {
      if (started) await db.rollback();
      if (locked) await db.query("DO RELEASE_LOCK('overdrive:s1014:import')");
    } finally {
      await db.end();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [source, review, approval, ...extra] = process.argv.slice(2);
    if (!source || !review || extra.length || (approval && !/^--apply=[0-9a-f]{64}$/.test(approval))) {
      throw Error('Usage: node importS1014.js SOURCE REVIEW [--apply=APPROVAL_DIGEST]');
    }
    const result = await runImport(readPrivateJson(source, 16 * 1024 * 1024), readPrivateJson(review, 64 * 1024),
      { password: process.env.S1014_IMPORT_PASSWORD, serverPublicKey: process.env.S1014_IMPORT_PUBLIC_KEY_FILE ? readFileSync(process.env.S1014_IMPORT_PUBLIC_KEY_FILE, 'ascii') : undefined, apply: approval?.slice(8) });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error('S10.14 import stopped:', error.code ?? error.message);
    process.exitCode = 1;
  }
}
