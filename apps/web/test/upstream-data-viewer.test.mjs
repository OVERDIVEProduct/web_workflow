import test from 'node:test';
import assert from 'node:assert/strict';
import { upstreamDistances, resolveUpstreamData, inputEmptyText, actualInputIsStale, selectViewerRuns } from '../src/features/workflow/components/node-config/upstreamData.ts';
import { viewerSlice, validViewerItems, displayItems, getFields, readField, buildSchema } from '../src/features/workflow/components/data-viewer/dataViewerUtils.ts';
import { jsonMappingTokens } from '../src/features/workflow/components/data-viewer/jsonMapping.ts';
import { sampleOperand } from '../src/features/workflow/nodes/shared/conditionInput.ts';
const items = (...n) => n.map(v=>({json:{v},itemId:`item-${v}`}));
const edge=(id,source,target,sourceHandle='main')=>({id,source,target,sourceHandle});
const edges=[edge('a','trigger','if'),edge('b','if','target','false'),edge('c','if','target','true')];
const r1={id:'if-run-1',nodeId:'if',status:'success',outputItemsByPort:{true:items(1),false:items(2)}};
const r2={id:'if-run-2',nodeId:'if',status:'success',outputItemsByPort:{true:items(3),false:[]}};
const actual={id:'target-run',sourceEdgeId:'b',sourceNodeRunId:r1.id,inputItems:items(2),status:'success',outputItemsByPort:{main:items(2)}};
const base={sourceId:'if',sourceRunId:'',sourcePort:'',runs:[r1,r2],currentRun:actual,edges,nodeId:'target'};

test('S8 shortest ancestor distances deduplicate converging routes and tolerate a cycle; discarded not a route',()=>{
 const result=upstreamDistances('target',[...edges,edge('d','trigger','target'),edge('e','target','trigger'),edge('x','filter','target','discarded'),edge('f','other','trigger')]);
 assert.deepEqual(result.ancestors,['if','trigger','other']);
 assert.deepEqual([...result.distances],[['target',0],['if',1],['trigger',1],['other',2]]);
});
test('S8 default IF selection follows exact source Node Run and incoming edge, not latest or first edge',()=>{
 const v=resolveUpstreamData(base);assert.equal(v.sourceRun.id,r1.id);assert.equal(v.activePort,'false');assert.deepEqual(v.items,items(2));
});
test('S8 explicit browse of another Run requires a branch selection, including a valid empty branch',()=>{
 const v=resolveUpstreamData({...base,sourceRunId:r2.id});assert.equal(v.activePort,'');assert.equal(v.items,null);
 assert.deepEqual(resolveUpstreamData({...base,sourceRunId:r2.id,sourcePort:'false'}).items,[]);
 assert.deepEqual(resolveUpstreamData({...base,sourceRunId:r2.id,sourcePort:'true'}).items,items(3));
});
test('S8 missing selected Run or port and ambiguous ancestor do not fall back to unrelated results',()=>{
 for (const args of [{sourceRunId:'expired'}, {sourcePort:'missing'}, {currentRun:undefined}]) assert.equal(resolveUpstreamData({...base,...args}).items,null);
 const v=resolveUpstreamData({...base,currentRun:undefined});assert.match(inputEmptyText('if',v),/請選擇上游 Run/);
});
test('S8 actual INPUT is immutable and is never inferred from another source or empty branch',()=>{
 const browsing=resolveUpstreamData({...base,sourceRunId:r2.id,sourcePort:'true'});assert.deepEqual(browsing.items,items(3));
 assert.strictEqual(resolveUpstreamData({...base,sourceId:''}).items,actual.inputItems);
 assert.equal(resolveUpstreamData({...base,sourceId:'',currentRun:undefined}).items,null);
 assert.deepEqual(resolveUpstreamData({...base,sourceId:'',currentRun:{...actual,inputItems:[]}}).items,[]);
 assert.equal(sampleOperand({kind:'path',segments:['v']},browsing.items,{items:actual.inputItems,nodeRuns:[],workflowId:'wf'}).value,2);
});
test('S8 Filter discarded cannot enter the upstream selector; failed Run is not an empty successful result',()=>{
 const filter={id:'f1',nodeId:'f',status:'success',outputItemsByPort:{main:[],discarded:items(9)}};
 const args={...base,sourceId:'f',runs:[filter],currentRun:undefined};const v=resolveUpstreamData(args);
 assert.deepEqual(v.ports,['main']);assert.deepEqual(v.items,[]);assert.equal(resolveUpstreamData({...args,sourcePort:'discarded'}).items,null);
 const failed=resolveUpstreamData({...args,runs:[{...filter,status:'failed'}]});assert.equal(failed.items,null);assert.match(inputEmptyText('f',failed),/failed/);
});
test('S8 target config edit does not make its recorded INPUT stale, but upstream changes or rewiring do',()=>{
 assert.equal(actualInputIsStale(actual,[r1,r2],new Set(['target']),edges,edges),false);
 assert.equal(actualInputIsStale(actual,[r1,r2],new Set(['if','target']),edges,edges),true);
 assert.equal(actualInputIsStale(actual,[r1,r2],new Set(),edges.filter(e=>e.id!=='b'),edges),true);
 assert.equal(actualInputIsStale(actual,[r1,r2],new Set(),edges.map(e=>e.id==='b'?{...e,sourceHandle:'true'}:e),edges),true);
 assert.equal(actualInputIsStale(actual,[r2],new Set(),edges,edges),true);
});
test('S8 malformed input, missing result and zero items are distinct',()=>{
 for(const invalid of [null,undefined,{},[{json:null}],[{json:[]}],[{json:1}],[Object.create({json:{v:1}})]]) assert.equal(validViewerItems(invalid),false);
 assert.equal(validViewerItems([]),true);assert.equal(validViewerItems([{json:{}}]),true);assert.equal(validViewerItems(items(0)),true);
});
test('S8 Table and JSON share exact filtered page; Schema is a bounded overview of the same result',()=>{
 const data=Array.from({length:301},(_,i)=>({json:{id:i,kind:i%2?'odd':'even',zero:0,no:false,n:null,nested:{v:[i]}}}));
 const result=viewerSlice(data,'even',10,99);assert.equal(result.filtered.length,151);assert.equal(result.info.current,15);assert.deepEqual(result.rows.map(x=>x.json.id),[300]);
 assert.deepEqual(JSON.parse(jsonMappingTokens(result.rows).map(t=>t.text).join('')),displayItems(result.rows));
 assert.deepEqual(result.schemaItems,result.filtered);assert.deepEqual(buildSchema(displayItems(result.schemaItems)).find(x=>x.name==='no').types,['boolean']);
 assert.equal(viewerSlice(data,'',25,0).schemaItems.length,200);assert.equal(readField(result.rows[0],'zero'),0);assert.equal(readField(result.rows[0],'no'),false);assert.equal(readField(result.rows[0],'n'),null);
 assert.ok(getFields(data).includes('nested'));assert.equal(data.length,301);
});

test('S8 workflow history and standalone Step remain separate; expired selection never substitutes another batch',()=>{
 const target={...actual,nodeId:'target'};
 const oldTarget={...target,id:'old-target',inputItems:items(7)};
 const step={...target,id:'step',inputItems:items(8)};
 const groups=[{id:'recent',status:'success',nodeRuns:[r1,r2,target],staleNodeIds:new Set()},{id:'old',status:'success',nodeRuns:[oldTarget],staleNodeIds:new Set(['target'])}];
 const args={groups,historyId:'',defaultGroupId:'recent',allNodeRuns:groups[0].nodeRuns,nodeRuns:[target],stepRuns:[step],nodeId:'target',selectedRunId:'',hide:false};
 assert.equal(selectViewerRuns(args).currentRun.id,target.id);
 assert.equal(selectViewerRuns({...args,selectedRunId:'step'}).currentRun.id,'step');
 const historical=selectViewerRuns({...args,historyId:'old'});assert.equal(historical.currentRun.id,'old-target');assert.deepEqual(historical.groupRuns,[oldTarget]);assert.deepEqual(historical.runs,[oldTarget]);
 assert.equal(selectViewerRuns({...args,historyId:'old',selectedRunId:'step'}).currentRun,undefined);
 assert.equal(selectViewerRuns({...args,historyId:'expired'}).currentRun,undefined);
 assert.equal(selectViewerRuns({...args,nodeRuns:[]}).currentRun,undefined);
 assert.equal(selectViewerRuns({...args,hide:true}).currentRun,undefined);
});
