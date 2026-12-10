import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorkflow, runNodeStep } from '../src/engine.js';
const node=(id,type,config)=>({id,type,data:{config}});
function gate(){let release;const promise=new Promise(r=>release=r);return {promise,release};}

test('S5: worker graph is fixed before first async HTTP, even when caller mutates original node config',async()=>{
 const hold=gate(); const entered=gate();
 const graph={id:'w',nodes:[node('t','manualTrigger',{initialItems:[{n:1}]}),node('h','httpRequest',{url:'https://httpbin.org/anything',method:'GET'}),node('l','limit',{count:1})],edges:[{id:'th',source:'t',target:'h'},{id:'hl',source:'h',target:'l'}]};
 const running=runWorkflow(graph,{triggerId:'t',fetchImpl:async()=>{entered.release();await hold.promise;return Response.json([{n:1},{n:2}]);}});
 await entered.promise;graph.nodes[2].data.config.count=0;graph.edges.length=0;hold.release();
 const run=await running;assert.equal(run.status,'success');assert.equal(run.snapshot.nodes[2].data.config.count,1);assert.equal(run.nodeRuns.find(n=>n.nodeId==='l').outputItemsByPort.main.length,1);
});
test('S5: single-step returned input and settings are captured before async HTTP',async()=>{
 const hold=gate(),entered=gate();const input=[{json:{n:1}}];const request=node('h','httpRequest',{url:'https://httpbin.org/anything',method:'GET'});
 const running=runNodeStep(request,input,{fetchImpl:async url=>{assert.equal(url.hostname,'httpbin.org');entered.release();await hold.promise;return Response.json({ok:true});}});
 await entered.promise;input[0].json.n=999;request.data.config.url='https://example.com';hold.release();const result=await running;assert.equal(result.status,'success');assert.deepEqual(result.inputItems,[{json:{n:1}}]);
});
