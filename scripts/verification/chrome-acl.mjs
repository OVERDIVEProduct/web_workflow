import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import mysql from 'mysql2/promise';
import {createAccountSession} from '../../apps/api/src/accountSessions.js';
// Run from the repository root. The test retains only synthetic rows in the dedicated instance.
const dbPort = Number(process.env.OVERDRIVE_CHROME_MYSQL_PORT);
assert.ok(Number.isInteger(dbPort) && dbPort >= 33306 && dbPort <= 65535, 'Dedicated test port required');
const password = process.env.OVERDRIVE_CHROME_MYSQL_PASSWORD ?? '';
const db=await mysql.createConnection({host:'127.0.0.1',port:dbPort,user:'root',password,database:'overdrive',allowPublicKeyRetrieval:true});
const children=[];
let ws;
async function port(){
 const s=createServer().listen(0,'127.0.0.1'); await once(s,'listening');
 const p=s.address().port; await new Promise(r=>s.close(r));return p;
}
async function start(file,env,url){
 const child=spawn(process.execPath,[file],{env,stdio:['ignore','ignore','pipe'],windowsHide:true});
 children.push(child);
 let errors='';child.stderr.on('data',b=>errors+=b);
 for(let i=0;i<80;i++){if(child.exitCode!==null)break;try{if((await fetch(url,{signal:AbortSignal.timeout(450)})).ok)return;}catch{}await delay(80);}
 throw Error('Service startup failed: '+errors);
}
try{
 const [[identity]]=await db.query('SELECT @@port AS port, @@datadir AS dir');
 assert.equal(identity.port,dbPort);assert.match(identity.dir,/od-history-/);
 const roles=['owner','member','outsider'];
 const accounts={};
 for(const role of roles){
  const id=randomUUID(), email=id+'@example.invalid';
  await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)',[id,email,role]);
  accounts[role]={id,email,token:(await createAccountSession(db,id)).token};
 }
 const team=randomUUID(), board=randomUUID();
 await db.execute('INSERT INTO teams(id,name,owner_email,owner_user_id) VALUES (?,?,?,?)',[team,'Chrome ACL test',accounts.owner.email,accounts.owner.id]);
 await db.execute("INSERT INTO team_members(team_id,email,user_id,role) VALUES (?,?,?,'檢視者')",[team,accounts.member.email,accounts.member.id]);
 await db.execute('INSERT INTO boards(id,created_by_user_id,direct_team_id,name,metadata_json) VALUES (?,?,?,?,JSON_OBJECT())',[board,accounts.owner.id,team,'Chrome ACL board']);
 const mainPort=await port(), execPort=await port();
 const main='http://127.0.0.1:'+mainPort, execution='http://127.0.0.1:'+execPort;
 const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!(/^(MYSQL_|GOOGLE_|SMTP_|ECPAY_|OVERDRIVE_|EXECUTION_|API_|APP_PUBLIC_URL|NODE_ENV|PORT$)/i.test(k))));
 Object.assign(env,{NODE_ENV:'production',MYSQL_HOST:'127.0.0.1',MYSQL_PORT:String(dbPort),MYSQL_DATABASE:'overdrive',MYSQL_USER:'root',MYSQL_PASSWORD:password,MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL:'true',ECPAY_ENABLED:'false',API_BIND_HOST:'127.0.0.1',EXECUTION_BIND_HOST:'127.0.0.1',OVERDRIVE_BOARD_ALLOWED_ORIGINS:main});
 await start('apps/api/src/server.js',{...env,PORT:String(mainPort)},main+'/healthz');
 await start('apps/api/src/executionServer.js',{...env,API_PORT:String(execPort)},execution+'/health');
 const profile=await mkdtemp(path.join(tmpdir(),'od-chrome-acl-'));
 const chrome=spawn(process.env.OVERDRIVE_CHROME_BINARY ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--disable-extensions','--no-proxy-server','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
 children.push(chrome);
 let debugPort;for(let i=0;i<60&&!debugPort;i++){try{debugPort=(await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0];}catch{await delay(150);}}
 assert.ok(debugPort);
 const {webSocketDebuggerUrl}=await (await fetch('http://127.0.0.1:'+debugPort+'/json/version')).json();
 ws=new WebSocket(webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 const pending=new Map();let n=0;
 ws.onmessage=e=>{const d=JSON.parse(e.data);if(d.id&&pending.has(d.id)){const {resolve,reject}=pending.get(d.id);pending.delete(d.id);d.error?reject(Error(d.error.message)):resolve(d.result);}};
 const call=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++n;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params,sessionId}));setTimeout(()=>{if(pending.delete(id))reject(Error('Timeout '+method));},10000).unref();});
 const evalPage=async(session,expression)=>{
  const reply=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},session);
  if(reply.exceptionDetails)throw Error(reply.exceptionDetails.exception?.description??reply.exceptionDetails.text);
  return reply.result.value;
 };
 async function navigate(session,url){
  const r=await call('Page.navigate',{url},session);assert.equal(r.errorText,undefined);
  for(let i=0;i<30;i++){await delay(100);if(await evalPage(session,'location.href==='+JSON.stringify(url)+' && document.readyState==="complete"'))return;}
  throw Error('Navigation timeout');
 }
 const sessions={};
 for(const role of [...roles,'anonymous']){
  const {browserContextId}=await call('Target.createBrowserContext');
  const {targetId}=await call('Target.createTarget',{url:'about:blank',browserContextId});
  const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});sessions[role]=sessionId;
  if(accounts[role]){
   const cookie=await call('Network.setCookie',{name:'overdrive_account_session',value:accounts[role].token,url:main,httpOnly:true,sameSite:'Lax'},sessionId);assert.ok(cookie.success);
  }
 }
 async function matrix(role,canRead,canRun,anon=role==='anonymous'){
  const session=sessions[role];
  await navigate(session,main+'/healthz');
  const mainStatus=await evalPage(session,'fetch('+JSON.stringify('/api/boards/'+board+'/access')+').then(r=>r.status)');
  assert.equal(mainStatus,canRead?200:anon?401:403,role+' Main access');
  const socket=await evalPage(session,'new Promise(resolve=>{const ws=new WebSocket('+JSON.stringify('ws://127.0.0.1:'+mainPort+'/collab/overdrive-'+board)+');ws.onopen=()=>{resolve(true);ws.close();};ws.onerror=()=>resolve(false);setTimeout(()=>{ws.close();resolve(false);},3000);})');
  assert.equal(socket,canRead,role+' WebSocket');
  await navigate(session,execution+'/health');
  const execStatus=await evalPage(session,'fetch('+JSON.stringify('/api/boards/'+board+'/runs/history')+').then(r=>r.status)');
  assert.equal(execStatus,canRun?200:anon?401:403,role+' Execution history');
  console.log(role,mainStatus,execStatus,socket);
 }
 await matrix('anonymous',false,false);await matrix('outsider',false,false);
 await matrix('owner',true,true);await matrix('member',true,false);
 await db.execute("UPDATE team_members SET role='編輯者' WHERE team_id=? AND user_id=?",[team,accounts.member.id]);
 await matrix('member',true,true);
 await db.execute("UPDATE team_members SET role='檢視者' WHERE team_id=? AND user_id=?",[team,accounts.member.id]);
 await matrix('member',true,false);
 await db.execute('UPDATE account_sessions SET expires_at=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 DAY) WHERE user_account_id=?',[accounts.member.id]);
 await matrix('member',false,false,true);
 console.log('Chrome ACL matrix verified on Main, Execution, and WebSocket, including expired member credentials.');
}finally{ws?.close();for(const child of children)child.kill();await db.end();}
