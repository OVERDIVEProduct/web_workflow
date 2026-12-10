import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorkflow, runNodeStep } from '../src/engine.js';
const t={id:'t',type:'manualTrigger',data:{config:{initialItems:[{}]}}};
const h={id:'h',type:'httpRequest',data:{config:{method:'GET',url:'https://httpbin.org/hold',timeout:10000}}};
const graph={id:'timeout-workflow',nodes:[t,h],edges:[{id:'th',source:'t',target:'h',sourceHandle:'main'}]};
const fetchImpl=(_url,{signal})=>new Promise((resolve,reject)=>{if(signal.aborted)reject(Error('aborted'));else signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true});});
test('S6: workflow deadline is failure with RUN_TIMEOUT, one complete terminal event, and node duration',async()=>{
  const events=[];const run=await runWorkflow(graph,{triggerId:'t',fetchImpl,timeoutMs:30,onEvent:r=>events.push(r)});
  assert.equal(run.status,'failed');assert.equal(run.errorCode,'RUN_TIMEOUT');assert.ok(run.finishedAt);assert.equal(events.filter(e=>e.status!=='running').length,1);assert.deepEqual(events.at(-1),run);assert.ok(run.nodeRuns.at(-1).durationMs>=0);
});
test('S6: node step has distinct run and node-run IDs, timestamps and timeout code',async()=>{
  const run=await runNodeStep(h,[{json:{}}],{fetchImpl,timeoutMs:20});assert.equal(run.status,'failed');assert.equal(run.errorCode,'RUN_TIMEOUT');assert.notEqual(run.id,run.runId);assert.ok(run.startedAt);assert.ok(run.finishedAt);
  const controller=new AbortController();controller.abort();const cancelled=await runNodeStep(h,[{json:{}}],{fetchImpl,signal:controller.signal});assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.errorCode,'RUN_CANCELLED');
});
