/* S10 read-only browser export. Review this file before running it as a DevTools
 * Snippet on the exact original origin. No network, credentials export from
 * account/session storage, write, deletion, automatic import or ownership claim.
 * Raw graph/HTTP configuration may contain secrets; keep the file private. */
(() => {
  'use strict';
  const FORMAT='overdrive.s10.browser-backup.v1';
  const MAX=64*1024*1024, MAX_RECORDS=10000;
  const encoder=new TextEncoder();
  const size=s=>encoder.encode(s).length;
  const sha=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
  const scoped=['overdrive:team-preview','overdrive:boards','overdrive:board-names','overdrive:deleted-boards'];
  const globalKeys=['overdrive:server-boards','overdrive:known-server-board-ids','overdrive:server-deleted-boards'];
  const documentPrefixes=['overdrive:workflow:','overdrive:board-updated:','overdrive:http-request:','overdrive:template-test:workflow:'];
  function classification(key,accountId){
    if(scoped.some(k=>key===`${k}:account:${accountId}`)&&accountId)return 'selected-scope';
    if(scoped.some(k=>key.startsWith(`${k}:account:`)))return 'other-account';
    if(scoped.includes(key)||globalKeys.includes(key)||documentPrefixes.some(k=>key.startsWith(k)))return 'unverified';
    return 'excluded';
  }
  function keys(storage){const out=[];for(let i=0;i<storage.length;i++){const k=storage.key(i);if(k!==null)out.push(k);}return [...new Set(out)].sort();}
  function readStorage(accountId,includeUnscoped,storage=localStorage){
    const result=[];let bytes=0;
    for(const key of keys(storage)){
      const scope=classification(key,accountId);
      if(scope!=='selected-scope'&&!(includeUnscoped&&scope==='unverified'))continue;
      const raw=storage.getItem(key);if(typeof raw!=='string')throw Error('Storage changed during capture. Stop other writers and retry.');
      bytes+=size(key)+size(raw);if(bytes>MAX||result.length>=MAX_RECORDS)throw Error('Backup exceeds safe limit; no partial export.');
      result.push({key,scope,raw});
    }
    return result;
  }
  // Known local draft store contains JSON documents. Never silently stringify a
  // structured-clone value (Date, Map, typed array, undefined, sparse array, etc.).
  function assertPlainJson(value,seen=new Set(),depth=0){
    if(depth>100)throw Error('Unsupported JSON depth.');
    if(value===null||typeof value==='string'||typeof value==='boolean'||(typeof value==='number'&&Number.isFinite(value)&&!Object.is(value,-0)))return;
    if(typeof value!=='object'||seen.has(value))throw Error('Non-JSON or circular IndexedDB value. Export stopped without modifying data.');
    seen.add(value);
    if(Array.isArray(value)){
      if(Object.keys(value).length!==value.length)throw Error('Sparse or decorated array; export stopped.');
      for(let i=0;i<value.length;i++){if(!Object.hasOwn(value,i))throw Error('Sparse array');assertPlainJson(value[i],seen,depth+1);}
    }else{
      if(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null)throw Error('Unsupported IndexedDB value type; no silent conversion.');
      for(const v of Object.values(value))assertPlainJson(v,seen,depth+1);
    }
    seen.delete(value);
  }
  async function listDatabases(){
    if(typeof indexedDB.databases!=='function')throw Error('IndexedDB inventory unavailable. Use a supported local Chromium browser.');
    return (await indexedDB.databases()).map(({name,version})=>({name,version}));
  }
  async function readDocuments(list){
    const entry=list.find(d=>d.name==='overdrive-local-boards');if(!entry)return {present:false,records:[]};
    // Opening a missing DB can create it: abort upgrade explicitly and never use
    // the application helper, which creates the store or copies legacy data.
    const db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open(entry.name,entry.version);
      req.onupgradeneeded=()=>{req.transaction.abort();reject(Error('Database changed; refusing to create/upgrade.'));};
      req.onerror=()=>reject(Error('IndexedDB open failed.'));
      req.onblocked=()=>reject(Error('IndexedDB blocked; close other tabs.'));
      req.onsuccess=()=>resolve(req.result);
    });
    try{
      if(!db.objectStoreNames.contains('documents'))throw Error('Expected documents store missing.');
      return await new Promise((resolve,reject)=>{
        const tx=db.transaction('documents','readonly'),store=tx.objectStore('documents'),records=[];let bytes=0,failed=false;
        const req=store.openCursor();
        req.onsuccess=()=>{try{const cursor=req.result;if(!cursor)return;assertPlainJson(cursor.primaryKey);assertPlainJson(cursor.value);const row={key:cursor.primaryKey,value:cursor.value,scope:'unverified'};
          bytes+=size(JSON.stringify(row));if(bytes>MAX||records.length>=MAX_RECORDS)throw Error('IndexedDB export exceeds safe limit.');records.push(row);cursor.continue();}
          catch(error){failed=true;tx.abort();reject(error);}};
        tx.oncomplete=()=>{if(!failed)resolve({present:true,version:db.version,store:'documents',scope:'unverified',records});};
        tx.onabort=tx.onerror=()=>reject(Error('IndexedDB read failed; no partial export.'));
      });
    }finally{db.close();}
  }
  async function inspect(accountId=''){
    const storage=keys(localStorage).map(key=>({key,scope:classification(key,accountId)})).filter(x=>x.scope==='selected-scope'||x.scope==='unverified');
    return {origin:location.origin,selectedAccountScope:accountId||null,storage,databases:await listDatabases(),note:'Scope is not ownership evidence. Unknown DBs inventoried only. No values or writes.'};
  }
  async function capture({accountId='',includeUnscoped=false,includeLegacyDocuments=false,confirmPrivateBackup=false}={}){
    if(confirmPrivateBackup!==true)throw Error('Explicit private-backup confirmation required. Graph and HTTP config may contain secrets.');
    if(typeof accountId!=='string'||(accountId&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(accountId)))throw Error('Provide a reviewed account UUID or leave scope empty.');
    if(!accountId&&!includeUnscoped&&!includeLegacyDocuments)throw Error('Select at least one source.');
    const databases=await listDatabases();const first=readStorage(accountId,includeUnscoped);
    const documents=includeLegacyDocuments?await readDocuments(databases):{present:null,records:[]};
    if(JSON.stringify(first)!==JSON.stringify(readStorage(accountId,includeUnscoped)))throw Error('LocalStorage changed during capture; stop writers and retry.');
    const payload={origin:location.origin,createdAt:new Date().toISOString(),accountScope:accountId||null,includeUnscoped,includeLegacyDocuments,localStorage:first,indexedDB:documents,databaseInventory:databases};
    const payloadJson=JSON.stringify(payload);if(size(payloadJson)>MAX)throw Error('Backup exceeds 64 MiB limit.');
    return {format:FORMAT,sha256:await sha(payloadJson),payloadJson};
  }
  async function download(options){const envelope=await capture(options);const url=URL.createObjectURL(new Blob([JSON.stringify(envelope)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download=`overdrive-s10-private-${envelope.sha256.slice(0,12)}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return {sha256:envelope.sha256,bytes:size(envelope.payloadJson)};}
  globalThis.OVERDRIVE_S10_BACKUP=Object.freeze({inspect,capture,download});
})();
