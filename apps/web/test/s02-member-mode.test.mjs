import test from 'node:test';
import assert from 'node:assert/strict';
import { boardPrincipal, getBoardSession, currentBoardSession, invalidateBoardSession, clearBoardTransientStorage, fetchBoard } from '../src/features/workflow/api/anonymousSession.ts';
import { getFormalBoards, getBoards, saveBoard, resetServerBoards } from '../src/features/workflow/boards.ts';
const store=()=>{const m=new Map();return {get length(){return m.size},key(i){return [...m.keys()][i]??null},getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),clear:()=>m.clear()}};
globalThis.window=new EventTarget();globalThis.localStorage=store();globalThis.sessionStorage=store();
const session=(id)=>({kind:'member',principalId:id,canCreateServer:true,personal:true,devAvailable:false});
const response=value=>new Response(JSON.stringify(value));
test('S02 only verified member or explicit dev principal can open workspace; legacy guest cannot',()=>{
  assert.equal(boardPrincipal(session('a')),'member:a');
  for(const v of [null,{}, {kind:'local',principalId:'local'}, {kind:'guest',principalId:'old'}, {kind:'member'}, {kind:'dev',principalId:'d',devAvailable:false}])assert.equal(boardPrincipal(v),null);
  assert.equal(boardPrincipal({kind:'dev',principalId:'d',devAvailable:true}),'dev:d');
});
test('S02 account transition removes only transient board state, not business data or other feature preferences',()=>{
  const s=store();for(const k of ['overdrive:active-run:b','overdrive:execution-session:b','overdrive:board-project:b','overdrive:boards','overdrive:favorite:b','overdrive:team-preview','theme','payment-idempotency'])s.setItem(k,'keep');
  clearBoardTransientStorage(s);
  for(const k of ['overdrive:active-run:b','overdrive:execution-session:b','overdrive:board-project:b'])assert.equal(s.getItem(k),null);
  for(const k of ['overdrive:boards','overdrive:favorite:b','overdrive:team-preview','theme','payment-idempotency'])assert.equal(s.getItem(k),'keep');
});
test('S02 late session and board responses from a replaced identity are discarded',async()=>{
  invalidateBoardSession();let release;globalThis.fetch=()=>new Promise(r=>release=r);const pending=getBoardSession();invalidateBoardSession();release(response(session('a')));await assert.rejects(pending,/帳號已切換/);assert.equal(currentBoardSession(),null);
  globalThis.fetch=async()=>response(session('b'));await getBoardSession();assert.equal(boardPrincipal(currentBoardSession()),'member:b');
  let late;globalThis.fetch=async url=>url.endsWith('/board-session')?response(session('b')):new Promise(r=>late=r);const old=fetchBoard('/api/boards/board-old');while(!late)await new Promise(r=>setImmediate(r));invalidateBoardSession();late(response({graph:'private'}));await assert.rejects(old,/帳號已切換/);assert.equal(currentBoardSession(),null);
});
test('S02 formal catalogue hides old local/demo boards while retaining original business records',()=>{
  localStorage.clear();resetServerBoards();saveBoard({id:'local-old',name:'old draft',storage:'local',owner:'self',createdAt:1});
  assert.ok(getBoards().some(b=>b.id==='local-old'));assert.ok(getBoards().some(b=>b.id==='demo'));assert.deepEqual(getFormalBoards(),[]);
  assert.match(localStorage.getItem('overdrive:boards'),/local-old/);
});
