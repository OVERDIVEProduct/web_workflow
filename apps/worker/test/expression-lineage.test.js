import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveExpression, validateExpression } from '../../../packages/shared/src/expression.js';
import { runWorkflow, runNodeStep } from '../src/engine.js';

const n = (id, type, config = {}) => ({ id, type, data: { config } });
const e = (source, target, sourceHandle = 'main') => ({ id: `${source}-${target}-${sourceHandle}`, source, target, sourceHandle });
const graph = (nodes, edges) => ({ id: 's7-test', nodes, edges });
const run = (g, options = {}) => runWorkflow(g, { triggerId: 't', ...options });
const output = (r, id) => r.nodeRuns.filter(x => x.nodeId === id).map(x => x.outputItemsByPort.main.map(i => i.json));
const ref = (nodeRun, item, outputPort = 'main') => ({ workflowId: 's7-test', runId: nodeRun.runId, nodeRunId: nodeRun.id, nodeId: nodeRun.nodeId, outputPort, itemId: item.itemId });

test('S7 shared grammar retains JSON types, quotes/braces in keys, interpolation, and rejects unsafe or incomplete expressions', () => {
  const json = { 'x}}y': { 'odd"key': [false, null, 0] }, arr: [7], '0': 'text' };
  const expr = '{{ $json["x}}y"]["odd\\"key"][0] }}';
  assert.equal(validateExpression(expr), true);
  assert.equal(resolveExpression(expr, json, 'r'), false);
  assert.deepEqual(resolveExpression('{{ $json["x}}y"]["odd\\"key"] }}', json, 'r'), [false, null, 0]);
  assert.equal(resolveExpression('run={{$run.id}}; value={{$json.arr[0]}}', json, 'r'), 'run=r; value=7');
  assert.equal(resolveExpression('{{ $json[0] }}', json, 'r'), undefined);
  assert.equal(resolveExpression('{{ $json["0"] }}', json, 'r'), 'text');
  for (const bad of ['{{$json[9007199254740992]}}', '{{$json["bad\\x"]}}', '{{$json.constructor}}', '{{$json["\\u005f_proto__"]}}', '{{$json.arr[0] + 1}}', '{{$json.arr[0]', '{{$node["x"].all("discarded").json}}']) {
    assert.equal(validateExpression(bad), false, bad);
    assert.throws(() => resolveExpression(bad, json, 'r'), undefined, bad);
  }
});

test('S7 Split Out, Sort, Limit and Filter retain exact parent item through real execution', async () => {
  const g = graph([
    n('t','manualTrigger',{initialItems:[{ order:'A', values:[3,1] },{order:'B',values:[4,2]}]}),
    n('split','splitOut',{fieldPath:'values',includeOtherFields:false}),
    n('filter','filter',{field:'value',operator:'gt',value:1}),
    n('sort','sort',{field:'value',direction:'desc'}), n('limit','limit',{count:2}),
    n('set','set',{fields:[{name:'order',value:'{{$node["t"].item.json.order}}'},{name:'sourceValue',value:'{{$node["split"].item.json.value}}'},{name:'kept',value:'{{$node["filter"].all().json.value}}'}]}),
  ],[e('t','split'),e('split','filter'),e('filter','sort'),e('sort','limit'),e('limit','set')]);
  const r=await run(g); assert.equal(r.status,'success',r.error);
  assert.deepEqual(output(r,'set'),[[{value:4,order:'B',sourceValue:4,kept:[3,4,2]},{value:3,order:'A',sourceValue:3,kept:[3,4,2]}]]);
});

test('S7 IF routes invoke the same downstream node twice; each resolves its own run and port', async () => {
  const g=graph([n('t','manualTrigger',{initialItems:[{v:1},{v:2},{v:3}]}),n('if','if',{field:'v',operator:'gt',value:1}),n('branch','set',{fields:[{name:'v2',value:'{{$node["if"].item.json.v}}'}]}),n('read','set',{fields:[{name:'first',value:'{{$node["branch"].first().json.v}}'},{name:'last',value:'{{$node["branch"].last().json.v}}'},{name:'all',value:'{{$node["branch"].all().json.v}}'}]})],[e('t','if'),e('if','branch','true'),e('if','branch','false'),e('branch','read')]);
  const r=await run(g); assert.equal(r.status,'success',r.error);
  assert.deepEqual(output(r,'read'),[[{v:1,v2:1,first:1,last:1,all:[1]}],[{v:2,v2:2,first:2,last:3,all:[2,3]},{v:3,v2:3,first:2,last:3,all:[2,3]}]]);
  const partial=await run(g,{targetNodeId:'read',previousRuns:[r]}); assert.equal(partial.status,'success',partial.error);
  assert.deepEqual(output(partial,'read'),output(r,'read'));
  assert.ok(partial.nodeRuns.filter(x=>x.nodeId==='branch').every(x=>x.reused));
});

test('S7 lineage traverses two distinct items from one Node Run and rejects ambiguous links', () => {
  const a={id:'a',nodeId:'a',runId:'r',status:'success',outputItemsByPort:{main:[{itemId:'a1',json:{v:1}},{itemId:'a2',json:{v:2}}]}};
  const b={id:'b',nodeId:'b',runId:'r',status:'success',outputItemsByPort:{main:[{itemId:'b1',json:{},lineage:[ref(a,a.outputItemsByPort.main[0])]},{itemId:'b2',json:{},lineage:[ref(a,a.outputItemsByPort.main[1])]}]}};
  const c={id:'c',nodeId:'c',runId:'r',status:'success',outputItemsByPort:{main:[{itemId:'c1',json:{},lineage:b.outputItemsByPort.main.map(i=>ref(b,i))}]}};
  const item=c.outputItemsByPort.main[0];
  const ctx={workflowId:'s7-test',item,nodeRuns:[a,b,c],sourceContext:ref(c,item)};
  assert.throws(()=>resolveExpression('{{$node["a"].item.json.v}}',item.json,'r',ctx),/Ambiguous related item/);
  assert.deepEqual(resolveExpression('{{$node["a"].all().json.v}}',item.json,'r',ctx),[1,2]);
  b.outputItemsByPort.main[0].lineage=[];
  assert.equal(resolveExpression('{{$node["a"].item.json.v}}',item.json,'r',ctx),2);
  b.outputItemsByPort.main[1].lineage[0].runId='wrong';
  assert.throws(()=>resolveExpression('{{$node["a"].item.json.v}}',item.json,'r',ctx),/No related item/);
  b.outputItemsByPort.main[1].lineage[0].runId='r'; b.outputItemsByPort.main[1].lineage[0].workflowId='wrong';
  assert.throws(()=>resolveExpression('{{$node["a"].item.json.v}}',item.json,'r',ctx),/No related item/);
});

test('S7 ambiguous ancestor runs are rejected rather than chosen by latest run', () => {
  const a={id:'a1',nodeId:'a',runId:'old',outputItemsByPort:{main:[{itemId:'x',json:{v:1}}]}};
  const b={id:'a2',nodeId:'a',runId:'new',outputItemsByPort:{main:[{itemId:'y',json:{v:2}}]}};
  const item={itemId:'z',json:{},lineage:[ref(a,a.outputItemsByPort.main[0]),ref(b,b.outputItemsByPort.main[0])]};
  const c={id:'c',nodeId:'c',runId:'new',outputItemsByPort:{main:[item]}};
  const ctx={item,nodeRuns:[a,b,c],sourceContext:ref(c,item)};
  assert.throws(()=>resolveExpression('{{$node["a"].first().json.v}}',{},'new',ctx),/Ambiguous related run/);
  assert.throws(()=>resolveExpression('{{$node["a"].item.json.v}}',{},'new',ctx),/Ambiguous related item/);
});

test('S7 pin replay creates fresh identities, strips stale lineage and cannot reuse live-mode cache', async () => {
  const t=n('t','manualTrigger',{initialItems:[{v:'live'}]});
  t.data.pinnedData={version:1,outputItemsByPort:{main:[{json:{v:'pinned'},itemId:'old-pin'},{json:{v:'second'},itemId:'old-pin'}]}};
  const g=graph([t,n('set','set',{fields:[{name:'upstream',value:'{{$node["t"].item.json.v}}'}]})],[e('t','set')]);
  const live=await run(g); assert.equal(live.status,'success');
  const pinned=await run(g,{targetNodeId:'set',previousRuns:[live],usePinnedData:true});
  assert.equal(pinned.status,'success',pinned.error); assert.deepEqual(output(pinned,'set'),[[{v:'pinned',upstream:'pinned'},{v:'second',upstream:'second'}]]);
  const p=pinned.nodeRuns[0].outputItemsByPort.main; assert.equal(new Set(p.map(i=>i.itemId)).size,2); assert.ok(p.every(i=>i.itemId!=='old-pin' && !i.lineage));
  const liveAgain=await run(g,{targetNodeId:'set',previousRuns:[pinned]}); assert.deepEqual(output(liveAgain,'set'),[[{v:'live',upstream:'live'}]]);
});

test('S7 legacy caches without stable Item IDs are recomputed; unrelated workflow caches ignored', async () => {
  const g=graph([n('t','manualTrigger',{initialItems:[{v:7}]}),n('set','set',{fields:[{name:'upstream',value:'{{$node["t"].item.json.v}}'}]})],[e('t','set')]);
  const initial=await run(g); delete initial.nodeRuns[0].outputItemsByPort.main[0].itemId;
  const partial=await run(g,{targetNodeId:'set',previousRuns:[initial]}); assert.equal(partial.status,'success',partial.error); assert.equal(partial.nodeRuns[0].reused,undefined);
  const foreign=structuredClone(partial); foreign.workflowId='foreign';
  const next=await run(g,{targetNodeId:'set',previousRuns:[foreign]}); assert.equal(next.status,'success',next.error); assert.equal(next.nodeRuns[0].reused,undefined);
});

test('S7 isolated Step rejects fabricated lineage and instructs Execute To Here', async () => {
  const node=n('set','set',{fields:[{name:'read',value:'{{$node["t"].item.json.v}}'}]});
  const input=[{json:{v:7},itemId:'forged',lineage:[{workflowId:'s7-test',runId:'r',nodeRunId:'nr',nodeId:'t',outputPort:'main',itemId:'fake'}]}];
  const r=await runNodeStep(node,input); assert.equal(r.status,'failed'); assert.match(r.error,/Execute To Here/);
});
