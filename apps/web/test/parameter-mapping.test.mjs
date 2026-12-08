// Parameter mapping and explicit index/value mapping regression tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mapParameter, supportsParameterMapping, validMappedPath } from '../src/features/workflow/nodes/shared/parameterMapping.ts';
import { mappingReference, resolveInputFieldDrop, readInputFieldDrop, INPUT_FIELD_MIME } from '../src/features/workflow/nodes/shared/inputFieldDrag.ts';
import { jsonMappingTokens } from '../src/features/workflow/components/data-viewer/jsonMapping.ts';
import { buildSchema } from '../src/features/workflow/components/data-viewer/dataViewerUtils.ts';
import { runNodeStep, runWorkflow } from '../../worker/src/engine.js';
import { remapImportedGraph } from '../src/features/workflow/api/boardTransfer.ts';
import { remapBoardGraph } from '../../api/src/boardModules/boardTransfer.js';
import { resolveMappedParameter } from '../../../packages/shared/src/expression.js';
import { evaluate, evaluateBody } from '../src/features/workflow/nodes/httpRequest/httpRequestUtils.ts';
import { measureColumns } from '../src/features/workflow/components/data-viewer/columnSizing.ts';
import { operandFromMapping } from '../src/features/workflow/nodes/shared/smartOperandInput.ts';

{
const key=(segments,types=['number'],source)=>({segments,types,...(source?{source}:{})});
const val=(value,segments=['v'])=>({...key(segments,[value===null?'null':Array.isArray(value)?'array':typeof value]),valueSource:{value}});
const map=(ref,target='value')=>{const result=mapParameter(ref,target); assert.equal(result.ok,true,result.error); return result.mapped;};
const node=(type,config,id=type)=>({id,type,position:{x:0,y:0},data:{label:type,config}});
const step=(type,config,items,options)=>runNodeStep(node(type,config),items.map(json=>({json})),options);
const out=r=>{assert.equal(r.status,'success',r.error);return r.outputItemsByPort.main.map(i=>i.json);};

test('S9 Schema/Table/JSON Key generates the same expression; Value preserves exact type',()=>{
  const items=[{json:{price:0,active:false,empty:null,code:'00123',template:'{{ $json.price }}'}}];
  const schema=buildSchema(items.map(i=>i.json),0,true).find(f=>f.name==='price');
  const refs=[key([schema.name],schema.types),key(['price']),jsonMappingTokens(items).find(t=>t.text==='"price"').reference];
  for(const ref of refs) assert.deepEqual(map(ref),{value:'{{ $json.price }}',mode:'expression'});
  for(const value of [0,false,null,'00123','',[],{},'{{ $json.price }}']) assert.deepEqual(map(val(value)),{value,mode:'fixed'});
  assert.equal(mapParameter(val(NaN),'value').ok,false);
  assert.equal(mapParameter(key(['__proto__']),'value').ok,false);
  assert.equal(mapParameter(key(['v'],['string'],{nodeId:'f',outputPort:'discarded'}),'value').ok,false);
  assert.deepEqual(['filter','if','set','sort','limit','splitOut','httpRequest','manualTrigger','output'].map(supportsParameterMapping),[true,true,true,true,true,true,true,false,false]);
});

test('S9 source identity and explicit index selection do not mutate fixed source; obsolete scopes rejected',()=>{
  const source={nodeId:'if-1',outputPort:'false',directInput:true};
  const ref=val(false,['list',0]);
  assert.deepEqual(mappingReference(ref,source),ref);
  const path=mappingReference(key(['list',0],['boolean']),source);
  assert.deepEqual(path,key(['list',0],['boolean'],source));
  assert.deepEqual(map(path),{value:'{{ $node["if-1"].item("false").json.list[0] }}',mode:'expression'});
  assert.deepEqual(map(path,'path'),{value:'list[0]',mode:'fixed'});
  assert.equal(mapParameter({...path,source:{...source,directInput:false}},'path').ok,false);
  const scope={}; assert.equal(resolveInputFieldDrop({scope,field:ref,token:'1'},{},'1'),null);
  assert.equal(resolveInputFieldDrop({scope,field:ref,token:'1'},scope,'2'),null);
});

test('S9 actual Worker Set executes mapped fixed values literally and dynamic paths per item',async()=>{
  const samples=[false,0,null,'00123','{{ $json.price }}',{nested:['{{ $json.price }}']},[]];
  const fields=samples.map((v,i)=>({name:`f${i}`,value:map(val(v)).value,valueMode:'fixed'}));
  const expression=map(key(['order.total'])); fields.push({name:'dynamic',value:expression.value,valueMode:expression.mode},{name:'legacy',value:'{{$json.price}}'});
  const rows=[{price:11,'order.total':90},{price:22,'order.total':40}];
  const result=out(await step('set',{fields,keepOtherFields:false},rows));
  assert.deepEqual(result.map(x=>x.dynamic),[90,40]);assert.deepEqual(result.map(x=>x.legacy),[11,22]);
  for(const row of result) samples.forEach((v,i)=>assert.deepEqual(row[`f${i}`],v));
  assert.equal(resolveMappedParameter('{{ $json.price }}','fixed',rows[0]),'{{ $json.price }}');
  assert.throws(()=>resolveMappedParameter('plain','expression',rows[0]),/Invalid parameter/);
});

test('S9 actual Sort and Split Out support quoted top-level keys, nested arrays and typed indexes',async()=>{
  const path=map(key(['訂單.明細',0,'金額']),'path').value;
  assert.equal(path,'["訂單.明細"][0]["金額"]'); assert.ok(validMappedPath(path));
  const rows=[{id:'a','訂單.明細':[{'金額':4}]},{id:'b','訂單.明細':[{'金額':2}]}];
  assert.deepEqual(out(await step('sort',{fields:[{field:path,direction:'asc'}]},rows)).map(x=>x.id),['b','a']);
  const splitPath=map(key(['訂單.明細'],['array']),'arrayPath').value;
  assert.deepEqual(out(await step('splitOut',{fieldPath:splitPath,includeOtherFields:false},rows)),[{'金額':4},{'金額':2}]);
  assert.equal(mapParameter(key(['id'],['string']),'arrayPath').ok,false);
  assert.equal(mapParameter(val([1,2]),'arrayPath').ok,false);
  assert.equal(mapParameter(key(['constructor']),'path').ok,false);
  assert.equal(mapParameter(key(['a',0]),'name').ok,false);
});

test('S9 Limit takes only a nonnegative integer Fixed value, including zero',async()=>{
  for(const value of [-1,1.5,'2',false,null]) assert.equal(mapParameter(val(value),'count').ok,false);
  assert.equal(mapParameter(key(['count']),'count').ok,false);
  for(const value of [0,2]) assert.equal(out(await step('limit',{count:map(val(value),'count').value},[{a:1},{a:2},{a:3}])).length,value);
});

test('S9 real HTTP request resolves mapped URL/query/header/body and preserves fixed delimiters',async()=>{
  const data={url:'https://httpbin.org/post',v:42,body:{price:9},raw:'{{ $json.v }}'};
  const url=map(key(['url'],['string']),'url'), dynamic=map(key(['v']),'httpValue'), fixed=map(val(data.raw),'httpValue');
  const body=map(val({raw:data.raw,active:false}),'body');
  const cfg={url:url.value,urlMode:url.mode,method:'POST',query:[{name:'dynamic',value:dynamic.value,valueMode:dynamic.mode},{name:'literal',value:fixed.value,valueMode:fixed.mode}],headers:[{name:'X-Demo',value:fixed.value,valueMode:fixed.mode}],bodyEnabled:true,body:body.value,bodyMode:body.mode};
  let calls=0;
  const result=await step('httpRequest',cfg,[data],{fetchImpl:async (url,init)=>{calls++;assert.equal(url.searchParams.get('dynamic'),'42');assert.equal(url.searchParams.get('literal'),data.raw);assert.equal(init.headers['X-Demo'],data.raw);assert.deepEqual(JSON.parse(init.body),{raw:data.raw,active:false});return Response.json({ok:true});}});
  assert.deepEqual(out(result),[{ok:true}]);assert.equal(calls,1);
  assert.equal(evaluate(fixed.value,data,fixed.mode),data.raw);
  const dynamicBody=map(key(['body'],['object']),'body'); assert.equal(evaluateBody(dynamicBody.value,data,dynamicBody.mode),'{"price":9}');
  assert.equal(mapParameter(val(123),'url').ok,false);
});

test('S9 mapped cross-node expressions execute from actual lineage, not the preview sample',async()=>{
  const expression=map(key(['v'],['number'],{nodeId:'t',outputPort:'main'}));
  const g={id:'s9',nodes:[node('manualTrigger',{initialItems:[{v:9},{v:3}]},'t'),node('set',{fields:[{name:'v',value:99,valueMode:'fixed'}]},'middle'),node('set',{fields:[{name:'original',value:expression.value,valueMode:expression.mode}]},'end')],edges:[{id:'e1',source:'t',target:'middle',sourceHandle:'main'},{id:'e2',source:'middle',target:'end',sourceHandle:'main'}]};
  const r=await runWorkflow(g,{triggerId:'t'});assert.equal(r.status,'success',r.error);assert.deepEqual(out(r.nodeRuns.find(x=>x.nodeId==='end')),[{v:99,original:9},{v:99,original:3}]);
});

test('S9 both board-copy paths remap executable references but preserve fixed template text and IDs',()=>{
  const expr='{{ $node["t"].item("main").json["a}}"] }}';
  const g={nodes:[node('manualTrigger',{initialItems:[{id:'t'}]},'t'),node('set',{fields:[{name:'dynamic',value:expr,valueMode:'expression'},{name:'fixed',value:expr,valueMode:'fixed'},{name:'id',value:'t',valueMode:'fixed'}]},'s')],edges:[{id:'e',source:'t',target:'s',sourceHandle:'main',targetHandle:'input'}],groups:[]};
  for(const copy of [remapImportedGraph,remapBoardGraph]) {
    const next=copy(g);const newId=next.nodes[0].id;assert.notEqual(newId,'t');assert.equal(next.edges[0].source,newId);
    const fields=next.nodes[1].data.config.fields;assert.equal(fields[0].value,expr.replace('"t"',JSON.stringify(newId)));assert.equal(fields[1].value,expr);assert.equal(fields[2].value,'t');assert.equal(next.nodes[0].data.config.initialItems[0].id,'t');
  }
});
}

{
const items = [{json:{values:[0,false,null,'00123',[],{},'{{ $json.price }}'], nested:{'a.b':[[10,20]]}, '0':'object key'}}, {json:{values:[1,true,9,'other'],nested:{'a.b':[[30,40]]}}}];
const tokens = jsonMappingTokens(items);
const index = (path) => tokens.find(t => t.indexLabel && JSON.stringify(t.reference.segments) === JSON.stringify(path));
const fixed = (path) => tokens.find(t => t.reference?.valueSource && JSON.stringify(t.reference.segments) === JSON.stringify(path));
const mapped = (reference, target='value') => { const r=mapParameter(reference,target); assert.equal(r.ok,true,r.error); return r.mapped; };

test('S9.1 JSON index handles are UI-only, typed, and never include the outer Item list',()=>{
  assert.equal(tokens.map(t=>t.text).join(''),JSON.stringify(items.map(i=>i.json),null,2));
  const indices=tokens.filter(t=>t.indexLabel);
  assert.ok(indices.length>0);
  for(const t of indices){assert.equal(t.text,'');assert.equal(t.reference.valueSource,undefined);assert.equal(typeof t.reference.segments.at(-1),'number');assert.equal(typeof t.reference.segments[0],'string');assert.equal(t.indexLabel,`[${t.reference.segments.at(-1)}]`);}
  assert.equal(tokens.find(t=>t.text==='"0"').reference.segments[0],'0');
  assert.deepEqual(index(['nested','a.b',0,1]).reference.segments,['nested','a.b',0,1]);
  assert.equal(index(['values',0]).indexLabel,'[0]');
  assert.equal(jsonMappingTokens([{json:{empty:[]}}]).filter(t=>t.indexLabel).length,0);
});

test('S9.1 Schema, Table and JSON indexed keys produce the same typed path, separately from the value',()=>{
  const schema=buildSchema(items.map(i=>i.json),0,true).find(f=>f.name==='values');
  const child=schema.children.find(f=>f.index===1);
  assert.equal(child.name,'[1]');
  const schemaRef={segments:[schema.name,child.index],types:child.types};
  const tableRef={segments:['values',1],types:['boolean']};
  for(const ref of [schemaRef,tableRef,index(['values',1]).reference]) {
    assert.deepEqual(mapped(ref),{value:'{{ $json.values[1] }}',mode:'expression'});
    assert.deepEqual(operandFromMapping(ref),{kind:'path',segments:['values',1]});
  }
  assert.deepEqual(mapped(fixed(['values',1]).reference),{value:false,mode:'fixed'});
  assert.deepEqual(mapped(index(['nested','a.b',0,1]).reference),{value:'{{ $json.nested["a.b"][0][1] }}',mode:'expression'});
});

test('S9.1 fixed array values preserve their exact JSON type and are not converted to paths by modifiers',()=>{
  items[0].json.values.forEach((value,i)=>{
    const ref=fixed(['values',i]).reference;
    const upstream={nodeId:'if-1',outputPort:'false',directInput:true};
    assert.deepEqual(mapped(mappingReference(ref,upstream)),{value,mode:'fixed'});
    // A stale third argument from a legacy caller cannot change the payload.
    assert.deepEqual(mappingReference(ref,upstream,true),ref);
  });
});

test('S9.1 explicit upstream index retains the selected port and existing target restrictions',()=>{
  const source={nodeId:'if-1',outputPort:'false',directInput:true};
  const ref=mappingReference(index(['values',1]).reference,source);
  assert.deepEqual(mapped(ref),{value:'{{ $node["if-1"].item("false").json.values[1] }}',mode:'expression'});
  assert.deepEqual(mapped(ref,'path'),{value:'values[1]',mode:'fixed'});
  assert.equal(mapParameter({...ref,source:{...source,directInput:false}},'path').ok,false);
  assert.equal(mapParameter(ref,'count').ok,false);
  assert.equal(mapParameter(ref,'name').ok,false);
  assert.deepEqual(mapped(index(['values',4]).reference,'arrayPath'),{value:'values[4]',mode:'fixed'});
  assert.equal(mapParameter(fixed(['values',4]).reference,'arrayPath').ok,false);
});

test('S9.1 repeated native drop tokens distinguish explicit index and fixed value and reject stale scopes',()=>{
  const scope={}; const refs=[index(['values',1]).reference,fixed(['values',1]).reference,index(['values',0]).reference];
  for(const [i,field] of refs.entries()){
    const active={scope,field,token:String(i+1)};
    const event={dataTransfer:{types:[INPUT_FIELD_MIME],dropEffect:'none',getData:()=>active.token},preventDefault(){},stopPropagation(){}};
    assert.deepEqual(readInputFieldDrop(event,active,scope),field);
    assert.equal(readInputFieldDrop(event,active,{}),null);
  }
});

test('S9.1 real Worker Set executes nested index per item while fixed false remains fixed',async()=>{
  const expression=mapped(index(['nested','a.b',0,1]).reference);
  const literal=mapped(fixed(['values',1]).reference);
  const fields=[{name:'dynamic',value:expression.value,valueMode:expression.mode},{name:'fixed',value:literal.value,valueMode:literal.mode}];
  const result=await runNodeStep({id:'s91-set',type:'set',data:{config:{fields,keepOtherFields:false}}},items);
  assert.equal(result.status,'success',result.error);
  assert.deepEqual(result.outputItemsByPort.main.map(i=>i.json),[{dynamic:20,fixed:false},{dynamic:40,fixed:false}]);
});

test('S9.1 mapping controls reserve space for their visible grip without changing read-only table sizing',()=>{
  const data=[{json:{price:123}}];
  const [normal]=measureColumns(['price'],data);
  const [mapping]=measureColumns(['price'],data,true);
  assert.equal(mapping.min,normal.min+13);
  assert.equal(mapping.preferred,normal.preferred+13);
  assert.deepEqual(measureColumns(['price'],data,false),[normal]);
});
}
