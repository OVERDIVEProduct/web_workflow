import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeItems } from '../../../packages/shared/src/workflowData.js';
import { buildSchema, displayItems, displayValue, getFields, pageInfo, readField, searchItems } from '../src/features/workflow/components/data-viewer/dataViewerUtils.ts';

test('YouBike outer array produces one row per station, unchanged types', () => {
  const payload = Array.from({length:1826}, (_, i) => ({sno: String(i).padStart(6, '0'), ar: i === 1825 ? '中山北路' : '其他', available_rent_bikes: i}));
  const items = normalizeItems(payload);
  assert.equal(items.length, 1826);
  assert.deepEqual(displayItems(items), payload);
  assert.equal(pageInfo(items.length,25,0).pages,74);
  assert.equal(searchItems(items,'中山北路').length,1);
  assert.equal(items.length,1826);
});
test('DummyJSON keeps products nested in one item, with paging metadata', () => {
  const payload = {products:[{id:1,tags:['phone'],dimensions:{width:5}},{id:2}],total:2,skip:0,limit:2};
  const items = normalizeItems(payload);
  assert.equal(items.length,1);
  assert.deepEqual(getFields(items), ['products','total','skip','limit']);
  assert.deepEqual(displayItems(items), [payload]);
  assert.equal(searchItems(items,'PHONE').length,1);
  const products = buildSchema(displayItems(items))[0];
  assert.deepEqual(products.types,['array']);
  assert.equal(products.children[0].name,'[]');
  assert.ok(products.children[0].children.some(f=>f.name==='dimensions' && f.children[0].name==='width'));
});
test('all rows contribute columns, including late and prototype-like keys', () => {
  const items=normalizeItems([...Array.from({length:201},()=>({a:1})),JSON.parse('{"late":0,"__proto__":false}')]);
  assert.deepEqual(getFields(items),['a','late','__proto__']);
  assert.equal(readField(items[0],'__proto__'),undefined);
  assert.equal(readField(items.at(-1),'__proto__'),false);
});
test('empty values remain distinct', () => {
  assert.deepEqual([undefined,null,'',[],{},0,false].map(displayValue),['undefined','null','empty string','empty array','empty object','0','false']);
  assert.deepEqual(normalizeItems([]),[]);
  assert.deepEqual(displayItems(normalizeItems({})),[{}]);
});
test('pagination clamps when a different run has fewer rows', () => {
  assert.deepEqual(pageInfo(1,25,73),{pages:1,current:0,start:0,end:1});
  assert.deepEqual(pageInfo(0,25,9),{pages:1,current:0,start:0,end:0});
});

import { measureColumns, fitColumns } from '../src/features/workflow/components/data-viewer/columnSizing.ts';
test('todos fit all four columns in 560px without changing values',()=>{
 const items=normalizeItems([{userId:1,id:1,title:'quis ut nam facilis et officia qui',completed:false}]);
 const columns=measureColumns(getFields(items),items);const widths=fitColumns(columns,560);
 assert.equal(widths.length,4);assert.ok(widths.reduce((a,b)=>a+b,0)<=560);assert.ok(widths[0]<100&&widths[1]<100);assert.ok(widths[2]>widths[0]);assert.equal(items[0].json.completed,false);
});
test('narrow panels preserve minimum width and allow scrolling',()=>{
 const items=normalizeItems([{userId:1,id:1,title:'a long example title',completed:false}]);const columns=measureColumns(getFields(items),items);const widths=fitColumns(columns,150);
 assert.ok(widths.reduce((a,b)=>a+b,0)>150);assert.ok(widths.every((v,i)=>v>=columns[i].min));
});
test('manual column widths survive resizing and prototype-like field names',()=>{
 const items=normalizeItems([JSON.parse('{"__proto__":1,"title":"a long example title"}')]);const columns=measureColumns(getFields(items),items);assert.equal(fitColumns(columns,500,{'title':180})[1],180);assert.ok(Number.isFinite(fitColumns(columns,500,{})[0]));
});
test('nested data remains one item and receives a wider column than numbers',()=>{
 const items=normalizeItems({products:[{id:1,tags:['phone']}],total:1,skip:0,limit:1});const columns=measureColumns(getFields(items),items);const widths=fitColumns(columns,560);assert.ok(widths[0]>widths[1]);assert.equal(items.length,1);assert.ok(Array.isArray(items[0].json.products));
});
