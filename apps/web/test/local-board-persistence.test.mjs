import test from 'node:test';
import assert from 'node:assert/strict';
import { installMemoryIndexedDB } from './support/memory-indexeddb.mjs';
import { cleanLocalDocument, readLocalDocument, writeLocalDocument } from '../src/features/workflow/localBoardStore.ts';
import { ensureAnonymousSession, getBoardSession } from '../src/features/workflow/api/anonymousSession.ts';
installMemoryIndexedDB();
const legacy=new Map();
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>legacy.get(k)??null,setItem:(k,v)=>legacy.set(k,v)}});
const doc=(id,label)=>({id,nodes:[{id:'n',data:{label},position:{x:0,y:0},selected:true,dragging:true}],edges:[],groups:[]});
test('S4.1 local graph is committed, transient selection not stored, server IDs rejected',async()=>{
  await writeLocalDocument(doc('local-a','first'));assert.deepEqual(await readLocalDocument('local-a'),cleanLocalDocument(doc('local-a','first')));
  assert.throws(()=>writeLocalDocument(doc('board-server','bad')),/正式白板/);
  await assert.rejects(readLocalDocument('board-server'),/正式白板/);
});
test('S4.1 legacy migration is one-time and does not delete original backup',async()=>{
  const key='overdrive:workflow:local-legacy';legacy.set(key,JSON.stringify(doc('local-legacy','legacy')));
  assert.equal((await readLocalDocument('local-legacy')).nodes[0].data.label,'legacy');
  await writeLocalDocument(doc('local-legacy','new'));
  assert.equal((await readLocalDocument('local-legacy')).nodes[0].data.label,'new');assert.equal(JSON.parse(legacy.get(key)).nodes[0].data.label,'legacy');
  legacy.set('overdrive:workflow:local-corrupt','{bad');await assert.rejects(readLocalDocument('local-corrupt'));assert.equal(legacy.get('overdrive:workflow:local-corrupt'),'{bad');
});
test('S4.1 legacy snapshot-only recovery is used once; subsequent opens use IndexedDB',async()=>{
  assert.equal((await readLocalDocument('local-snapshot',()=>doc('local-snapshot','snapshot'))).nodes[0].data.label,'snapshot');
  assert.equal((await readLocalDocument('local-snapshot',()=>{throw Error('must not run')})).nodes[0].data.label,'snapshot');
});
test('S4.1 queued local saves preserve order; demo and different board remain separate',async()=>{
  await Promise.all([writeLocalDocument(doc('demo','a')),writeLocalDocument(doc('demo','b')),writeLocalDocument(doc('local-b','c'))]);
  assert.equal((await readLocalDocument('demo')).nodes[0].data.label,'b');assert.equal((await readLocalDocument('local-b')).nodes[0].data.label,'c');
});
test('S4.1 normal anonymous and member/guest identity never bootstrap dev session',async()=>{
  for(const kind of ['local','member','guest']){
    const calls=[];globalThis.fetch=async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify({kind,canCreateServer:kind==='member',devAvailable:false,personal:true}));};
    assert.equal((await getBoardSession()).kind,kind);await ensureAnonymousSession();assert.equal(calls.length,2);assert.ok(calls.every(c=>c.url.endsWith('/board-session')&&!c.options.method));
  }
});
