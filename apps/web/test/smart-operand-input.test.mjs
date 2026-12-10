import test from 'node:test';
import assert from 'node:assert/strict';
import { operandFromMapping, parsePastedOperand, literalMatches, mappingHint } from '../src/features/workflow/nodes/shared/smartOperandInput.ts';
import { formatFieldExpression, rememberOperand, emptyOperandHistory, travelOperandHistory } from '../src/features/workflow/nodes/shared/conditionInput.ts';
import { jsonMappingTokens } from '../src/features/workflow/components/data-viewer/jsonMapping.ts';
import { buildSchema } from '../src/features/workflow/components/data-viewer/dataViewerUtils.ts';
import { readInputFieldDrop, INPUT_FIELD_MIME } from '../src/features/workflow/nodes/shared/inputFieldDrag.ts';
import { validateConditionConfig } from '../../../packages/shared/src/conditionConfig.js';
import { runNodeStep } from '../../worker/src/engine.js';
const path = (...segments) => ({kind:'path',segments});
const fixed = value => ({kind:'literal',value});
const key = (segments,types) => ({segments,types});
const value = (segments,types,v) => ({segments,types,valueSource:{value:v}});
const items = [{json:{stock:3.14,quantity:4,text:'00123',active:false,empty:null,list:[1,2],obj:{template:'{{ $json.stock }}'}}},
  {json:{stock:12,quantity:8,text:'00888',active:true,empty:null,list:[3],obj:{template:'ordinary'}}}];
const config = (left,right, type='number', operator='gte') => ({conditionVersion:2,combine:'and',typeValidation:'strict',ignoreCase:false,conditions:[{type,operator,left,right}]});

test('S5.9 key mapping always creates a safe path independently of previous Fixed or Expression mode', () => {
  for(const segments of [['stock'],['order.total',0,'總 金額'],['__proto__'],['0']]) {
    const operand=operandFromMapping(key(segments,['number']));
    assert.deepEqual(operand,path(...segments));
    assert.match(mappingHint(key(segments,['number'])),/^Expression：/);
    assert.deepEqual(parsePastedOperand(formatFieldExpression(segments),'number',fixed(100)),operand);
  }
});

test('S5.9 value mapping preserves exact JSON types, including false, zero, empty, null and expression-like text', () => {
  for(const v of [3.14,0,false,true,null,'','00123','{{ $json.stock }}',[1,false,null],{id:7,template:'{{ $json.stock }}'}]) {
    const ref=value(['stock'],['number'],v);
    const operand=operandFromMapping(ref);
    assert.deepEqual(operand,fixed(v));
    assert.match(mappingHint(ref),/^Fixed（/);
    if(v!==null&&typeof v==='object') assert.notEqual(operand.value,v);
  }
  const original={arr:[1]}; const result=operandFromMapping(value(['obj'],['object'],original)); original.arr.push(2);
  assert.deepEqual(result,fixed({arr:[1]}));
});

test('S5.9 Schema sample, Table row and JSON row retain the same value semantics and nested paths', () => {
  const schema=buildSchema(items.map(i=>i.json),0,true).find(f=>f.name==='stock');
  assert.deepEqual(operandFromMapping(value([schema.name],schema.types,schema.example)),fixed(3.14));
  const tokens=jsonMappingTokens(items);
  const stockKeys=tokens.filter(t=>t.kind==='key'&&t.text==='"stock"');
  assert.equal(stockKeys.length,2);
  for(const t of stockKeys) assert.deepEqual(operandFromMapping(t.reference),path('stock'));
  for(const [n,expected] of [['3.14',3.14],['12',12]]) {
    const ref=tokens.find(t=>t.kind==='number'&&t.text===n).reference;
    assert.deepEqual(operandFromMapping(ref),fixed(expected));
    assert.deepEqual(operandFromMapping(value(['stock'],['number'],expected)),fixed(expected));
  }
  const nested=tokens.find(t=>t.text==='"{{ $json.stock }}"');
  assert.deepEqual(nested.reference.segments,['obj','template']);
  assert.deepEqual(operandFromMapping(nested.reference),fixed('{{ $json.stock }}'));
  const list=tokens.find(t=>t.text==='['&&t.reference?.segments[0]==='list');
  assert.deepEqual(operandFromMapping(list.reference),fixed([1,2]));
  const index=tokens.find(t=>t.indexLabel==='[0]'&&t.reference?.segments.join('.')==='list.0');
  const indexValue=tokens.find(t=>t.reference?.valueSource&&t.reference.segments.join('.')==='list.0');
  assert.deepEqual(operandFromMapping(index.reference),path('list',0));
  assert.deepEqual(operandFromMapping(indexValue.reference),fixed(1));
  assert.deepEqual(operandFromMapping(tokens.find(t=>t.text==='false').reference),fixed(false));
  assert.deepEqual(operandFromMapping(tokens.find(t=>t.text==='null').reference),fixed(null));
});

test('S5.9 clipboard replacement switches modes and respects target type without converting identifiers', () => {
  const current=path('stock');
  assert.deepEqual(parsePastedOperand('3.14','number',current),fixed(3.14));
  assert.deepEqual(parsePastedOperand('{{ $json.stock }}','number',fixed(3.14)),current);
  assert.deepEqual(parsePastedOperand('3.14','string',current),fixed('3.14'));
  assert.deepEqual(parsePastedOperand('00123','string',current),fixed('00123'));
  assert.deepEqual(parsePastedOperand('00123','any',current),fixed('00123'));
  assert.deepEqual(parsePastedOperand('false','boolean',current),fixed(false));
  assert.deepEqual(parsePastedOperand('true','scalar',current),fixed(true));
  assert.deepEqual(parsePastedOperand('null','any',current),fixed(null));
  assert.deepEqual(parsePastedOperand('[1,2]','array',current),fixed([1,2]));
  assert.deepEqual(parsePastedOperand('{"x":"{{ $json.stock }}"}','object',current),fixed({x:'{{ $json.stock }}'}));
  assert.deepEqual(parsePastedOperand('{"x":"{{ $json.stock }}"}','string',current),fixed('{"x":"{{ $json.stock }}"}'));
  assert.deepEqual(parsePastedOperand('"{{ $json.stock }}"','any',current),fixed('{{ $json.stock }}'));
  assert.deepEqual(parsePastedOperand('  ','string',fixed('A')),fixed('  '));
  assert.equal(parsePastedOperand('','number',current).source,'path');
});

test('S5.9 invalid and unsupported clipboard expressions are drafts, never arbitrary JavaScript', () => {
  for(const raw of ['{{ $json.stock','{{ $json.stock + 1 }}','{{ $("other").item.json.price }}','{{ $json[9007199254740992] }}','{{ process.exit() }}']) {
    const next=parsePastedOperand(raw,'number',fixed(1));
    assert.deepEqual(next,{kind:'invalid',source:'path',text:raw});
    assert.match(validateConditionConfig(config(path('stock'),next)),/invalid right operand/);
  }
  for(const raw of ['abc','Infinity','1e999']) {
    const next=parsePastedOperand(raw,'number',path('stock'));
    assert.equal(next.kind,'invalid'); assert.equal(next.source,'literal');
  }
  assert.deepEqual(parsePastedOperand('商品 {{ $json.text }}','string',fixed('x')),{kind:'expression',value:'商品 {{ $json.text }}'});
});

test('S5.9 invalid drag payloads are rejected and incompatible real values are retained with type warnings', () => {
  const cyclic={}; cyclic.self=cyclic;
  for(const invalid of [undefined,NaN,Infinity,()=>{},new Date(),{x:undefined},[undefined],cyclic])
    assert.equal(operandFromMapping(value(['x'],[],invalid)).kind,'invalid');
  assert.deepEqual(operandFromMapping(value(['stock'],['string'],'00123')),fixed('00123'));
  assert.equal(literalMatches('00123','number'),false);
  assert.equal(literalMatches(false,'boolean'),true);
  assert.equal(literalMatches([1],'scalar'),false);
  assert.equal(literalMatches(null,'any'),true);
  assert.equal(literalMatches({x:1},'object'),true);
  assert.equal(literalMatches('2026-12-03T06:00:00+08:00','dateTime'),true);
});

test('S5.9 scoped drag rejects forged, stale or unrelated tokens for both key and value sources', () => {
  const scope={};
  for(const field of [key(['stock'],['number']),value(['stock'],['number'],3.14)]) {
    const active={scope,field,token:'1'};
    const event=(token,types=[INPUT_FIELD_MIME])=>({dataTransfer:{types,getData:()=>token,dropEffect:'none'},preventDefault(){},stopPropagation(){}});
    assert.deepEqual(readInputFieldDrop(event('1'),active,scope),field);
    assert.equal(readInputFieldDrop(event('other'),active,scope),null);
    assert.equal(readInputFieldDrop(event('1'),active,{}),null);
    assert.equal(readInputFieldDrop(event('1',['text/plain']),active,scope),null);
  }
});

test('S5.9 undo/redo stores both mode and typed content across repeated drops and paste replacements', () => {
  const initial={operand:path('stock'),text:'{{ $json.stock }}'};
  const decimal={operand:parsePastedOperand('3.14','number',initial.operand),text:'3.14'};
  const dynamic={operand:operandFromMapping(key(['quantity'],['number'])),text:'{{ $json.quantity }}'};
  const sample={operand:operandFromMapping(value(['quantity'],['number'],4)),text:'4'};
  let history=emptyOperandHistory();
  for(const previous of [initial,decimal,dynamic]) history=rememberOperand(history,previous);
  let move=travelOperandHistory(history,sample,false); assert.deepEqual(move.edit,dynamic);
  move=travelOperandHistory(move.history,dynamic,false); assert.deepEqual(move.edit,decimal);
  move=travelOperandHistory(move.history,decimal,false); assert.deepEqual(move.edit,initial);
  move=travelOperandHistory(move.history,initial,true); assert.deepEqual(move.edit,decimal);
  move=travelOperandHistory(move.history,decimal,true); assert.deepEqual(move.edit,dynamic);
  move=travelOperandHistory(move.history,dynamic,true); assert.deepEqual(move.edit,sample);
});

test('S5.9 real Filter and IF distinguish fixed sample from a dynamic path and apply clipboard decimals', async () => {
  const left=operandFromMapping(key(['stock'],['number']));
  const dynamic=operandFromMapping(key(['quantity'],['number']));
  const constant=operandFromMapping(value(['quantity'],['number'],4));
  const decimal=parsePastedOperand('3.14','number',dynamic);
  for(const type of ['filter','if']) {
    const yes=type==='filter'?'main':'true', no=type==='filter'?'discarded':'false';
    for(const [right,operator,expected] of [[dynamic,'gte',items.slice(1)],[constant,'gte',items.slice(1)],[decimal,'gte',items],[parsePastedOperand('{{ $json.stock }}','number',decimal),'eq',items]]) {
      const run=await runNodeStep({id:'n',type,data:{config:config(left,right,'number',operator)}},items);
      assert.equal(run.status,'success',run.error);
      assert.deepEqual(run.outputItemsByPort[yes],expected);
      assert.equal(run.outputItemsByPort[no].length,items.length-expected.length);
    }
    // Compare the two modes where results actually differ: stock >= second item's quantity (8)
    // vs stock >= its own stock, where both items pass.
    const literalStock=operandFromMapping(value(['stock'],['number'],12));
    const result=await runNodeStep({id:'n',type,data:{config:config(left,literalStock,'number','eq')}},items);
    assert.equal(result.status,'success',result.error); assert.deepEqual(result.outputItemsByPort[yes],items.slice(1));
    const plain=await runNodeStep({id:'n',type,data:{config:config(path('obj','template'),operandFromMapping(value(['obj','template'],['string'],'{{ $json.stock }}')),'string','eq')}},items);
    assert.equal(plain.status,'success',plain.error); assert.deepEqual(plain.outputItemsByPort[yes],items.slice(0,1));
  }
});
