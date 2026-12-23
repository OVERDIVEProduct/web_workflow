import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { safeFields, recordClientEvent } from '../src/diagnostics/log.js';
test('diagnostics excludes arbitrary payload and hashes identifiers',()=>{
 const value=safeFields({boardId:'secret-board',token:'secret',url:'https://secret',status:'running',code:'ECONNREFUSED',bytes:10});
 assert.equal(value.boardId.length,16);assert.notEqual(value.boardId,'secret-board');assert.equal(value.token,undefined);assert.equal(value.url,undefined);assert.equal(value.bytes,10);
});
test('Yjs diagnostics retain numeric journal metrics without document contents', () => {
 const value = safeFields({ updateCount: 100, updateBytes: 2031, snapshotThroughSeq: 140, stateUpdate: 'private' });
 assert.deepEqual(value, { updateCount: 100, updateBytes: 2031, snapshotThroughSeq: 140 });
});
test('client event allowlist',()=>{assert.equal(recordClientEvent({event:'arbitrary'}),false);assert.equal(recordClientEvent({event:'provider.close',code:1006}),true);});
import { maintain, status, clear } from '../src/diagnostics/storage.js';
test('journal retention, segment and total limits',async()=>{const dir=mkdtempSync(join(tmpdir(),'overdrive-journal-'));try{const now=Date.now(),config={maxBytes:220,segmentBytes:100,retentionMs:1000};for(let i=0;i<20;i++)await maintain(dir,{time:now,event:'sample',i},config,now);await maintain(dir,undefined,config,now);const files=status(dir);assert.ok(files.reduce((n,f)=>n+f.bytes,0)<=220);assert.ok(files.every(f=>f.bytes<=100));await maintain(dir,undefined,config,now+1001);assert.equal(status(dir).reduce((n,f)=>n+f.bytes,0),0);assert.equal(await clear(dir),true);}finally{rmSync(dir,{recursive:true,force:true});}});
import { spawn } from 'node:child_process';
import { readdirSync,writeFileSync,mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { createJournalQueue } from '../src/diagnostics/queue.js';
import { withLock, collect } from '../src/diagnostics/storage.js';
const storageUrl=new URL('../src/diagnostics/storage.js',import.meta.url).href;
const queueUrl=new URL('../src/diagnostics/queue.js',import.meta.url).href;
function child(code,args=[]){return spawn(process.execPath,['--input-type=module','-e',code,...args],{stdio:['ignore','pipe','pipe']});}
function finished(p){let stderr='';p.stderr.on('data',b=>stderr+=b);p.stdout.resume();return once(p,'exit').then(([code])=>assert.equal(code,0,stderr));}
function readRows(dir){return status(dir).flatMap(f=>readFileSync(join(dir,f.name),'utf8').trim().split('\n').filter(Boolean).map(JSON.parse));}
test('three independent processes contend, all 300 records survive',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'overdrive-parallel-'));
 try{
  const code=`import {createJournalQueue} from '${queueUrl}';const [dir,id]=process.argv.slice(1);const q=createJournalQueue(dir);for(let i=0;i<100;i++)q.push({time:Date.now(),event:'test.parallel',level:'info',eventId:id+'-'+i});if(!await q.close())process.exitCode=1;`;
  await Promise.all([0,1,2].map(i=>finished(child(code,[dir,String(i)]))));
  const rows=readRows(dir);assert.equal(rows.length,300);assert.equal(new Set(rows.map(r=>r.eventId)).size,300);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('OS lock recovers after owner is killed',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'overdrive-crash-'));
 const p=child(`import {withLock} from '${storageUrl}';await withLock(process.argv[1],()=>new Promise(()=>{console.log('locked');}));`,[dir]);
 try{
  await once(p.stdout,'data');
  const waiting=withLock(dir,()=>true,3000);
  p.kill('SIGKILL');await once(p,'exit');assert.equal(await waiting,true);
 }finally{p.kill();rmSync(dir,{recursive:true,force:true});}
});
test('legacy shards migrate and expire; full export sorted without duplication in journal',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'overdrive-legacy-'));
 try{
  const now=Date.now(),old={time:now-86400001,event:'old'}, recent={time:now-1000,event:'recent',eventId:'1'};
  writeFileSync(join(dir,'collaboration.main-api.123.log'),JSON.stringify(old)+'\n'+JSON.stringify(recent)+'\n');
  await maintain(dir);await maintain(dir,{time:now,event:'new',eventId:'2'});
  assert.deepEqual(readdirSync(dir),['collaboration.log']);
  const out=join(dir,'export.json');assert.equal((await collect(dir,out)).count,2);
  assert.deepEqual(readFileSync(out,'utf8').trim().split('\n').map(x=>JSON.parse(x).event),['recent','new']);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('queue retries transient storage failure; enqueue stays nonblocking',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'overdrive-queue-'));const blocked=join(dir,'blocked');writeFileSync(blocked,'file');
 try{
  const code=`import {createJournalQueue} from '${queueUrl}';import fs from 'node:fs';
   const dir=process.argv[1],q=createJournalQueue(dir,{intervalMs:20});
   const start=performance.now();for(let i=0;i<200;i++)q.push({time:Date.now(),event:'test.queue',level:'info',eventId:String(i)});
   console.log('enqueue200ms',performance.now()-start);
   setTimeout(()=>{fs.rmSync(dir);fs.mkdirSync(dir)},200);if(!await q.close())process.exitCode=1;`;
  const proc=child(code,[blocked]);let output='';proc.stdout.on('data',b=>output+=b);await finished(proc);
  console.log(output.split('\n').find(l=>l.startsWith('enqueue200ms')));
  assert.equal(readRows(blocked).length,200);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('default 10 MB total / 2 MB segment and actual 24-hour cutoff',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'overdrive-real-cap-'));
 try{
  const {maintainLocked,defaults}=await import('../src/diagnostics/storage.js');
  const now=Date.now(),data='x'.repeat(20000);
  await withLock(dir,()=>{
   for(let i=0;i<70;i++)maintainLocked(dir,Array.from({length:10},(_,j)=>({time:now+i,event:'test',eventId:String(i*10+j),data})),defaults,now);
   const f=status(dir);assert.ok(f.every(x=>x.bytes<=2_000_000));assert.ok(f.reduce((n,x)=>n+x.bytes,0)<=10_000_000);
   assert.ok(readRows(dir).some(r=>r.eventId==='699'));
   maintainLocked(dir,[],defaults,now+86400000+70,true);
   assert.equal(status(dir).reduce((n,x)=>n+x.bytes,0),0);
  });
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('enabled journal emits Pino output, aggregates warnings and correlates HTTP requests',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'overdrive-enabled-'));
 try{
  const logUrl=new URL('../src/diagnostics/log.js',import.meta.url).href;
  const code=`process.env.OVERDRIVE_DIAGNOSTICS='1';process.env.OVERDRIVE_LOG_DIR=process.argv[1];
   const {diagnostic,observeServer,withRequestDiagnostics,flushDiagnostics}=await import('${logUrl}');
   const {createServer}=await import('node:http');const {once}=await import('node:events');
   const server=createServer(withRequestDiagnostics((req,res)=>{diagnostic('test.request',{boardId:'test-board',token:'SECRET-VALUE'});res.statusCode=403;res.end();}));
   observeServer(server);server.listen(0,'127.0.0.1');await once(server,'listening');
   await fetch('http://127.0.0.1:'+server.address().port+'/api/boards/test-board/runs/run-a?token=SECRET-VALUE');
   for(let i=0;i<4;i++)diagnostic('test.repeat',{boardId:'test-board',status:403},'warn');
   await new Promise(r=>server.close(r));if(!await flushDiagnostics())process.exitCode=1;`;
  const proc=child(code,[dir]);let output='';proc.stdout.on('data',b=>output+=b);await finished(proc);
  const rows=readRows(dir),req=rows.find(r=>r.event==='test.request'),res=rows.find(r=>r.event==='api.response');
  assert.ok(req.requestId);assert.equal(req.requestId,res.requestId);assert.equal(req.boardId,res.boardId);
  assert.equal(rows.filter(r=>r.event==='test.repeat').length,2);
  assert.equal(rows.find(r=>r.event==='test.repeat'&&r.count===3).count,3);
  assert.ok(!JSON.stringify(rows).includes('SECRET-VALUE'));assert.ok(output.includes('INFO'));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('actual WebSocket ping/pong RTT and close event are recorded',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'overdrive-ws-diag-'));
 try{
  const logUrl=new URL('../src/diagnostics/log.js',import.meta.url).href;
  const code=`process.env.OVERDRIVE_DIAGNOSTICS='1';process.env.OVERDRIVE_LOG_DIR=process.argv[1];
   const {observeSocket,flushDiagnostics}=await import('${logUrl}');
   const {default:WS}=await import('ws');const {once}=await import('node:events');
   const server=new WS.Server({port:0,host:'127.0.0.1'});await once(server,'listening');
   server.on('connection',socket=>observeSocket(socket,'board','diagnostic-board'));
   const client=new WS('ws://127.0.0.1:'+server.address().port);await once(client,'open');
   client.send(Buffer.from([0,2,1,2,3]));await once(client,'ping');
   await new Promise(r=>setTimeout(r,100));client.close(1000);await once(client,'close');
   await new Promise(r=>server.close(r));if(!await flushDiagnostics())process.exitCode=1;`;
  await finished(child(code,[dir]));
  const rows=readRows(dir);assert.ok(rows.some(r=>r.event==='ws.pong'&&r.pingMs>=0));
  assert.ok(rows.some(r=>r.event==='ws.traffic'&&r.updateCount===1));
  assert.ok(rows.some(r=>r.event==='ws.closed'&&r.code===1000));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('query filters hashed correlation IDs without returning expired records',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'overdrive-query-'));
 try{
  const {query}=await import('../src/diagnostics/storage.js');
  const now=Date.now();
  writeFileSync(join(dir,'collaboration.log'),[
   {time:now-86400001,event:'ws.closed',boardId:'a'},
   {time:now-100,event:'ws.closed',boardId:'b'},
   {time:now-50,event:'ws.closed',boardId:'a'},
   {time:now,event:'run.status',boardId:'a'},
  ].map(x=>JSON.stringify(x)).join('\n'));
  const result=await query(dir,{event:'ws.closed',boardId:'a'});assert.equal(result.length,1);assert.equal(result[0].time,now-50);
  await assert.rejects(query(dir,{limit:1001}),/Invalid query limit/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
