// Diagnostics are opt-in; only enumerated metadata is collected.
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { monitorEventLoopDelay, PerformanceObserver } from 'node:perf_hooks';
import { randomUUID, createHash } from 'node:crypto';
import { createJournalQueue } from './queue.js';
const root=fileURLToPath(new URL('../../../../',import.meta.url));
const dir=process.env.OVERDRIVE_LOG_DIR?resolve(process.env.OVERDRIVE_LOG_DIR):resolve(root,'logs');
export const diagnosticsEnabled = process.env.OVERDRIVE_DIAGNOSTICS === '1' ||
 (process.env.OVERDRIVE_DIAGNOSTICS !== '0' && existsSync(resolve(dir,'.enabled')));
const enabled=diagnosticsEnabled;
const service=process.argv[1]?.endsWith('executionServer.js')?'execution':'main-api';
const context=new AsyncLocalStorage();
let revision=/^[a-f0-9]{7,40}$/.test(process.env.OVERDRIVE_GIT_COMMIT??'')?process.env.OVERDRIVE_GIT_COMMIT:undefined;
if(enabled&&!revision)try{const value=execFileSync('git',['rev-parse','--short','HEAD'],{cwd:root,encoding:'utf8',timeout:1000,stdio:['ignore','pipe','ignore']}).trim();if(/^[a-f0-9]{7,40}$/.test(value))revision=value;}catch{}
const requestKey=Symbol('diagnostic request');
export function withRequestDiagnostics(handler){
 return (req,res)=>enabled?context.run({requestId:req[requestKey]},()=>handler(req,res)):handler(req,res);
}
const fields=new Set(['durationMs','bytes','count','code','status','cpuPercent','rss','heapUsed','eventLoopMs','eventLoopP99Ms','gcCount','gcMs','bufferedBytes','connections','method','kind','boardId','runId','connectionId','nodeId','requestId','firstTime','lastTime','maxDurationMs','pingMs','syncCount','syncBytes','updateCount','updateBytes','snapshotThroughSeq','reconnects','viaProxy','viaCloudflare']);
const enums=new Set(['queued','running','success','failed','cancelled','connected','disconnected','connecting','GET','POST','PUT','PATCH','DELETE','OPTIONS','HEAD','board','demo','local','run','sync','offline','online','hidden','visible','reused','error']);
export function safeFields(input={}) {
 const out={};
 for(const [key,value] of Object.entries(input)){
  if(!fields.has(key))continue;
  if(key.endsWith('Id')){if(typeof value==='string'&&value.length<=256)out[key]=createHash('sha256').update(value).digest('hex').slice(0,16);continue;}
  if(typeof value==='number'&&Number.isFinite(value))out[key]=value;
  else if(typeof value==='string'&&(enums.has(value)||(key==='code'&&/^(?:E[A-Z_]{2,30}|ER_[A-Z_]{2,40}|RUN_[A-Z_]{2,40}|YJS_[A-Z_]{2,40}|WS_[A-Z_]{2,40})$/.test(value))))out[key]=value;
 }
 return out;
}
const queue=enabled?createJournalQueue(dir,{onLoss:count=>console.warn('[diagnostics] queue overflow; dropped events:',count)}):null;
const repeat=new Map();
const eventPattern=/^[a-z][a-z0-9_.]{1,63}$/;
function emit(event,data,level,time=Date.now()){
 queue?.push({time,service,event,level,eventId:randomUUID(),...(revision?{commit:revision}:{}),...data});
}
function flushRepeats(){
 for(const [key,item] of repeat){
  if(item.count>0)emit(item.event,{...item.data,count:item.count,firstTime:item.first,lastTime:item.last},item.level,item.last);
  repeat.delete(key);
 }
}
if(enabled){
 const timer=setInterval(flushRepeats,5000);timer.unref();
 process.once('beforeExit',()=>{void flushDiagnostics();});
}
export async function flushDiagnostics(){flushRepeats();return queue?queue.flush():true;}
export function diagnostic(event,data={},level='info'){
 if(!enabled||!eventPattern.test(event)||!['info','warn','error'].includes(level))return;
 try{
  const safe=safeFields({...context.getStore(),...data}), now=Date.now();
  // First occurrence immediately; repeated errors with same categorical keys
  // are summarized once per window. Keep distinct boards/runs/connections.
  if(level!=='info'){
   const key=JSON.stringify([event,level,safe.boardId,safe.runId,safe.connectionId,safe.nodeId,safe.code,safe.status,safe.method]);
   const seen=repeat.get(key);
   if(seen){seen.count++;seen.last=now;return;}
   if(repeat.size<1024)repeat.set(key,{event,level,data:safe,first:now,last:now,count:0});
  }
  emit(event,safe,level,now);
 }catch{/* diagnostics cannot interrupt application */}
}
export function observeServer(server){
 if(!enabled)return;
 const lag=monitorEventLoopDelay({resolution:20});lag.enable();
 let cpu=process.cpuUsage(), last=performance.now(), requests=0,duration=0,max=0;
 let gcCount=0,gcMs=0;
 const gc=new PerformanceObserver(list=>{
  for(const entry of list.getEntries()){gcCount++;gcMs+=entry.duration;}
 });
 gc.observe({entryTypes:['gc']});
 const timer=setInterval(()=>{
  const now=performance.now(), delta=process.cpuUsage(cpu),memory=process.memoryUsage(),eventLoopMs=lag.max/1e6;
  diagnostic('system.performance',{cpuPercent:(delta.user+delta.system)/(now-last)/10,rss:memory.rss,heapUsed:memory.heapUsed,eventLoopMs,eventLoopP99Ms:lag.percentile(99)/1e6,gcCount,gcMs},eventLoopMs>250?'warn':'info');
  diagnostic('api.summary',{count:requests,durationMs:duration,maxDurationMs:max});
  requests=0;duration=0;max=0;gcCount=0;gcMs=0;cpu=process.cpuUsage();last=now;lag.reset();
 },5000);timer.unref();
 server.prependListener('request',(req,res)=>{
  const start=performance.now(),requestId=randomUUID();req[requestKey]=requestId;
  const path=(req.url??'').split('?')[0], match=/^\/(?:api\/)?boards\/([^/]+)(?:\/runs(?:\/([^/]+))?)?/.exec(path);
  let boardId,runId;try{boardId=match?.[1]?decodeURIComponent(match[1]):undefined;runId=match?.[2]?decodeURIComponent(match[2]):undefined;}catch{}
  const meta={requestId,boardId,runId,method:req.method,viaProxy:Number(Boolean(req.headers['x-forwarded-for'])),viaCloudflare:Number(Boolean(req.headers['cf-ray']))};
  res.once('finish',()=>{
   const elapsed=performance.now()-start;requests++;duration+=elapsed;max=Math.max(max,elapsed);
   if(res.statusCode>=400||elapsed>1000)diagnostic('api.response',{...meta,status:res.statusCode,durationMs:elapsed},'warn');
  });
  res.once('close',()=>{if(!res.writableFinished)diagnostic('api.aborted',{...meta,durationMs:performance.now()-start},'warn');});
 });
 server.once('close',()=>{clearInterval(timer);lag.disable();gc.disconnect();diagnostic('system.closed');});
 server.once('listening',()=>diagnostic('system.listening'));
}
export function observeSocket(ws,kind,boardId,request){
 if(!enabled)return;
 const connectionId=randomUUID(),meta={kind,boardId,connectionId,...(request?{viaProxy:Number(Boolean(request.headers?.["x-forwarded-for"])),viaCloudflare:Number(Boolean(request.headers?.["cf-ray"]))}:{})};
 let count=0,bytes=0,syncCount=0,syncBytes=0,updateCount=0,updateBytes=0,probe=null;
 diagnostic('ws.connected',meta);
 ws.on('pong',payload=>{
  if(probe&&Buffer.isBuffer(payload)&&payload.equals(probe.data)){
   diagnostic('ws.pong',{...meta,pingMs:performance.now()-probe.start});probe=null;
  }
 });
 ws.on('message',message=>{
  const n=message.byteLength??message.length??0;count++;bytes+=n;
  if((kind==='board'||kind==='demo')&&message[0]===0){syncCount++;syncBytes+=n;if(message[1]===2){updateCount++;updateBytes+=n;}}
 });
 const timer=setInterval(()=>{
  diagnostic('ws.traffic',{...meta,count,bytes,syncCount,syncBytes,updateCount,updateBytes,bufferedBytes:ws.bufferedAmount});
  count=bytes=syncCount=syncBytes=updateCount=updateBytes=0;
  if(probe&&performance.now()-probe.start>10000){diagnostic('ws.ping_timeout',{...meta,durationMs:performance.now()-probe.start},'warn');probe=null;}
  if(!probe&&ws.readyState===1&&typeof ws.ping==='function'){
   const data=Buffer.from(randomUUID());probe={data,start:performance.now()};
   try{ws.ping(data,false,error=>{if(error){probe=null;diagnostic('ws.ping_error',meta,'warn');}});}catch{probe=null;diagnostic('ws.ping_error',meta,'warn');}
  }
 },5000);timer.unref();
 ws.once('close',code=>{clearInterval(timer);diagnostic('ws.closed',{...meta,code,count,bytes,syncCount,syncBytes,updateCount,updateBytes},code===1000?'info':'warn');});
 ws.on('error',error=>diagnostic('ws.error',{...meta,code:error.code},'warn'));
}
const clientEvents=new Set(['provider.created','provider.destroyed','provider.status','provider.sync','provider.error','provider.close','provider.reconnected','browser.network','browser.visibility','run.stream_ready','run.stream_fallback','run.stream_denied']);
export function recordClientEvent(body){
 if(!body||!clientEvents.has(body.event))return false;
 diagnostic(body.event,{status:body.status,code:typeof body.code==='number'?body.code:undefined,connectionId:typeof body.connectionId==='string'?body.connectionId.slice(0,64):undefined,runId:typeof body.runId==='string'?body.runId.slice(0,128):undefined,boardId:typeof body.boardId==='string'?body.boardId.slice(0,128):undefined});
 return true;
}
