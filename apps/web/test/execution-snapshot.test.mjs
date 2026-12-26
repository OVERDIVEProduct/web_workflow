import test from 'node:test';
import assert from 'node:assert/strict';
import { DurabilityTracker } from '../../../packages/shared/src/yjsDurability.js';
import { awaitExecutionVersion, captureExecutionPayload, submitConfirmedExecution } from '../src/features/workflow/api/executionSnapshot.ts';
const receipt = (id, revision) => ({id,updateSeq:revision,boardRevision:revision+10,moduleRevisions:{canvas:0,workflow:revision}});

test('Discord broadcast consent matches the actual scope and never gets submitted on cancel', async () => {
  for (const [broadcast, label] of [['here', '@here'], ['everyone', '@everyone'], ['both', '@everyone / @here']]) {
    for (const approved of [true, false]) {
      const calls = [];
      await submitConfirmedExecution(async (writes, audience) => {
        calls.push([writes, audience]);
        return { response: { status: 409, ok: false }, data: { code: 'CONFIRM_WRITES', discord: true, broadcast } };
      }, (_, discord, mention) => {
        assert.ok(discord);
        assert.equal(mention, label);
        return approved;
      });
      assert.deepEqual(calls, approved ? [[false, undefined], [true, broadcast]] : [[false, undefined]]);
    }
  }
});

test('Discord writes require an explicit confirmation before a single retry', async () => {
  for (const allow of [false, true]) {
    const calls = [];
    const result = await submitConfirmedExecution(async confirmed => {
      calls.push(confirmed);
      return confirmed ? { response: { ok: true, status: 202 }, data: {} }
        : { response: { ok: false, status: 409 }, data: { code: 'CONFIRM_WRITES', discord: true } };
    }, (_, discord) => {
      assert.equal(discord, true);
      return allow;
    });
    assert.deepEqual(calls, allow ? [false, true] : [false]);
    assert.equal(result === null, !allow);
  }
});

test('S5: wait for newest persistence receipt after immediate edit, not old ACK', async()=>{
  const tracker = new DurabilityTracker(); tracker.synced();
  const old=tracker.begin(); tracker.change();
  let sent=0;
  const pending=awaitExecutionVersion({tracker,isCurrent:()=>true,requestConfirmation:()=>{const req=tracker.begin(); if(req){sent++; setTimeout(()=>tracker.acknowledge(receipt(req.id,2)),5);}},timeoutMs:500,pollMs:1});
  tracker.acknowledge(receipt(old.id,1));
  assert.equal(tracker.saved,false);
  assert.deepEqual(await pending,{boardRevision:12,workflowRevision:2}); assert.equal(sent,1);
});
test('S5: even a saved version requests a fresh confirmation to recover a stale board revision',async()=>{
  const tracker=new DurabilityTracker();tracker.synced(); const first=tracker.begin();tracker.acknowledge(receipt(first.id,1));
  const version=await awaitExecutionVersion({tracker,isCurrent:()=>true,requestConfirmation:()=>{const req=tracker.begin();if(req)setTimeout(()=>tracker.acknowledge({...receipt(req.id,1),boardRevision:99}),5);},timeoutMs:200,pollMs:1});
  assert.equal(version.boardRevision,99);
  // If the socket cannot send a new barrier, the cached ACK must not be reused.
  await assert.rejects(awaitExecutionVersion({tracker,isCurrent:()=>true,requestConfirmation:()=>{},timeoutMs:10,pollMs:1}),/未確認/);
});
test('S5: concurrent edit, session replacement, cancellation and timeout do not return a version',async()=>{
  for(const kind of ['edit','session','abort','timeout']){
    const tracker=new DurabilityTracker();tracker.synced();const controller=new AbortController();let current=true;
    const pending=awaitExecutionVersion({tracker,isCurrent:()=>current,requestConfirmation:()=>tracker.begin(),signal:controller.signal,timeoutMs:30,pollMs:1});
    if(kind==='edit')tracker.change();if(kind==='session')current=false;if(kind==='abort')controller.abort();
    await assert.rejects(pending, kind==='abort'?/取消/:kind==='timeout'?/未確認/:/已變更/);
  }
});
test('S5: confirmation retry keeps the same captured local graph, input and expected version',async()=>{
  const live={graph:{nodes:[{data:{config:{value:1}}}]},inputItems:[{json:{value:1}}],expectedVersion:{boardRevision:7,workflowRevision:3}};
  const frozen=captureExecutionPayload(live);const calls=[];
  const result=await submitConfirmedExecution(async confirmed=>{calls.push({...captureExecutionPayload(frozen),confirmed});return confirmed?{response:{ok:true,status:202},data:{runId:'x'}}:{response:{ok:false,status:409},data:{code:'CONFIRM_WRITES'}};},()=>{live.graph.nodes[0].data.config.value=9;live.inputItems[0].json.value=9;live.expectedVersion.workflowRevision=9;return true;});
  assert.equal(result.response.status,202);assert.deepEqual(calls.map(({confirmed,...rest})=>rest),[frozen,frozen]);assert.deepEqual(calls.map(x=>x.confirmed),[false,true]);
  let count=0; const conflict=await submitConfirmedExecution(async()=>{count++;return {response:{ok:false,status:409},data:{code:'EXECUTION_REVISION_CONFLICT'}};},()=>{throw Error('must not confirm revision conflicts');});
  assert.equal(conflict.response.status,409);assert.equal(count,1);
});
