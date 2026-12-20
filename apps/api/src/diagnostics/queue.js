import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
// At most one batch in flight, so a slow disk cannot build an unlimited queue.
export function createJournalQueue(dir,{maxPending=4096,batchSize=128,intervalMs=100,onLoss=()=>{}}={}) {
 let worker, pending=[], inflight=null, seq=0, closed=false, dropped=0, retryAt=0;
 function start(){
  if(worker||closed||Date.now()<retryAt)return;
  try{
   const env={...process.env};delete env.NODE_TEST_CONTEXT;
   const w=new Worker(new URL('./writer.js',import.meta.url),{workerData:{dir},env,execArgv:process.execArgv.filter(arg=>!arg.startsWith('--input-type'))});worker=w;w.unref();
   w.on('message',msg=>{
    if(worker!==w||msg.id!==inflight?.id)return;
    const old=inflight;inflight=null;clearTimeout(old.timeout);
    if(!msg.ok){pending=old.records.concat(pending);retryAt=Date.now()+1000;}
    w.unref();
   });
   const broken=()=>{
    if(worker!==w)return;
    worker=null;retryAt=Date.now()+1000;
    if(inflight){clearTimeout(inflight.timeout);pending=inflight.records.concat(pending);inflight=null;}
   };
   w.on('error',error=>{console.warn('[diagnostics] worker failed',error.code);broken();});w.on('exit',broken);
  }catch{retryAt=Date.now()+1000;}
 }
 function tick(maintenance=false){
  if(closed||inflight||Date.now()<retryAt||(!pending.length&&!maintenance))return;
  start();if(!worker)return;
  const records=pending.splice(0,batchSize);
  if(dropped){onLoss(dropped);records.unshift({time:Date.now(),service:'diagnostics',level:'warn',event:'diagnostics.dropped',eventId:randomUUID(),count:dropped});dropped=0;}
  const id=++seq,w=worker;inflight={id,records};w.ref();
  inflight.timeout=setTimeout(()=>{if(worker===w&&inflight?.id===id)void w.terminate();},10000);inflight.timeout.unref();
  try{w.postMessage({id,records});}catch{clearTimeout(inflight.timeout);pending=records.concat(pending);inflight=null;w.unref();}
 }
 const timer=setInterval(()=>tick(),intervalMs);timer.unref();
 const cleanup=setInterval(()=>tick(true),3600000);cleanup.unref();
 return {
  push(record){if(closed)return false;if(pending.length+(inflight?.records.length??0)>=maxPending){dropped++;return false;}pending.push(record);return true;},
  async flush(timeoutMs=5000){const end=Date.now()+timeoutMs;while(pending.length||inflight){tick();if(Date.now()>end)return false;await new Promise(r=>setTimeout(r,20));}return true;},
  async close(){if(closed)return true;const ok=await this.flush();closed=true;clearInterval(timer);clearInterval(cleanup);await worker?.terminate();return ok;},
 };
}
