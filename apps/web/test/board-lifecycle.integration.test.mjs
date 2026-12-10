import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { installMemoryIndexedDB } from './support/memory-indexeddb.mjs';
import { readLocalDocument, writeLocalDocument, addLocalDocument, removeLocalDocument } from '../src/features/workflow/localBoardStore.ts';
import { createLocalBoard, deleteBoard, getBoards } from '../src/features/workflow/boards.ts';
import { exportBoardJson, parseBoardJson, remapImportedGraph, serializeBoardDownload, MAX_BOARD_JSON_BYTES } from '../src/features/workflow/api/boardTransfer.ts';
import { exportBoardTransfer, parseBoardTransfer, remapBoardGraph } from '../../api/src/boardModules/boardTransfer.js';
import { boardModuleRegistry } from '../../api/src/boardModules/moduleRegistry.js';
import { projectYjsGraph } from '../../../packages/shared/src/yjsDurability.js';
const records=installMemoryIndexedDB();
const storage=new Map();
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}});
Object.defineProperty(globalThis,'window',{configurable:true,value:new EventTarget()});
const node=(id,type='stickyNote',data={label:id})=>({id,type,position:{x:10,y:20},data});
const fixture=()=>({nodes:[node('note','stickyNote',{label:'source',config:{text:'edge'},templateAddedToGroup:'group',templateLayout:{id:'group',kind:'mind-map'}}),node('source','manualTrigger',{label:'source',config:{items:[{json:{id:'source'}}]}}),node('set','set',{label:'group',config:{fields:[{name:'source',value:'source',valueMode:'fixed'},{name:'ref',value:'{{ $node["source"].item.json.id }}',valueMode:'expression'}]}})],edges:[{id:'edge',source:'note',target:'source',data:{label:'group',templateAddedToGroup:'group'}},{id:'source',source:'source',target:'set'}],groups:[{id:'group',name:'source',nodeIds:['note','source','set'],edgeIds:['edge','source']}]});
const draft=(id,label)=>({id,nodes:[node('n','stickyNote',{label})],edges:[],groups:[]});
const board=id=>({id,name:'本機',owner:'self',storage:'local',createdAt:1});
const parsers=[async doc=>parseBoardJson(JSON.stringify(doc)),doc=>parseBoardTransfer(doc,boardModuleRegistry)];
const exporters=[g=>exportBoardJson({boardName:'驗收',graph:g}),g=>exportBoardTransfer({board:{name:'驗收'},graph:g})];

test('S11 local save then immediate reopen waits for queued transaction; separate demo and local remain independent',async()=>{
  const a=writeLocalDocument(draft('demo','first')),b=writeLocalDocument(draft('demo','edited'));
  assert.equal((await readLocalDocument('demo')).nodes[0].data.label,'edited');await Promise.all([a,b]);
  await writeLocalDocument(draft('local-other','other'));assert.equal((await readLocalDocument('demo')).nodes[0].data.label,'edited');
  await writeLocalDocument(draft('demo','preset'));assert.equal((await readLocalDocument('demo')).nodes[0].data.label,'preset');
});
test('S11 local creation rejects duplicate ID without destroying original; deletion remains soft',async()=>{
  const id='local-s11';await createLocalBoard(board(id),draft(id,'original'));
  await assert.rejects(createLocalBoard(board(id),draft(id,'overwrite')),/已存在/);
  assert.equal((await readLocalDocument(id)).nodes[0].data.label,'original');
  await deleteBoard(board(id));assert.ok(!getBoards().some(b=>b.id===id));
  assert.equal((await readLocalDocument(id)).nodes[0].data.label,'original');
  await assert.rejects(createLocalBoard(board(id),draft(id,'overwrite')),/已存在/);
});
test('S11 IndexedDB add conflict is atomic; queued remove cannot be overtaken by earlier writes',async()=>{
  const id='local-s11-conflict';await addLocalDocument(draft(id,'old'));
  await assert.rejects(addLocalDocument(draft(id,'bad')),/ConstraintError/);
  assert.equal((await readLocalDocument(id)).nodes[0].data.label,'old');
  const a=writeLocalDocument(draft(id,'pending')),b=removeLocalDocument(id);
  await Promise.all([a,b]);assert.equal(await readLocalDocument(id),undefined);
});
test('S11 corrupted local record is not replaced by legacy or default',async()=>{
  const id='local-s11-bad';records.set(id,{id,nodes:'bad',edges:[]});storage.set(`overdrive:workflow:${id}`,JSON.stringify(draft(id,'backup')));
  await assert.rejects(readLocalDocument(id),/格式無效/);assert.equal(records.get(id).nodes,'bad');
});
test('S11 local and server export are mutually importable, preserving references and text with equal IDs',async()=>{
  const g=fixture();for(const exporter of exporters)for(const parse of parsers){const parsed=await parse(exporter(g));assert.deepEqual(parsed.graph,g);}
  for(const remap of [remapImportedGraph,remapBoardGraph]){
    const result=remap(g),[note,source,set]=result.nodes,[cross,flow]=result.edges,[group]=result.groups;
    assert.notEqual(source.id,'source');assert.notEqual(flow.id,source.id);assert.equal(flow.source,source.id);assert.equal(flow.target,set.id);
    assert.equal(cross.source,note.id);assert.equal(cross.target,source.id);assert.equal(group.name,'source');assert.deepEqual(group.nodeIds,[note.id,source.id,set.id]);assert.deepEqual(group.edgeIds,[cross.id,flow.id]);
    assert.equal(note.data.label,'source');assert.equal(note.data.config.text,'edge');assert.equal(note.data.templateAddedToGroup,group.id);assert.equal(note.data.templateLayout.id,group.id);
    assert.equal(cross.data.label,'group');assert.equal(cross.data.templateAddedToGroup,group.id);assert.equal(source.data.config.items[0].json.id,'source');assert.equal(set.data.config.fields[0].name,'source');assert.equal(set.data.config.fields[0].value,'source');assert.equal(set.data.config.fields[1].value,`{{ $node[${JSON.stringify(source.id)}].item.json.id }}`);
  }assert.deepEqual(g,fixture());
});
test('S11 reject duplicate groups/references, wrong module and unknown settings on both parsers',async()=>{
  const valid=exporters[0](fixture());const cases=[doc=>doc.modules.canvas.data.groups.push(structuredClone(doc.modules.canvas.data.groups[0])),doc=>doc.references.push(structuredClone(doc.references[0])),doc=>doc.modules.workflow.data.nodes.push(doc.modules.canvas.data.objects.pop()),doc=>{doc.board.settings={extra:1}}];
  for(const change of cases){const bad=structuredClone(valid);change(bad);for(const parse of parsers)await assert.rejects(parse(bad));}
});
test('S11 credential-like query rows removed on export and rejected on import',async()=>{
  const g=fixture();g.nodes.push(node('http','httpRequest',{label:'HTTP',config:{url:'https://example.test/',query:[{name:'api_key',value:'placeholder-secret'},{name:'q',value:'ok'}]}}));
  for(const exportDoc of exporters){const doc=exportDoc(g);assert.ok(!JSON.stringify(doc).includes('placeholder-secret'));for(const parse of parsers){const parsed=await parse(doc);assert.deepEqual(parsed.graph.nodes.find(n=>n.id==='http').data.config.query,[{name:'q',value:'ok'}]);}}
  const bad=exporters[0](g);bad.modules.workflow.data.nodes.find(n=>n.id==='http').data.config.query.push({name:'api_key',value:'placeholder-secret'});for(const parse of parsers)await assert.rejects(parse(bad),/敏感|憑證/);
});
test('S11 downloaded JSON fits byte limit even when pretty formatting exceeds it',async()=>{
  const g={nodes:[node('large','stickyNote',{label:'large',config:{values:Array(120000).fill('x'.repeat(56))}})],edges:[],groups:[]};
  const doc=exporters[0](g);assert.ok(Buffer.byteLength(JSON.stringify(doc,null,2))>MAX_BOARD_JSON_BYTES);
  const text=serializeBoardDownload(doc);assert.ok(Buffer.byteLength(text)<=MAX_BOARD_JSON_BYTES);assert.equal(parseBoardJson(text).graph.nodes[0].data.config.values.length,120000);
  const bad=structuredClone(doc);bad.modules.canvas.data.objects[0].data.label='字'.repeat(MAX_BOARD_JSON_BYTES/3|0);await assert.rejects(parseBoardTransfer(bad,boardModuleRegistry),/8 MB/);
});
test('S11 Yjs undo/redo projection restores deleted note, connection and group coherently',()=>{
  const doc=new Y.Doc(),nodes=doc.getMap('nodes'),edges=doc.getMap('edges'),groups=doc.getMap('templateGroups'),origin={};
  const manager=new Y.UndoManager([nodes,edges,groups],{trackedOrigins:new Set([origin])});
  try {doc.transact(()=>{for(const n of fixture().nodes){const record=new Y.Map();record.set('base',JSON.stringify({type:n.type,data:n.data}));record.set('label',n.data.label);record.set('x',n.position.x);record.set('y',n.position.y);nodes.set(n.id,record);}for(const e of fixture().edges)edges.set(e.id,JSON.stringify(e));for(const g of fixture().groups)groups.set(g.id,JSON.stringify(g));},'bootstrap');
    doc.transact(()=>{nodes.delete('note');edges.delete('edge');},origin);manager.stopCapturing();assert.equal(projectYjsGraph(doc).nodes.length,2);assert.deepEqual(projectYjsGraph(doc).groups[0].edgeIds,['source']);
    manager.undo();assert.equal(projectYjsGraph(doc).nodes.length,3);assert.equal(projectYjsGraph(doc).edges.length,2);assert.equal(projectYjsGraph(doc).groups[0].nodeIds.length,3);
    manager.redo();assert.equal(projectYjsGraph(doc).edges.length,1);assert.equal(projectYjsGraph(doc).groups[0].nodeIds.length,2);
  }finally{manager.destroy();doc.destroy();}
});
