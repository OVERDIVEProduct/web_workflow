import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonMappingTokens } from '../src/features/workflow/components/data-viewer/jsonMapping.ts';
import { buildSchema } from '../src/features/workflow/components/data-viewer/dataViewerUtils.ts';
import { claimInputFieldDrag, readInputFieldDrop, INPUT_FIELD_MIME } from '../src/features/workflow/nodes/shared/inputFieldDrag.ts';
import { formatFieldExpression, parseFieldExpression, mapConditionLeft, sampleOperand, emptyOperandHistory, rememberOperand, travelOperandHistory } from '../src/features/workflow/nodes/shared/conditionInput.ts';
import { operandFromMapping } from '../src/features/workflow/nodes/shared/smartOperandInput.ts';
import { runNodeStep } from '../../worker/src/engine.js';

const rows = [{json:{id:1, price:50, nested:{'order.total':[{'總 金額':7}]}, active:false, '0':'numeric key', empty:null, list:[], obj:{}}},
  {json:{id:2,price:150,nested:{'order.total':[{'總 金額':12}]},active:true}},
  {json:{id:3,price:300,nested:{'order.total':[{'總 金額':30}]},active:true}}];
const ref = (segments, types) => ({segments, types});
const path = (...segments) => ({kind:'path',segments});
function fakeEvent(token, types=[INPUT_FIELD_MIME]) {
  return {prevented:0,stopped:0,dataTransfer:{types,dropEffect:'none',getData(type){return type===INPUT_FIELD_MIME?token:''}},
    preventDefault(){this.prevented++},stopPropagation(){this.stopped++}};
}

test('JSON mapping preserves exact pretty JSON and punctuation, including escaped keys and empty containers', () => {
  const unusual = [{json:JSON.parse('{"__proto__":5,"a\\"b":"line\\ntext","empty":{},"arr":[],"zero":0,"null":null,"bool":false}')}];
  for (const items of [[],rows,unusual]) {
    const tokens=jsonMappingTokens(items);
    assert.equal(tokens.map(t=>t.text).join(''),JSON.stringify(items.map(i=>i.json),null,2));
    assert.equal(tokens[0].reference,undefined);
    assert.equal(tokens.at(-1).reference,undefined);
    for(const token of tokens.filter(t=>t.reference)) assert.deepEqual(parseFieldExpression(formatFieldExpression(token.reference.segments)),token.reference.segments);
  }
});

test('JSON key and value carry the same field path but distinguish literal payloads, with typed nested and array segments', () => {
  const tokens=jsonMappingTokens(rows);
  const wanted=['nested','order.total',0,'總 金額'];
  const key=tokens.find(t=>t.kind==='key'&&t.text==='"總 金額"');
  const value=tokens.find(t=>t.kind==='number'&&t.text==='7');
  assert.deepEqual(key.reference,ref(wanted,['number']));
  assert.deepEqual(value.reference,{...key.reference,valueSource:{value:7}});
  assert.deepEqual(tokens.find(t=>t.text==='"0"').reference,ref(['0'],['string']));
  assert.deepEqual(tokens.find(t=>t.kind==='literal'&&t.text==='false').reference,{...ref(['active'],['boolean']),valueSource:{value:false}});
  assert.deepEqual(tokens.find(t=>t.text==='null').reference,{...ref(['empty'],['null']),valueSource:{value:null}});
  assert.deepEqual(tokens.find(t=>t.text==='['&&t.reference?.segments[0]==='list').reference,{...ref(['list'],['array']),valueSource:{value:[]}});
  assert.deepEqual(tokens.find(t=>t.text==='{'&&t.reference?.segments[0]==='obj').reference,{...ref(['obj'],['object']),valueSource:{value:{}}});
  // A row index in the outer preview array never becomes part of $json.
  const prices=tokens.filter(t=>t.kind==='key'&&t.text==='"price"');
  assert.equal(prices.length,3); for(const p of prices) assert.deepEqual(p.reference.segments,['price']);
});

test('Schema, Table and JSON keys use the same current-item path, and JSON values carry the exact row sample', () => {
  const schema=buildSchema(rows.map(i=>i.json),0,true).find(t=>t.name==='price');
  const schemaRef=ref([schema.name],schema.types);
  const tableRef=ref(['price'],['number']);
  const tokens=jsonMappingTokens(rows);
  const jsonRef=tokens.find(t=>t.text==='"price"'&&t.kind==='key').reference;
  const sampleRef=tokens.find(t=>t.text==='300'&&t.kind==='number').reference;
  assert.deepEqual(sampleRef,{...tableRef,valueSource:{value:300}});
  for (const source of [schemaRef,tableRef,jsonRef]) {
    assert.deepEqual(source,tableRef);
    assert.equal(formatFieldExpression(source.segments),'{{ $json.price }}');
    assert.deepEqual(sampleOperand(path(...source.segments),rows),{available:true,value:50});
  }
});

test('capture claims a recognized drag on any input state and ignores unrelated native text drags', () => {
  const scope={}; const field=ref(['price'],['number']);
  const active={scope,field,token:'1'};
  const valid=fakeEvent('1');
  assert.equal(claimInputFieldDrag(valid,active,scope),true);
  assert.equal(valid.prevented,1);assert.equal(valid.stopped,1);assert.equal(valid.dataTransfer.dropEffect,'copy');
  assert.deepEqual(readInputFieldDrop(valid,active,scope),field);
  const text=fakeEvent('1',['text/plain']);
  assert.equal(readInputFieldDrop(text,active,scope),null); assert.equal(text.prevented,0);assert.equal(text.stopped,0);
  assert.equal(readInputFieldDrop(fakeEvent('1'),active,{}),null);
  assert.equal(readInputFieldDrop(fakeEvent('wrong'),active,scope),null);
  assert.equal(readInputFieldDrop(fakeEvent('1'),null,scope),null);
});

test('repeated mappings replace blank, fixed, path and hand-edited expression while preserving operator and undo history', () => {
  const scope={}; let seq=0;
  const first=ref(['price'],['number']),second=ref(['nested','order.total',0,'總 金額'],['number']);
  let rule={type:'number',operator:'gt',left:path(),right:{kind:'literal',value:100}};
  let history=emptyOperandHistory();
  for(const source of [first,second,first]) {
    const token=String(++seq); const active={scope,field:source,token};
    const incoming=readInputFieldDrop(fakeEvent(token),active,scope);
    history=rememberOperand(history,{operand:rule.left,text:formatFieldExpression(rule.left.segments)});
    rule=mapConditionLeft(rule,incoming);
    assert.deepEqual(rule.left,path(...source.segments)); assert.equal(rule.operator,'gt');
  }
  assert.deepEqual(travelOperandHistory(history,{operand:rule.left,text:'{{ $json.price }}'},false).edit.operand,path(...second.segments));
  for(const left of [{kind:'literal',value:5},{kind:'expression',value:'{{ $json.price }}'},path('id'),{kind:'invalid',source:'path',text:''}]) {
    assert.deepEqual(mapConditionLeft({...rule,left},second).left,path(...second.segments));
  }
});

test('upstream Key mapping creates a node and port expression; Value mapping stays Fixed', () => {
  const source = { nodeId: 'upstream-id', outputPort: 'true', label: 'IF 1' };
  const key = { segments: ['nested', 'order.total', 0, '總 金額'], types: ['number'], source };
  const value = { ...key, valueSource: { value: 12 } };
  const expression = formatFieldExpression(key.segments, source);
  assert.equal(expression, '{{ $node["upstream-id"].item("true").json.nested["order.total"][0]["總 金額"] }}');
  assert.deepEqual(mapConditionLeft({ type: 'number', operator: 'gt', left: path(), right: { kind: 'literal', value: 0 } }, key).left,
    { kind: 'expression', value: expression });
  assert.deepEqual(operandFromMapping(value), { kind: 'literal', value: 12 });
});

test('mapped nested paths execute through Filter and IF with independent left/right references', async () => {
  const tokens=jsonMappingTokens(rows);
  const price=tokens.find(t=>t.text==='"price"').reference;
  const amount=tokens.find(t=>t.text==='"總 金額"').reference;
  const config={conditionVersion:2,combine:'and',typeValidation:'strict',ignoreCase:false,conditions:[{type:'number',operator:'gt',left:path(...price.segments),right:path(...amount.segments)}]};
  // All original rows have price greater than nested amount. Swap both mapped operands.
  const reverse={...config,conditions:[{...config.conditions[0],left:path(...amount.segments),right:path(...price.segments)}]};
  for(const type of ['filter','if']) {
    const run=await runNodeStep({id:'n',type,data:{config}},rows);
    const swapped=await runNodeStep({id:'n',type,data:{config:reverse}},rows);
    assert.equal(run.status,'success'); assert.equal(swapped.status,'success');
    assert.equal(run.outputItemsByPort[type==='filter'?'main':'true'].length,3);
    assert.equal(swapped.outputItemsByPort[type==='filter'?'main':'true'].length,0);
    assert.equal(swapped.outputItemsByPort[type==='filter'?'discarded':'false'].length,3);
  }
});
