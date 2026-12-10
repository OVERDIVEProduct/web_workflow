import test from 'node:test';
import assert from 'node:assert/strict';
import { isTerminalRun, isRunStatus, pollFailure, pollRetryDelay, MAX_POLL_FAILURES, executionSessionFor, mergeRunHistory, readPendingRun, savePendingRun } from '../src/features/workflow/api/runLifecycle.ts';
const uuid = '12345678-1234-1234-1234-123456789abc';
const fakeStorage = () => {const map=new Map();return {getItem:key=>map.get(key)??null,setItem:(key,val)=>map.set(key,val),removeItem:key=>map.delete(key)};};
test('S6: polling distinguishes terminal, authorization/not-found, transient errors and bounded backoff',()=>{
  assert.equal(isTerminalRun('cancelled'),true);assert.equal(isTerminalRun('running'),false);assert.equal(isRunStatus('unknown'),false);
  for(const code of [400,401,403,404,405,410])assert.equal(pollFailure(code),'stop');
  for(const code of [429,500,503])assert.equal(pollFailure(code),'retry');
  assert.deepEqual([1,2,3,4,5,6].map(pollRetryDelay),[500,1000,2000,4000,8000,8000]);assert.equal(MAX_POLL_FAILURES,5);
});
test('S6: per-board tab execution token persists across reload, no results stored in browser',()=>{
  const storage=fakeStorage();assert.equal(executionSessionFor('demo',storage,()=>uuid),uuid);
  assert.equal(executionSessionFor('demo',storage,()=>{throw Error('unexpected regeneration');}),uuid);
  assert.notEqual(executionSessionFor('local-b',storage,()=>uuid.replace('a','b')),uuid);
  assert.equal(executionSessionFor('blocked',{getItem(){throw Error('blocked');}},()=>uuid),uuid);
});
test('S6: pending run reference can be recovered and cleared per board',()=>{
  const storage=fakeStorage();savePendingRun('demo',storage,{id:uuid,targetNodeId:'limit'});assert.deepEqual(readPendingRun('demo',storage),{id:uuid,targetNodeId:'limit'});assert.equal(readPendingRun('local',storage),null);
  savePendingRun('demo',storage,null);assert.equal(readPendingRun('demo',storage),null);
});
test('S6: history merges by Run ID and completion time, retaining ten newest records',()=>{
  const items=Array.from({length:12},(_,i)=>({id:String(i),finishedAt:new Date(i*1000).toISOString()}));
  const result=mergeRunHistory(items,[{...items[11],status:'success'}]);assert.equal(result.length,10);assert.equal(result[0].id,'2');assert.equal(result.at(-1).status,'success');
});
