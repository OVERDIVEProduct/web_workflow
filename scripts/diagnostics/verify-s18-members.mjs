import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import mysql from 'mysql2/promise';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { createAccountSession } from '../../apps/api/src/accountSessions.js';
import { registerAccount } from '../../apps/api/src/registerAccount.js';
import { createMysqlPoolOptions } from '../../apps/api/src/mysqlConfig.js';
import { assertSchemaVersion } from '../../apps/api/src/schemaContract.js';

const project=process.env.S18_TEST_PROJECT;
assert.match(project ?? '', /^overdrive-s18-final-[0-9a-f]{10}$/);
const container=project+'-mysql-1';
assert.equal(execFileSync('docker',['inspect','--format','{{index .Config.Labels "com.docker.compose.project"}}',container],{encoding:'utf8'}).trim(),project);
const binding=execFileSync('docker',['port',container,'3306/tcp'],{encoding:'utf8'}).trim();
assert.equal(binding,'127.0.0.1:'+process.env.MYSQL_PORT);
assert.equal(process.env.MYSQL_HOST,'127.0.0.1');
assert.notEqual(process.env.MYSQL_PORT,'3306');
const minutes=Number(process.env.S18_TEST_MINUTES ?? 0);
assert([0,30,60,180].includes(minutes));
const origin='http://127.0.0.1:44877';
const boardId='board-1766000000000-s14seedteamrestricted';
const base=origin.replace('http:','ws:')+'/collab';
const pool=mysql.createPool(createMysqlPoolOptions());
const clients=[];
const sessions=[];
async function until(predicate, name, timeout=15000) {
 const end=Date.now()+timeout;
 while(Date.now()<end){try{if(await predicate())return;}catch{} await delay(100);}
 throw new Error(name);
}
function request(index, path){
 return fetch(origin+path,{headers:{cookie:'overdrive_account_session='+sessions[index]},signal:AbortSignal.timeout(3000)});
}
function client(token) {
 const doc=new Y.Doc();
 class LocalSocket extends WebSocket {
   constructor(url,protocols){ super(url,protocols,{headers:{origin,cookie:'overdrive_account_session='+token}}); }
 }
 const provider=new WebsocketProvider(base,'overdrive-'+boardId,doc,{disableBc:true,WebSocketPolyfill:LocalSocket});
 const closeCodes=[];
 provider.on('connection-close',event=>{if(event)closeCodes.push(event.code);});
 return {doc,provider,closeCodes};
}
async function publish(marker) {
 const node=new Y.Map();
 node.set('base',JSON.stringify({type:'stickyNote',data:{}}));
 node.set('x',1);node.set('y',2);node.set('label',marker);
 clients[0].doc.getMap('nodes').set(marker,node);
 await until(()=>clients.every(c=>c.doc.getMap('nodes').has(marker)), 'Yjs peer update never arrived: '+marker);
 await until(async()=>{
   const response=await request(0,'/backend/api/boards/'+boardId);
   return response.ok && (await response.json()).graph.nodes.some(node=>node.id===marker);
 }, 'MySQL-backed graph missing marker '+marker);
}
try {
 await assertSchemaVersion(pool);
 const [[board]]=await pool.execute('SELECT direct_team_id, created_by_user_id FROM boards WHERE id=?',[boardId]);
 assert(board?.direct_team_id);
 sessions.push((await createAccountSession(pool,board.created_by_user_id)).token);
 const [members]=await pool.execute('SELECT user_id FROM board_member_rules WHERE board_id=? AND is_allowed=1 ORDER BY user_id',[boardId]);
 assert.equal(members.length,2);
 for(const member of members) sessions.push((await createAccountSession(pool,member.user_id)).token);
 for(let i=3;i<10;i++){
  const email='s18-final-'+i+'@example.test';
  const result=await registerAccount(pool,{email,displayName:'Fixture '+i,password:process.env.SEED_TEST_PASSWORD});
  assert.equal(result.status,201);
  const id=result.body.id;
  await pool.execute('INSERT INTO team_members (team_id,email,role,user_id) VALUES (?,?,?,?)',[board.direct_team_id,email,'檢視者',id]);
  await pool.execute('INSERT INTO board_member_rules (board_id,user_id,is_allowed,role_override) VALUES (?,?,1,?)',[boardId,id,'檢視者']);
  sessions.push((await createAccountSession(pool,id)).token);
 }
 assert.equal(new Set(sessions).size,10);
 for(const count of [1,3,5,10]){
  const start=performance.now();
  while(clients.length<count)clients.push(client(sessions[clients.length]));
  await until(()=>clients.every(c=>c.provider.synced),'initial Yjs sync '+count);
  await publish('s18-final-'+count);
  console.log(JSON.stringify({members:count,syncAndPersistMs:Math.round(performance.now()-start),closeCodes:clients.flatMap(c=>c.closeCodes)}));
 }
 const start=Date.now();
 for(let elapsed=0;elapsed<minutes;elapsed++){
  await delay(Math.max(0,start+(elapsed+1)*60_000-Date.now()));
  await publish('s18-soak-'+elapsed);
  if ([30,60,180].includes(elapsed+1)) console.log(JSON.stringify({soakMinutes:elapsed+1,closeCodes:clients.flatMap(c=>c.closeCodes)}));
 }
 assert(clients.every(c=>c.closeCodes.length===0),'Unexpected socket closure before fault injection');
 const endpoint='/backend/api/boards/'+boardId;
 execFileSync('docker',['stop',container],{stdio:'ignore'});
 try {
  try {
   const down=await request(0,endpoint);
   assert(down.status>=500, 'Expected MySQL outage to reject board read');
   console.log('MySQL down: board read rejected with HTTP '+down.status);
  } catch (error) {
   if(error.name!=='TimeoutError') throw error;
   console.log('MySQL down: board read reached the 3 s client deadline without a successful response');
  }
 } finally { execFileSync('docker',['start',container],{stdio:'ignore'}); }
 await until(async()=> (await request(0,endpoint)).ok,'API did not recover with the same process',40000);
 for (const c of clients){c.provider.disconnect();c.provider.connect();}
 await until(()=>clients.every(c=>c.provider.synced),'Yjs rejoin after MySQL restart',30000);
 await publish('s18-after-restart');
 console.log('MySQL restarted: board read, independent sessions and durable peer updates recovered');
 const api=project+'-api-1';
 assert.equal(execFileSync('docker',['inspect','--format','{{index .Config.Labels "com.docker.compose.project"}}',api],{encoding:'utf8'}).trim(),project);
 execFileSync('docker',['restart',api],{stdio:'ignore'});
 await until(async()=> {
  const response=await request(0,endpoint);
  const graph=response.ok && (await response.json()).graph;
  return graph && ['s18-final-10','s18-after-restart'].every(id=>graph.nodes.some(node=>node.id===id));
 },'durable markers missing after API restart',40000);
 await until(()=>clients.every(c=>c.provider.synced),'Yjs rejoin after API restart',30000);
 await publish('s18-after-api-restart');
 console.log('API restarted: journal restored board markers and accepted a new durable edit');
}finally{
 for(const c of clients){c.provider.destroy();c.doc.destroy();}
 await pool.end();
}
