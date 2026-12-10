import test from 'node:test';
import assert from 'node:assert/strict';
import { RunStore, validExecutionSession } from '../src/runStore.js';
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
