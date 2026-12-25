import test from 'node:test';
import assert from 'node:assert/strict';
import { RunStore, boardRunCapacity, validExecutionSession } from '../src/runStore.js';
const owner = (id = 'a', boardId = 'board-a', kind = 'account') => ({ id, boardId, kind });
function begin(store, id, principal = owner(), workflowId = 'workflow-a') {
  const controller = new AbortController();
  return { controller, ok: store.begin({ id, owner: principal, workflowId, controller, snapshotVersion: { boardRevision: 2, workflowRevision: 1 } }) };
}
function complete(store, id, status = 'success') { store.update(id, { id, status, nodeRuns: [] }); store.finish(id); }

test('S6: owner, board, mode, workflow and history are isolated; newest successful caches are selected', () => {
  let now = 0; const store = new RunStore({ now: () => ++now, maxRuns: 32 });
  for (let i=0;i<12;i++) { assert.equal(begin(store, `a${i}`).ok,true); complete(store, `a${i}`); }
  for (const [id, principal, workflow] of [['other',owner('b'),'workflow-a'],['board',owner('a','board-b'),'workflow-a'],['kind',owner('a','board-a','anonymous'),'workflow-a'],['workflow',owner(),'workflow-b']]) { begin(store,id,principal,workflow); complete(store,id); }
  begin(store,'failed'); complete(store,'failed','failed');
  assert.deepEqual(store.history(owner(),'workflow-a',{successfulOnly:true}).map(r=>r.id), Array.from({length:10},(_,i)=>`a${i+2}`));
  assert.equal(store.history(owner(),'workflow-a').at(-1).id,'failed');
  for (const principal of [owner('b'),owner('a','board-b'),owner('a','board-a','anonymous'),null]) assert.equal(store.get('a11',principal),undefined);
  assert.equal(store.get('a11',owner()).snapshotVersion.boardRevision,2);
  const copy = store.get('a11',owner());copy.nodeRuns.push({id:'fake'});assert.equal(store.get('a11',owner()).nodeRuns.length,0);
});
test('S6: TTL starts at completion; running records cannot be evicted or pruned; steps share capacity', () => {
  let now = 100; const store = new RunStore({ now:()=>now, ttlMs:50,maxRuns:2,maxActive:2 });
  begin(store,'old'); complete(store,'old'); begin(store,'running');
  now = 151; store.prune(); assert.equal(store.get('old',owner()),undefined); assert.equal(store.get('running',owner()).status,'queued');
  assert.equal(store.reserveStep('step',new AbortController()),true);assert.equal(begin(store,'busy').ok,false);
  store.finish('step');assert.equal(begin(store,'next').ok,true);assert.equal(begin(store,'third').ok,false);
  complete(store,'next');assert.equal(begin(store,'third').ok,true);assert.equal(store.get('next',owner()),undefined);
  store.abortAll(); assert.equal(store.active.get('running').signal.aborted,true);
});
test('S6: cancel is owner-scoped and idempotent; terminal results cannot be overwritten by late events', () => {
  const store = new RunStore();const {controller}=begin(store,'r');
  assert.equal(store.cancel('r',owner('b')),undefined);assert.equal(controller.signal.aborted,false);
  assert.equal(store.cancel('r',owner()).cancelling,true);assert.equal(controller.signal.aborted,true);
  store.fail('r',Error('aborted'));store.finish('r');
  assert.equal(store.get('r',owner()).status,'cancelled');assert.equal(store.get('r',owner()).errorCode,'RUN_CANCELLED');
  complete(store,'r'); assert.deepEqual(store.cancel('r',owner()),{cancelling:false,status:'cancelled'});
  assert.ok(store.get('r',owner()).finishedAt);assert.equal(store.active.size,0);
});
test('S6: oversized UTF-8 results abort, remain compact, and cannot become success on late completion', () => {
  const store=new RunStore({maxRunBytes:2048,maxBytes:4096,maxRuns:4});
  const {controller}=begin(store,'large');store.update('large',{status:'running',nodeRuns:[{data:'測'.repeat(800)}]});
  assert.equal(controller.signal.aborted,true);assert.equal(store.get('large',owner()).errorCode,'RUN_RESULT_LIMIT');
  complete(store,'large');assert.equal(store.get('large',owner()).status,'failed');assert.ok(store.bytes<=store.maxBytes);
  assert.equal(validExecutionSession('------------------------------------'),false);assert.equal(validExecutionSession('12345678-1234-1234-1234-123456789abc'),true);
});
test('S6: aggregate capacity evicts only completed entries, never an active run',()=>{
  const store=new RunStore({maxRunBytes:4096,maxBytes:4096,maxRuns:8});
  begin(store,'old');store.update('old',{status:'success',nodeRuns:[{data:'x'.repeat(2200)}]});store.finish('old');
  begin(store,'active');store.update('active',{status:'running',nodeRuns:[{data:'x'.repeat(2200)}]});
  assert.equal(store.get('old',owner()),undefined);assert.equal(store.get('active',owner()).status,'running');
  const {controller}=begin(store,'new');store.update('new',{status:'running',nodeRuns:[{data:'x'.repeat(2200)}]});
  assert.equal(controller.signal.aborted,true);assert.equal(store.get('active',owner()).status,'running');assert.ok(store.bytes<=store.maxBytes);
});

test('formal board capacity defaults to 32 MB per run and 128 MB total; invalid settings fail closed', () => {
  assert.equal(new RunStore().maxRunBytes, 32_000_000);
  assert.equal(new RunStore().maxBytes, 128_000_000);
  assert.deepEqual(boardRunCapacity({}), { maxRunBytes: 32_000_000, maxBytes: 128_000_000 });
  assert.deepEqual(boardRunCapacity({ BOARD_RUN_TOTAL_BYTES: '256000000' }), { maxRunBytes: 32_000_000, maxBytes: 256_000_000 });
  assert.throws(() => boardRunCapacity({ BOARD_RUN_TOTAL_BYTES: '300000000' }));
  assert.throws(() => boardRunCapacity({ BOARD_RUN_MAX_BYTES: '32000001' }));
  assert.throws(() => boardRunCapacity({ BOARD_RUN_TOTAL_BYTES: '1000000' }));
});

test('shared board summaries contain only bounded counts, never inputs, outputs or HTTP responses', () => {
  const store = new RunStore({ maxRunBytes: 32_000_000, maxBytes: 128_000_000 });
  begin(store, 'r1', owner('alice', 'board-a'));
  begin(store, 'r2', owner('bob', 'board-a'));
  begin(store, 'other', owner('carol', 'board-b'));
  store.update('r1', { status: 'running', snapshot: { edges: [{ id: 'e1', source: 'n1', target: 'n2' }] },
    nodeRuns: [{ nodeId: 'n1', status: 'success', inputItems: [{ secret: 'input-secret' }],
      outputItemsByPort: { main: [{ secret: 'response-secret' }, { secret: 'response-secret' }] } }] });
  const summary = store.boardSummaries('board-a');
  assert.deepEqual(summary.map(run => run.id), ['r1', 'r2']);
  assert.equal(summary[0].nodes[0].outputCounts.main, 2);
  assert.equal(JSON.stringify(summary).includes('secret'), false);
  assert.equal(store.boardSummaries('board-b').length, 1);
  summary[0].nodes[0].outputCounts.main = 99;
  assert.equal(store.boardSummaries('board-a')[0].nodes[0].outputCounts.main, 2);
  assert.equal(store.get('r1', owner('bob', 'board-a')), undefined);
});

test('formal board run accepts more than former 8 MB while preserving aggregate eviction and TTL', () => {
  let now = 1;
  const store = new RunStore({ ...boardRunCapacity({}), now: () => now, ttlMs: 50 });
  begin(store, 'large');
  store.update('large', { status: 'success', nodeRuns: [{ nodeId: 'n1', status: 'success', outputItemsByPort: { main: [{ data: 'x'.repeat(9_000_000) }] } }] });
  store.finish('large');
  assert.equal(store.get('large', owner()).status, 'success');
  now = 52; store.prune();
  assert.equal(store.get('large', owner()), undefined);
});

test('formal board run stops at 32 MB and does not overwrite another concurrent run', () => {
  const store = new RunStore(boardRunCapacity({}));
  const first = begin(store, 'first');
  const second = begin(store, 'second', owner('bob'));
  assert.equal(first.ok && second.ok, true);
  store.update('first', { status: 'running', nodeRuns: [{ nodeId: 'a', outputItemsByPort: { main: [{ data: 'x'.repeat(32_000_000) }] } }] });
  assert.equal(first.controller.signal.aborted, true);
  assert.equal(store.get('first', owner()).errorCode, 'RUN_RESULT_LIMIT');
  assert.equal(store.get('second', owner('bob')).status, 'queued');
  assert.equal(store.boardSummaries('board-a').length, 2);
});

test('shared results retain first cancellation actor, reject cross-board access, and expire', () => {
  let now = 0;
  const store = new RunStore({ now: () => now, ttlMs: 50 });
  const first = begin(store, 'first');
  const other = begin(store, 'other', owner('b'));
  assert.equal(store.cancelBoardRun('first', 'board-b', 'wrong'), undefined);
  assert.equal(first.controller.signal.aborted, false);
  assert.equal(store.cancelBoardRun('first', 'board-a', 'Bob').cancelling, true);
  assert.equal(store.cancelBoardRun('first', 'board-a', 'Carol').cancelling, true);
  assert.equal(other.controller.signal.aborted, false);
  store.fail('first', Error('aborted')); store.finish('first');
  assert.equal(store.getBoardRun('first', 'board-a', owner('b')).cancelledByName, 'Bob');
  complete(store, 'other');
  assert.deepEqual(store.cancelBoardRun('other', 'board-a', 'Bob'), { cancelling: false, status: 'success' });
  assert.equal(store.getBoardRun('other', 'board-a', owner()).cancelledByName, undefined);
  now = 51;
  assert.equal(store.getBoardRun('first', 'board-a', owner('b')), undefined);
});

test('latest completed board run is chosen by completion order, even after a later start was cancelled', () => {
  let now = 0;
  const store = new RunStore({ now: () => ++now });
  begin(store, 'slow');
  begin(store, 'second', owner('b'));
  complete(store, 'second', 'cancelled');
  complete(store, 'slow');
  assert.deepEqual(store.boardSummaries('board-a').map(r => r.id), ['second', 'slow']);
  assert.equal(store.boardSummaries('board-a', { limit: 1 })[0].id, 'slow');
});

test('board summaries prioritize active runs when the recent capacity is exhausted', () => {
  const store = new RunStore();
  begin(store, 'old'); complete(store, 'old');
  begin(store, 'active');
  assert.deepEqual(store.boardSummaries('board-a', { limit: 1 }).map(r => r.id), ['active']);
  assert.deepEqual(store.boardSummaries('board-a', { limit: 0 }), []);
});

test('reusing a node input charges its full UTF-8 size at each status and enforces the result limit', () => {
  const inputItems = [{ json: { value: '測試🙂'.repeat(200) } }];
  const store = new RunStore({ maxRunBytes: 4000 });
  begin(store, 'input');
  function update(status, outputItemsByPort) {
    const node = { nodeId: 'a', status, inputItems, outputItemsByPort };
    store.update('input', { status, nodeRuns: [node] }, { ownedSnapshot: true, immutableNodes: true });
    return store.get('input', owner());
  }
  const running = update('running', {});
  assert.equal(store.bytes, Buffer.byteLength(JSON.stringify(running)));
  const result = update('success', { main: inputItems });
  assert.equal(result.errorCode, 'RUN_RESULT_LIMIT');
  assert.deepEqual(result.nodeRuns, []);
  assert.deepEqual(running.nodeRuns[0].inputItems, inputItems);
});

test('shared immutable node snapshots keep exact UTF-8 byte accounting and isolated reads', () => {
  const store = new RunStore();
  begin(store, 'immutable');
  const node = { nodeId: 'first', status: 'success', inputItems: [{ json: { text: '中文', payload: 'x'.repeat(2048) } }] };
  const snapshot = { nodes: [], edges: [], privateConfig: 'owner only' };
  for (const status of ['running', 'success']) {
    store.update('immutable', { status, nodeRuns: [node], snapshot }, { ownedSnapshot: true, immutableNodes: true });
    const result = store.get('immutable', owner());
    assert.equal(store.bytes, Buffer.byteLength(JSON.stringify(result)));
    result.nodeRuns[0].inputItems[0].json.text = 'changed';
    const peer = store.getBoardRun('immutable', 'board-a', owner('peer'));
    assert.equal(peer.nodeRuns[0].inputItems[0].json.text, '中文');
    assert.equal(peer.snapshot, undefined);
  }
});
