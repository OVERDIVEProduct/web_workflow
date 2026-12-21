import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { attachRunEventsGateway } from '../src/runEventsGateway.js';
import { RunStore } from '../src/runStore.js';
const origin = 'http://localhost:5173';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn) {
  for (let i=0; i<200; i++) { if (fn()) return; await sleep(10); }
  assert.fail('timed out');
}
async function harness(t, settings = {}) {
  const boardStore = new RunStore(), localStore = new RunStore();
  const denied = new Set();
  const server = createServer();
  const gateway = attachRunEventsGateway(server, {
    boardStore, localStore, allowedOrigins:new Set([origin]), localAllowed:r=>r.headers.origin===origin,
    authorize: async (request, board, expected) => {
      const id = request.headers.cookie;
      return id && !denied.has(id) && (!expected || expected.id===id) && (board==='A'||id==='other') ? {id} : null;
    }, heartbeatMs:100, batchMs:15, ...settings,
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const sockets=[];
  t.after(async()=>{gateway.close(); for(const ws of sockets)ws.terminate(); await new Promise(r=>server.close(r));});
  function open(path, message, cookie='viewer', requestOrigin=origin) {
    const ws=new WebSocket(`ws://127.0.0.1:${server.address().port}${path}`, {headers:{origin:requestOrigin,cookie}});
    sockets.push(ws);
    const events=[]; let closeCode;
    ws.on('error',()=>{});
    ws.on('open',()=>ws.send(JSON.stringify({type:'subscribe',...message})));
    ws.on('message',data=>events.push(JSON.parse(data)));
    ws.on('close',code=>{closeCode=code;});
    return {ws,events,code:()=>closeCode};
  }
  return {boardStore,localStore,denied,gateway,open};
}
function begin(store,owner) {
  const id=randomUUID();
  assert(store.begin({id,owner,workflowId:'w',controller:new AbortController()}));
  return id;
}
test('board stream coalesces updates, excludes other boards, sends no results, and revokes readers',async t=>{
  const h=await harness(t);
  const a=h.open('/api/boards/A/run-events',{}), b=h.open('/api/boards/B/run-events',{},'other');
  const no=h.open('/api/boards/B/run-events',{}), bad=h.open('/api/boards/A/run-events',{},'viewer','https://evil.test');
  await until(()=>a.events.some(e=>e.type==='run.ready')&&b.events.some(e=>e.type==='run.ready')&&no.code()&&bad.code());
  assert.equal(no.code(),4403); assert.equal(bad.code(),1006);
  const id=begin(h.boardStore,{kind:'account',id:'owner',boardId:'A'});
  for(let i=0;i<30;i++)h.boardStore.update(id,{status:'running',nodeRuns:[{nodeId:'n',outputItemsByPort:{main:[{json:{secret:'PRIVATE'}}]}}]});
  await until(()=>a.events.some(e=>e.type==='run.invalidate'));
  assert.equal(a.events.filter(e=>e.type==='run.invalidate').length,1);
  assert(!b.events.some(e=>e.type==='run.invalidate'));
  assert(a.events.every(e=>Object.keys(e).join()==='type'));
  h.denied.add('viewer'); h.gateway.recheck(new Set(['viewer']));
  await until(()=>a.code()); assert.equal(a.code(),4403);
});
test('local stream requires owner session, filters run IDs, reconnects and receives expiry',async t=>{
  const h=await harness(t);
  const sessionKey=randomUUID(), id=begin(h.localStore,{kind:'local',id:sessionKey});
  const wrong=h.open('/api/run-events/local',{runId:id,sessionKey:randomUUID()});
  const a=h.open('/api/run-events/local',{runId:id,sessionKey});
  await until(()=>wrong.code()&&a.events.some(e=>e.type==='run.ready')); assert.equal(wrong.code(),4403);
  begin(h.localStore,{kind:'local',id:sessionKey}); await sleep(40);
  assert(!a.events.some(e=>e.type==='run.invalidate'));
  a.ws.terminate();
  const b=h.open('/api/run-events/local',{runId:id,sessionKey});
  await until(()=>b.events.some(e=>e.type==='run.ready'));
  h.localStore.update(id,{status:'success',nodeRuns:[]});h.localStore.finish(id);
  await until(()=>b.events.some(e=>e.type==='run.invalidate'));
  b.events.length=0; assert(h.localStore.remove(id));
  await until(()=>b.events.some(e=>e.type==='run.invalidate'));
});
test('24 concurrent board readers receive one bounded signal; unauthorized capacity rejected',async t=>{
  const h=await harness(t,{maxPerBoard:24});
  const clients=Array.from({length:24},()=>h.open('/api/boards/A/run-events',{}));
  await until(()=>clients.every(c=>c.events.some(e=>e.type==='run.ready')));
  const extra=h.open('/api/boards/A/run-events',{});
  await until(()=>extra.code()); assert.equal(extra.code(),1006);
  const id=begin(h.boardStore,{kind:'account',id:'owner',boardId:'A'});
  for(let i=0;i<100;i++)h.boardStore.update(id,{status:'running',nodeRuns:[]});
  await until(()=>clients.every(c=>c.events.some(e=>e.type==='run.invalidate')));
  assert(clients.every(c=>c.events.filter(e=>e.type==='run.invalidate').length===1));
  await until(()=>clients.every(c=>c.events.some(e=>e.type==='run.heartbeat')));
});
