import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorkflow, runNodeStep } from '../src/engine.js';
import { chain,fetchProducts,outRows,expectedRows } from './support/workflow-fixture.js';
import { nodeKinds } from '../src/nodes/registry.js';

const n = (id,type,config={}) => ({id,type,data:{config}});
const e = (source,target,sourceHandle='main') => ({id:`${source}-${target}-${sourceHandle}`,source,target,sourceHandle});
const items = (...rows) => rows.map(json=>({json}));
const jsonPorts = r => Object.fromEntries(Object.entries(r.outputItemsByPort).map(([port, rows])=>[port,rows.map(i=>i.json)]));
const rows = [{id:1,price:20,active:false},{id:2,price:90,active:true},{id:3,price:50,active:true}];
const fakeFetch = async url => new Response(JSON.stringify({id:Number(new URL(url).searchParams.get('id'))}),{headers:{'content-type':'application/json'}});
const cases = [
 ['manualTrigger',{initialItems:rows},[],{main:rows}],
 ['webhookTrigger',{method:'POST'},[],{main:[{method:'POST',body:{id:7}}]}],
 ['scheduleTrigger',{frequency:'daily',time:'08:15',timeZone:'Asia/Taipei'},[],{main:[{scheduledAt:'2026-01-01T00:15:00Z',timeZone:'Asia/Taipei'}]}],
 ['discord',{connectionId:'0234aef2-5357-4952-a112-958e42b84d28',content:'ID {{$json.id}}'},rows,{main:[{sent:1,items:3}]}],
 ['httpRequest',{url:'https://httpbin.org/anything',method:'GET',query:[{name:'id',value:'{{$json.id}}',valueMode:'expression'}]},rows,{main:[{id:1},{id:2},{id:3}]}],
 ['filter',{field:'active',operator:'eq',value:true},rows,{main:rows.slice(1),discarded:rows.slice(0,1)}],
 ['if',{field:'price',operator:'gt',value:60},rows,{true:[rows[1]],false:[rows[0],rows[2]]}],
 ['set',{keepOtherFields:false,fields:[{name:'price',value:'{{$json.price}}',valueMode:'expression'},{name:'literal',value:'{{$json.id}}',valueMode:'fixed'}]},rows,{main:rows.map(x=>({price:x.price,literal:'{{$json.id}}'}))}],
 ['sort',{fields:[{field:'price',direction:'desc'}]},rows,{main:[rows[1],rows[2],rows[0]]}],
 ['limit',{count:2,position:'last'},rows,{main:rows.slice(1)}],
 ['splitOut',{fieldPath:'values',includeOtherFields:false},[{values:[0,false,null]}],{main:[{value:0},{value:false},{value:null}]}],
 ['output',{},rows,{}],
];
for (const [type,config,input,expected] of cases) {
 test(`S10 ${type}: Step and Workflow agree on data and port contract`,async()=>{
  const node=n('subject',type,config);
  const trigger=['manualTrigger','webhookTrigger','scheduleTrigger'].includes(type);
  const triggerData=trigger && type!=='manualTrigger' ? expected.main[0] : undefined;
  const options={fetchImpl:fakeFetch,triggerData,sendDiscord:async()=>{}};
  const step=await runNodeStep(node,items(...input),options);
  assert.equal(step.status,'success',step.error);assert.deepEqual(jsonPorts(step),expected);
  const triggerId=trigger?'subject':'trigger';
  const graph={id:`s10-${type}`,nodes:trigger?[node]:[n('trigger','manualTrigger',{initialItems:input}),node],edges:trigger?[]:[e('trigger','subject')]};
  const run=await runWorkflow(graph,{triggerId,...options});assert.equal(run.status,'success',run.error);
  const executed=run.nodeRuns.find(r=>r.nodeId==='subject');assert.deepEqual(jsonPorts(executed),expected);
  assert.deepEqual(executed.inputItems.map(i=>i.json),input);
  for(const output of Object.values(executed.outputItemsByPort))for(const item of output)assert.ok(item.itemId);
 });
}
test('S10 matrix covers every registered node',()=>assert.deepEqual(cases.map(c=>c[0]).sort(),[...nodeKinds].sort()));

test('S10 nine-node chain: exact branch results, lineage, partial execution and stale upstream cache',async()=>{
 let calls=0;const fetchImpl=async (...args)=>{calls++;return fetchProducts(...args)};
 const g=chain();const options={triggerId:'t',fetchImpl};const full=await runWorkflow(g,options);
 assert.equal(full.status,'success',full.error);assert.equal(calls,2);
 const expected=expectedRows;
 assert.deepEqual(outRows(full),expected);assert.equal(full.nodeRuns.filter(r=>r.nodeId==='set').length,2);
 const byId=new Map(full.nodeRuns.map(r=>[r.id,r]));
 for(const nr of full.nodeRuns)for(const output of Object.values(nr.outputItemsByPort))for(const item of output)for(const link of item.lineage??[]){const source=byId.get(link.nodeRunId);assert.equal(source.nodeId,link.nodeId);assert.equal(source.runId,link.runId);assert.ok(source.outputItemsByPort[link.outputPort].some(i=>i.itemId===link.itemId));}
 const partial=await runWorkflow(g,{...options,targetNodeId:'limit',previousRuns:[full]});assert.equal(partial.status,'success',partial.error);assert.deepEqual(outRows(partial,'limit'),expected);assert.ok(!partial.nodeRuns.some(r=>r.nodeId==='out'));assert.equal(calls,2);
 g.nodes.find(n=>n.id==='f').data.config.value=false;
 const changed=await runWorkflow(g,{...options,targetNodeId:'limit',previousRuns:[full,partial]});assert.equal(changed.status,'success',changed.error);assert.equal(calls,2);assert.equal(changed.nodeRuns.find(r=>r.nodeId==='f').reused,undefined);assert.deepEqual(outRows(changed,'limit').map(r=>r.price),[100]);
 g.nodes.find(n=>n.id==='h').data.config.url='https://httpbin.org/anything?changed=1';
 const upstream=await runWorkflow(g,{...options,targetNodeId:'limit',previousRuns:[changed]});assert.equal(upstream.status,'success',upstream.error);assert.equal(calls,4);
});
test('S10 cached Run data must not alias previous Run data',async()=>{
 const graph=chain();const options={triggerId:'t',fetchImpl:fetchProducts};const first=await runWorkflow(graph,options);const before=structuredClone(first);
 const next=await runWorkflow(graph,{...options,targetNodeId:'limit',previousRuns:[first]});assert.equal(next.status,'success',next.error);
 const reused=next.nodeRuns.find(r=>r.nodeId==='h');assert.ok(reused.reused);reused.outputItemsByPort.main[0].json.products[0].price=-999;reused.inputItems[0].json.batch='changed';
 assert.deepEqual(first,before);
});
test('S10 empty Filter or Limit outputs do not schedule downstream work',async()=>{
 for(const [type,config] of [['filter',{field:'price',operator:'gt',value:1000}],['limit',{count:0}]]){
  const g={id:`empty-${type}`,nodes:[n('t','manualTrigger',{initialItems:rows}),n('x',type,config),n('out','output')],edges:[e('t','x'),e('x','out')]};
  const r=await runWorkflow(g,{triggerId:'t'});assert.equal(r.status,'success',r.error);assert.deepEqual(r.nodeRuns.map(n=>n.nodeId),['t','x']);assert.deepEqual(r.nodeRuns[1].outputItemsByPort.main,[]);
 }
});

test('S10 Manual Trigger respects the same 10,000 item ceiling as downstream nodes',async()=>{
 const valid=await runNodeStep(n('t','manualTrigger',{initialItems:Array.from({length:10000},()=>({}))}));assert.equal(valid.status,'success',valid.error);assert.equal(valid.outputItemsByPort.main.length,10000);
 const node=n('t','manualTrigger',{initialItems:Array.from({length:10001},()=>({}))});
 const step=await runNodeStep(node);assert.equal(step.status,'failed');assert.match(step.error,/Item limit exceeded/);
 const run=await runWorkflow({id:'s10-trigger-cap',nodes:[node],edges:[]},{triggerId:'t'});assert.equal(run.status,'failed');assert.match(run.error,/Item limit exceeded/);
});
