import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { writeHeapSnapshot } from 'node:v8';
import { fileURLToPath } from 'node:url';
import { setImmediate as yieldIo } from 'node:timers/promises';
import { RunStore } from '../../apps/api/src/runStore.js';
import { runWorkflow } from '../../apps/worker/src/engine.js';

assert(global.gc, 'Use node --expose-gc');
const mode = process.argv.includes('--base') ? 'base' : 'optimized';
const profiles = process.argv.includes('--snapshots');
const output = new URL('../../.tmp/s18-round2/', import.meta.url);
mkdirSync(output, {recursive:true});
const {nodes,edges} = JSON.parse(readFileSync(new URL('../../docs/s17-load/youbike-3.json',import.meta.url),'utf8')).modules.workflow.data;
const districts = ['大安區','信義區','中山區'];
const body = JSON.stringify(Array.from({length:1826},(_,i)=>({sno:String(i),sarea:districts[i%3],available_rent_bikes:i%61})));
const owner={kind:'account',id:'fixture',boardId:'fixture'};
let clock=0;
const store=new RunStore({now:()=>clock,ttlMs:50});
async function sample(phase,round) {
  const beforeGc=process.memoryUsage().heapUsed;
  await yieldIo();
  global.gc();
  await yieldIo();
  global.gc();
  const memory=process.memoryUsage();
  console.log(JSON.stringify({mode,phase,round,beforeGc,...memory,storedBytes:store.bytes,records:store.records.size,active:store.active.size}));
  if(profiles && round===0) writeHeapSnapshot(fileURLToPath(new URL(mode+'-'+phase+'.heapsnapshot',output)));
}
async function execute(round) {
  const id='heap-'+round,controller=new AbortController();
  assert(store.begin({id,owner,workflowId:'fixture',controller}));
  const result=await runWorkflow({id:'fixture',nodes,edges},{
    runId:id,signal:controller.signal,fetchImpl:async()=>new Response(body),
    immutableEventNodes:mode==='optimized',
    onEvent:value=>store.update(id,value,{ownedSnapshot:true,immutableNodes:mode==='optimized'}),
  });
  assert.equal(result.status,'success');
  store.finish(id);
}
await sample('initial',0);
for(let round=0;round<3;round++){
  await execute(round);
  await sample('retained',round);
  clock+=51;
  store.prune();
  assert.equal(store.bytes,0);
  assert.equal(store.records.size,0);
  assert.equal(store.active.size,0);
  await sample('expired',round);
}
