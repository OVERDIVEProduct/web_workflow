import { parentPort, workerData } from 'node:worker_threads';
import { maintainLocked, withLock, limits } from './storage.js';
let logger;
try {
 const {default:pino}=await import('pino');
 const {default:pretty}=await import('pino-pretty');
 logger=pino({base:undefined},pretty({colorize:process.stdout.isTTY}));
} catch { console.warn('[diagnostics] Pino unavailable; JSON fallback'); }
const config=limits();
let lastMaintenance=0;
parentPort.on('message',async ({id,records})=>{
 try {
  await withLock(workerData.dir,()=>{
   const now=Date.now(), force=now-lastMaintenance>=3600000;
   maintainLocked(workerData.dir,records,config,now,force);
   if(force)lastMaintenance=now;
  });
  for(const r of records) {
   try{if(logger)logger[r.level](r);else console.log(JSON.stringify(r));}catch{/* journal already persisted; do not repeat writes */}
  }
  parentPort.postMessage({id,ok:true});
 } catch(error) {console.error('[diagnostics] write failed',error.code);parentPort.postMessage({id,ok:false});}
});
