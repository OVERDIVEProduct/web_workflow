// All journal mutations are serialized by an OS-owned loopback socket. No
// persistent lock to strand after a crash. Use only within one host namespace.
import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
export const defaults = { maxBytes:10_000_000, segmentBytes:2_000_000, retentionMs:86400000 };
export function limits(env=process.env) {
  const positive=(v,d,max)=>Number.isFinite(Number(v))&&Number(v)>0?Math.min(max,Number(v)):d;
  return {maxBytes:Math.max(1024,Math.floor(positive(env.OVERDRIVE_LOG_MAX_MB,10,200)*1e6)),segmentBytes:Math.max(1024,Math.floor(positive(env.OVERDRIVE_LOG_SEGMENT_MB,2,20)*1e6)),retentionMs:positive(env.OVERDRIVE_LOG_RETENTION_HOURS,24,168)*3600000};
}
export function lockPort(dir) {
  const canonical=fs.realpathSync(dir);
  return 20000+createHash('sha256').update(process.platform==='win32'?canonical.toLowerCase():canonical).digest().readUInt16BE()%25000;
}
export async function withLock(dir, fn, timeoutMs=5000) {
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const port=lockPort(dir), deadline=Date.now()+timeoutMs;
  while(true) {
    const lock=createServer(socket=>socket.destroy());
    try {
      await new Promise((ok,fail)=>{lock.once('error',fail);lock.listen({host:'127.0.0.1',port,exclusive:true},ok);});
    } catch(e) {
      if(e.code!=='EADDRINUSE'||Date.now()>=deadline)throw e;
      await sleep(15+Math.random()*30);continue;
    }
    try { return await fn(); }
    finally { await new Promise(ok=>lock.close(ok)); }
  }
}
const pattern=/^collaboration(?:\.log(?:\.\d+)?|\.(?:main-api|execution)\.\d+\.log(?:\.[1-5])?)$/;
function entries(dir) {
  return fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isFile()&&pattern.test(e.name)).map(e=>({name:e.name,...{bytes:fs.statSync(join(dir,e.name)).size}}));
}
function rowsFrom(dir,name) {
  return fs.readFileSync(join(dir,name),'utf8').split('\n').flatMap(line=>{try{const value=JSON.parse(line);return Number.isFinite(value.time)?[value]:[];}catch{return [];}});
}
function replaceFile(dir,name,body) {
  const temp=join(dir,'.journal-'+randomUUID());
  try { fs.writeFileSync(temp,body,{mode:0o600,flag:'wx'});fs.renameSync(temp,join(dir,name)); }
  finally { fs.rmSync(temp,{force:true}); }
}
// Called only under withLock in worker or CLI. Fast path appends batches;
// compaction keeps newest records and migrates round-one PID shards.
export function maintainLocked(dir, records=[], config=limits(), now=Date.now(), force=false) {
  const files=entries(dir), cap=Math.min(config.segmentBytes,config.maxBytes);
  const incoming=records.filter(r=>Number.isFinite(r.time)&&r.time>=now-config.retentionMs);
  const lines=incoming.map(r=>JSON.stringify(r)+'\n').filter(s=>Buffer.byteLength(s)<=cap);
  const batch=lines.join(''), bytes=Buffer.byteLength(batch);
  const total=files.reduce((n,f)=>n+f.bytes,0), current=files.find(f=>f.name==='collaboration.log')?.bytes??0;
  if(!force&&files.every(f=>/^collaboration\.log(?:\.\d+)?$/.test(f.name)&&f.bytes<=cap)&&total<=config.maxBytes&&bytes<=cap) {
    if(!batch)return {bytes:total,segments:files.length};
    const active=join(dir,'collaboration.log');
    if(current+bytes>cap&&current){
      let serial=Date.now();while(fs.existsSync(join(dir,'collaboration.log.'+serial)))serial++;
      fs.renameSync(active,join(dir,'collaboration.log.'+serial));
    }
    // Evict whole oldest segments before append. The current file participates
    // only if it is the sole remaining old segment.
    let remaining=total;
    const oldest=remaining+bytes>config.maxBytes?entries(dir).map(f=>({...f,first:rowsFrom(dir,f.name)[0]?.time??0})).sort((a,b)=>{
      return a.first-b.first;
    }):[];
    for(const f of oldest){if(remaining+bytes<=config.maxBytes)break;fs.rmSync(join(dir,f.name));remaining-=f.bytes;}
    if(fs.existsSync(active)&&!fs.lstatSync(active).isFile())throw Error('Unsafe journal path');
    fs.appendFileSync(active,batch,{mode:0o600});
    return {bytes:remaining+bytes,segments:entries(dir).length};
  }
  const rows=files.flatMap(f=>rowsFrom(dir,f.name)).concat(incoming).filter(r=>r.time>=now-config.retentionMs);
  rows.sort((a,b)=>a.time-b.time);
  const seen=new Set(), chunks=[];let parts=[],size=0,kept=0;
  for(let i=rows.length-1;i>=0;i--) {
    const r=rows[i]; if(r.eventId&&seen.has(r.eventId))continue;
    const line=JSON.stringify(r)+'\n', n=Buffer.byteLength(line);
    if(n>cap)continue;if(kept+n>config.maxBytes)break;
    if(size+n>cap){chunks.push(parts.reverse().join(''));parts=[];size=0;}
    parts.push(line);size+=n;kept+=n;if(r.eventId)seen.add(r.eventId);
  }
  if(parts.length)chunks.push(parts.reverse().join(''));
  if(!chunks.length)chunks.push('');
  // Atomic replacement per file. A crash between replacements can leave
  // overlapping records; next compaction deduplicates eventId. No delete-all.
  chunks.forEach((body,i)=>replaceFile(dir,'collaboration.log'+(i?'.'+i:''),body));
  const keep=new Set(chunks.map((_,i)=>'collaboration.log'+(i?'.'+i:'')));
  for(const f of files)if(!keep.has(f.name))fs.rmSync(join(dir,f.name),{force:true});
  for(const e of fs.readdirSync(dir,{withFileTypes:true}))if(e.isFile()&&/^\.journal-[a-f0-9-]{36}$/.test(e.name))fs.rmSync(join(dir,e.name),{force:true});
  return {bytes:kept,segments:chunks.length};
}
export async function maintain(dir,record,config=limits(),now=Date.now()) {
  return withLock(dir,()=>maintainLocked(dir,record?[record]:[],config,now,!record));
}
export function status(dir){fs.mkdirSync(dir,{recursive:true});return entries(dir);}
export async function clear(dir){return withLock(dir,()=>{for(const f of entries(dir))fs.rmSync(join(dir,f.name));return true;});}
export async function collect(dir,destination,config=limits()) {
  return withLock(dir,()=>{
    maintainLocked(dir,[],config,Date.now(),true);
    const rows=entries(dir).flatMap(f=>rowsFrom(dir,f.name)).sort((a,b)=>a.time-b.time);
    const body=rows.map(r=>JSON.stringify(r)+'\n').join('');
    fs.writeFileSync(destination,body,{mode:0o600});return {count:rows.length,bytes:Buffer.byteLength(body)};
  });
}

export async function query(dir, {event, boardId, runId, level, limit=100} = {}, config=limits()) {
  if(!Number.isInteger(limit)||limit<1||limit>1000)throw Error('Invalid query limit (1–1000)');
  return withLock(dir,()=> {
    const cutoff=Date.now()-config.retentionMs;
    return entries(dir).flatMap(f=>rowsFrom(dir,f.name)).filter(r=>r.time>=cutoff &&
      (!event||r.event===event) && (!boardId||r.boardId===boardId) &&
      (!runId||r.runId===runId) && (!level||r.level===level))
      .sort((a,b)=>a.time-b.time).slice(-limit);
  });
}
