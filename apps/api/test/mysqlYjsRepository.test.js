import test from 'node:test';
import assert from 'node:assert/strict';
import { MysqlYjsRepository } from '../src/boardModules/mysqlYjsRepository.js';

const boardId = 'board-00000000-4100-4000-8000-000000000001';
const update = Uint8Array.of(0, 0);
const repository = new MysqlYjsRepository();

test('new Yjs append uses the insert receipt; replay looks up the original sequence', async () => {
  const seen = [];
  let inserted = false;
  const connection = { async execute(sql) {
    seen.push(sql);
    if (sql.startsWith('INSERT')) {
      if (inserted) return [{affectedRows:0,insertId:0}];
      inserted = true;
      return [{affectedRows:1,insertId:42}];
    }
    return [[{updateSeq:42}]];
  } };
  assert.deepEqual(await repository.appendUpdate(connection,boardId,update),{updateSeq:42,duplicate:false});
  assert.equal(seen.length,1);
  assert.deepEqual(await repository.appendUpdate(connection,boardId,update),{updateSeq:42,duplicate:true});
  assert.match(seen[2],/WHERE board_id = \? AND update_hash = \?/);
});

test('snapshot metadata check avoids reading blobs and refuses stale revision or future cursor', async () => {
  const connection = { async execute(sql) {
    if (sql.startsWith('SELECT revision')) {
      assert.doesNotMatch(sql,/state_update|state_vector/);
      return [[{revision:2,throughUpdateSeq:8}]];
    }
    if (sql.includes('MAX(update_seq)')) return [[{maxUpdateSeq:10}]];
    assert.match(sql,/UPDATE .* WHERE board_id = \? AND revision = \?/);
    return [{affectedRows:1}];
  } };
  const snapshot={boardId,stateUpdate:update,stateVector:Uint8Array.of(0),expectedRevision:2,throughUpdateSeq:10};
  await assert.rejects(repository.saveSnapshot(connection,{...snapshot,expectedRevision:1}),{code:'REVISION_CONFLICT'});
  await assert.rejects(repository.saveSnapshot(connection,{...snapshot,throughUpdateSeq:11}),/not been durably journaled/);
  assert.equal(await repository.saveSnapshot(connection,snapshot),3);
});
