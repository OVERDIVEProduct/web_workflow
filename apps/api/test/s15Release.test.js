import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { schemaContract } from '../src/schemaContract.js';

const root = new URL('../../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const retired = /\b(?:anonymous_sessions|board_guest_invites|board_guest_grants|board_access_settings|board_allowed_members|board_member_permissions|board_team_guest_invitations)\b/i;
function sources(dir) {
  return readdirSync(new URL(dir+'/',root),{withFileTypes:true}).flatMap(entry=>{
    const path=dir+'/'+entry.name;
    if(entry.isDirectory()&&!['node_modules','dist','test','tests'].includes(entry.name))return sources(path);
    return entry.isFile()&&/\.(?:js|mjs|ts|tsx|jsx)$/.test(entry.name)?[path]:[];
  });
}

test('S15 active source and fresh schema do not reference the seven retired tables',()=>{
  assert.equal(schemaContract.version,'V4.2-S14');
  // S14 revision 017 adds project invitations with three foreign keys.
  assert.equal(schemaContract.tables.length,34);
  assert.equal(schemaContract.tables.reduce((n,t)=>n+t.columns.length,0),260);
  assert.equal(schemaContract.tables.reduce((n,t)=>n+t.columns.filter(c=>c.name!=='onboarding_stage').length,0),259);
  assert.equal(schemaContract.tables.reduce((n,t)=>n+t.foreignKeys.length,0),54);
  const paths=['apps/api/src','apps/web/src','apps/worker/src','apps/collaboration','packages/shared/src'].flatMap(sources);
  assert.ok(paths.length>100);
  for(const path of paths)assert.doesNotMatch(read(path),retired,path);
  for(const name of schemaContract.tables.map(t=>t.name))assert.doesNotMatch(name,retired);
  // Historical migrations are deliberately excluded: their published checksums are immutable.
  assert.doesNotMatch(read('mysql/S14_全新資料庫初始化.sql'),retired);
});

test('S15 gateway does not log capability query strings or forward page referrers',()=>{
  const nginx=read('infra/nginx/default.conf');
  const format=nginx.match(/log_format overdrive_safe ([^;]+);/)[1];
  assert.match(format,/\$uri\b/);
  assert.doesNotMatch(format,/\$(?:request_uri|request\b|args|query_string|http_referer)/);
  assert.equal((nginx.match(/access_log \/var\/log\/nginx\/access\.log overdrive_safe;/g)||[]).length,2);
  assert.match(read('infra/nginx/00-browser-security.conf'),/add_header Referrer-Policy "no-referrer" always;/);
  assert.match(read('apps/web/index.html'),/<meta name="referrer" content="no-referrer"/);
  assert.match(nginx,/location \^~ \/demo-collab\/\s*\{[\s\S]*?proxy_pass http:\/\/main_api;/);
  assert.match(read('apps/web/vite.config.ts'),/demo-collab[^}]*ws: true/);
});

async function freePort(){const server=createServer().listen(0,'127.0.0.1');await once(server,'listening');const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;}
async function start(t,entry,env,health){
  const child=spawn(process.execPath,['--import',new URL('apps/worker/test/support/s04-schema-fixture.mjs',root).href,fileURLToPath(new URL(entry,root))],{env,stdio:['ignore','ignore','pipe'],windowsHide:true});
  let errors='';child.stderr.on('data',chunk=>errors+=chunk);
  t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();const timer=setTimeout(()=>child.kill('SIGKILL'),2000);try{await done;}finally{clearTimeout(timer);}}});
  for(let i=0;i<80;i++){
    if(child.exitCode!==null||child.signalCode!==null)break;
    try{const response=await fetch(health,{signal:AbortSignal.timeout(500)});if(response.ok)return await response.json();}catch{}
    await delay(75);
  }
  throw Error(entry+' startup failed: '+errors.slice(-3000));
}
function socketStatus(url,origin){return new Promise((resolve,reject)=>{const ws=new WebSocket(url,{origin,handshakeTimeout:2000});ws.once('open',()=>{ws.terminate();resolve(101);});ws.once('unexpected-response',(_req,res)=>{res.resume();resolve(res.statusCode);ws.terminate();});ws.once('error',reject);});}

test('S15 Main and Execution real processes isolate demo, formal routes and retired routes (synthetic DB only)',{timeout:20000},async t=>{
  const mainPort=await freePort(),executionPort=await freePort();
  const main=`http://127.0.0.1:${mainPort}`,execution=`http://127.0.0.1:${executionPort}`;
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!(/^(MYSQL_|GOOGLE_|SMTP_|ECPAY_|OVERDRIVE_|EXECUTION_|API_|APP_PUBLIC_URL|NODE_ENV|PORT$|S04_FIXTURE_)/i.test(key))));
  // Simulate the HTTPS browser origin while both upstreams stay on loopback.
  const origin='https://board.example.test';
  Object.assign(env,{NODE_ENV:'production',ECPAY_ENABLED:'false',GOOGLE_COOKIE_SECURE:'true',API_BIND_HOST:'127.0.0.1',EXECUTION_BIND_HOST:'127.0.0.1',OVERDRIVE_BOARD_ALLOWED_ORIGINS:origin});
  assert.equal((await start(t,'apps/api/src/server.js',{...env,PORT:String(mainPort)},main+'/healthz')).schemaVersion,'V4.2-S14');
  assert.equal((await start(t,'apps/api/src/executionServer.js',{...env,API_PORT:String(executionPort)},execution+'/health')).schemaVersion,'V4.2-S14');
  const post=(path,body)=>fetch(main+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post('/api/auth/anonymous-session',{})).status,410);
  assert.equal((await post('/api/boards/s15/guest-invite',{})).status,410);
  assert.equal((await fetch(main+'/api/boards/s15/access')).status,401);
  assert.equal((await fetch(execution+'/api/public/runs',{method:'POST'})).status,410);
  const boardId='board-1766000000000-webhook';
  for (const action of ['trigger', 'schedule', 'discord-connections']) {
    const url=execution+'/api/boards/'+boardId+'/'+action;
    assert.equal((await fetch(url)).status,401);
    assert.equal((await fetch(url,{method:'POST',headers:{origin:'https://other.example.test'}})).status,403);
  }
  const webhook=execution+'/api/webhooks/'+boardId+'/11111111-1111-4111-8111-111111111111';
  assert.equal((await fetch(webhook)).status,401);
  const graph={nodes:[],edges:[],groups:[]};
  const created=await post('/api/demo/rooms',{graph});assert.equal(created.status,201);
  const {id,editorToken,viewerToken}=await created.json();
  assert.equal((await fetch(main+`/api/demo/rooms/${id}?token=${viewerToken}`)).status,200);
  const wsBase=main.replace('http:','ws:');
  assert.equal(await socketStatus(wsBase+`/demo-collab/${id}?token=${editorToken}`,origin),101);
  assert.equal(await socketStatus(wsBase+`/demo-collab/${id}?token=${viewerToken}`,'https://invalid.example'),403);
  assert.equal(await socketStatus(wsBase+'/collab/overdrive-s15',origin),401);
});
