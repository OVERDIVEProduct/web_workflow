import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createMetadataJournal } from '../src/metadataJournal.js';
import { createMetadataFeed } from '../src/metadataFeed.js';
import { attachMetadataGateway } from '../src/metadataGateway.js';
import { WebSocketQuotas } from '../src/webSocketQuotas.js';
test('S09 journal includes revoked old recipient, serializes allocation and never selects credentials or graph',async()=>{
 const journal=createMetadataJournal({boardAcl:{authorizeBoard:async(_db,{userId})=>userId==='owner'||(userId==='recipient'&&!revoked)}});let revoked=false;const calls=[];
 const db={async execute(sql,args){calls.push([sql,args]);if(sql.startsWith('SELECT b.id'))return [[{id:'b',owner_user_id:'owner',created_by_user_id:'owner',team_id:null}]];if(sql.startsWith('SELECT id,email FROM user_accounts'))return [args.map(id=>({id,email:id+'@invalid.example'}))];if(sql.startsWith('SELECT access_mode')||sql.includes('FROM board_member_rules')||sql.includes('FROM board_invitations'))return [[]];if(sql.includes('FROM board_members'))return [[{user_id:'recipient',source_invitation_id:'i',role:'編輯者',revoked_at:revoked?'now':null}]];if(sql.startsWith('SELECT version'))return [[{version:'V4.2-S09'}]];if(sql.startsWith('INSERT INTO'))return [{affectedRows:1}];throw Error(sql);}};
 const before=await journal.capture(db,'board','b');revoked=true;await journal.append(db,{actor:{id:'owner',email:'private@example.invalid',token:'secret'},action:'board.share.revoked',type:'board',id:'b',before});
 assert.deepEqual(calls.slice(-3).map(([s])=>s.split(' ')[0]),['SELECT','INSERT','INSERT']);assert.match(calls.at(-3)[0],/FOR UPDATE/);assert.match(calls.at(-1)[0],/LAST_INSERT_ID/);assert.deepEqual(JSON.parse(calls.at(-1)[1][0]),['owner','recipient']);const a=JSON.parse(calls.at(-2)[1][5]);assert.equal(a.before.grants[0].revoked_at,null);assert.equal(a.after.grants[0].revoked_at,'now');assert.doesNotMatch(JSON.stringify(calls),/private@example|secret|graph_json|password_hash|token_hash/);
});
test('S09 independent feed cursors handle BIGINT, retry failed batch, and never advance on bad order',async()=>{
 let data=[{event_cursor:'9007199254740994',recipient_ids:'["a"]',event_id:'e1'}];let fail=true;const a=[],b=[];
 const pool={async query(){return [[{event_cursor:'9007199254740993'}]];},async execute(sql,[cursor]){assert.match(sql,/ORDER BY o.audit_id LIMIT 100/);return [data.filter(x=>BigInt(x.event_cursor)>BigInt(cursor))];}};
 const first=createMetadataFeed(pool,{onBatch:async e=>{if(fail)throw Error('retry');a.push(...e);}}), second=createMetadataFeed(pool,{onBatch:async e=>b.push(...e)});
 await first.tick();await second.tick();await first.tick();assert.equal(first.isReady(),false);assert.equal(first.cursor(),'9007199254740993');await second.tick();assert.equal(second.cursor(),'9007199254740994');fail=false;await first.tick();assert.equal(first.cursor(),second.cursor());assert.equal(first.isReady(),true);await first.tick();assert.equal(a.length,1);assert.equal(b.length,1);assert.equal(a[0].id,'e1');
 data=[{event_cursor:'9007199254740996',recipient_ids:[],event_id:'e3'},{event_cursor:'9007199254740995',recipient_ids:[],event_id:'e2'}];await first.tick();assert.equal(first.isReady(),false);assert.equal(first.cursor(),'9007199254740994');await first.stop();await second.stop();
});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
test('S09 actual local WebSocket isolates recipient, rejects unauthorized origin/session and recovers', {timeout:5000},async()=>{
 const server=createServer();const allowed=new Set(['a','b']);const origin='http://localhost:5173';const gateway=attachMetadataGateway(server,{pool:{},allowedOrigins:new Set([origin]),getSession:async(_,req)=>allowed.has(req.headers.cookie)?{id:req.headers.cookie}:null});gateway.setReady(true);await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`ws://127.0.0.1:${server.address().port}/collab/metadata`;
 const open=(id,o=origin)=>new WebSocket(url,{headers:{cookie:id,origin:o}});const read=async ws=>JSON.parse((await once(ws,'message'))[0].toString());const sockets=[];
 try{
  for(const [id,o] of [['c',origin],['a','http://invalid.example']]){const ws=open(id,o);sockets.push(ws);await once(ws,'error');}
  const a=open('a'),b=open('b');sockets.push(a,b);const [ra,rb]=await Promise.all([read(a),read(b)]);assert.deepEqual(ra,{type:'metadata.ready',accountId:'a'});assert.deepEqual(rb,{type:'metadata.ready',accountId:'b'});const leaked=[];b.on('message',m=>leaked.push(m));const received=read(a);await gateway.publish([{id:'e1',recipients:['a']}]);assert.deepEqual(await received,{type:'metadata.invalidate',id:'e1'});await pause(30);assert.equal(leaked.length,0);
  allowed.delete('a');const ca=once(a,'close');await gateway.publish([{id:'e2',recipients:['a']}]);assert.equal((await ca)[0],4401);assert.equal(b.readyState,WebSocket.OPEN);const cb=once(b,'close');gateway.setReady(false);assert.equal((await cb)[0],1012);gateway.setReady(true);const b2=open('b');sockets.push(b2);assert.deepEqual(await read(b2),rb);
 }finally{for(const s of sockets)s.terminate();gateway.close();await new Promise(r=>server.close(r));}
});

test('Metadata enforces 16 connections per account and reclaims a disconnected slot', async () => {
 const server=createServer(), origin='http://localhost:5173', quotas=new WebSocketQuotas();
 const gateway=attachMetadataGateway(server,{pool:{},quotas,allowedOrigins:new Set([origin]),getSession:async(_,request)=>({id:request.headers.cookie})});
 gateway.setReady(true);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const clients=[];
 const until=async predicate=>{for(let i=0;i<200;i++){if(predicate())return;await pause(5);}assert.fail('Metadata quota timeout');};
 const open=id=>{
  const ws=new WebSocket(`ws://127.0.0.1:${server.address().port}/collab/metadata`,{headers:{origin,cookie:id}});
  const state={ws,ready:false,status:null};clients.push(state);
  ws.on('error',()=>{});ws.on('message',raw=>{state.ready=JSON.parse(raw).type==='metadata.ready';});
  ws.on('unexpected-response',(_,response)=>{state.status=response.statusCode;response.resume();ws.terminate();});
  return state;
 };
 try{
  const readers=Array.from({length:16},()=>open('a'));await until(()=>readers.every(client=>client.ready));
  const denied=open('a'),other=open('b');await until(()=>denied.status&&other.ready);assert.equal(denied.status,429);
  readers[0].ws.terminate();await until(()=>quotas.snapshot().connections===16);
  const replacement=open('a');await until(()=>replacement.ready);assert.equal(other.ws.readyState,WebSocket.OPEN);
 }finally{clients.forEach(client=>client.ws.terminate());gateway.close();await new Promise(resolve=>server.close(resolve));}
 assert.deepEqual(quotas.snapshot(),{connections:0,pending:0,jobs:0,bytes:0});
});

test('S09 revoked execution stops before the next workflow node',async()=>{
 const {scheduleWorkflow}=await import('../../worker/src/scheduler.js');
 const run={id:'r',workflowId:'w',status:'running',nodeRuns:[]}, executed=[];let checks=0;
 await scheduleWorkflow({run,nodes:new Map([['a',{id:'a'}],['b',{id:'b'}]]),edges:[{id:'e',source:'a',target:'b'}],queued:[{nodeId:'a',inputItems:[]}],cached:new Map(),signal:new AbortController().signal,execute:async node=>{executed.push(node.id);return {main:[{json:{ok:true}}]};},notify:()=>{},beforeTask:async()=>++checks===1});
 assert.deepEqual(executed,['a']);assert.equal(run.status,'cancelled');assert.equal(run.nodeRuns.length,1);
});
