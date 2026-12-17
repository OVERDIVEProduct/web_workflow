// Offline/private plan generator. No DML, DDL, HTTP, or automatic ownership.
import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { isBoardId } from '../src/boardModules/mysqlBoardRepository.js';
import { splitReactFlowBoardGraph } from '../src/boardModules/reactFlowBoardGraph.js';
export const sha256=value=>createHash('sha256').update(value,'utf8').digest('hex');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const MAX=64*1024*1024;
export function readPrivateJson(path,max=MAX*3){if(statSync(path).size>max)throw Error('Input exceeds size limit.');return JSON.parse(readFileSync(path,'utf8'));}
export function verifyBackup(envelope){
  if(!object(envelope)||envelope.format!=='overdrive.s10.browser-backup.v1'||typeof envelope.payloadJson!=='string'||Buffer.byteLength(envelope.payloadJson)>MAX||sha256(envelope.payloadJson)!==envelope.sha256)throw Error('Backup format/hash invalid.');
  const data=JSON.parse(envelope.payloadJson);
  if(!object(data)||!Array.isArray(data.localStorage)||!object(data.indexedDB)||!Array.isArray(data.indexedDB.records)||!Array.isArray(data.databaseInventory)||data.localStorage.length>10000||data.indexedDB.records.length>10000)throw Error('Backup manifest invalid.');
  const seen=new Set();
  for(const entry of data.localStorage){
    if(!object(entry)||typeof entry.key!=='string'||typeof entry.raw!=='string'||!['selected-scope','unverified'].includes(entry.scope)||seen.has(entry.key))throw Error('Invalid/duplicate storage entry.');
    const scoped=/^overdrive:(?:team-preview|boards|board-names|deleted-boards):account:(.*)$/.exec(entry.key);
    const matchesScope=scoped&&UUID.test(data.accountScope??'')&&scoped[1]===data.accountScope;
    if(scoped?!matchesScope||entry.scope!=='selected-scope':entry.scope!=='unverified')throw Error('Backup storage scope mismatch.');
    seen.add(entry.key);
  }
  return data;
}
export function stableJson(value){
  if(Array.isArray(value))return '['+value.map(stableJson).join(',')+']';
  if(object(value))return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stableJson(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
const hashValue=v=>sha256(stableJson(v));
export function buildLegacyPlan(envelope,review=null){
  const data=verifyBackup(envelope);const records=new Map(),documentKeys=new Set(),duplicateDocuments=new Set(),issues=[],catalogues=new Map(),graphs=new Map(),referenceIds=new Set();
  const addIssue=(source,code)=>issues.push({source,code});
  const add=(kind,id,value,source)=>{if(typeof id!=='string'||!id||id.length>128){addIssue(source,'invalid-id');return;}const key=`${kind}:${id}`;const record={source,hash:hashValue(value),value};(records.get(key)??(records.set(key,[]),records.get(key))).push(record);};
  const addGraph=(id,value,source)=>{if(typeof id!=='string'||!id){addIssue(source,'invalid-document-id');return;}const list=graphs.get(id)??[];list.push({source,value,hash:hashValue(value)});graphs.set(id,list);};
  for(const {key,raw} of data.localStorage){
    // Raw values are preserved in backup; do not expose them in the plan.
    if(key.startsWith('overdrive:http-request:')){addIssue(key,'legacy-http-config-review-required');continue;}
    if(key.startsWith('overdrive:template-test:')){addIssue(key,'template-test-not-formal');continue;}
    if(/^overdrive:board-updated:/.test(key))continue;
    let v;try{v=JSON.parse(raw);}catch{addIssue(key,'malformed-json');continue;}
    if(/^overdrive:team-preview(?::account:[^:]+)?$/.test(key)){
      if(!object(v)||!Array.isArray(v.teams)||!Array.isArray(v.projects)){addIssue(key,'invalid-team-catalogue');continue;}
      for(const t of v.teams)add('team',t?.id,t,key);for(const p of v.projects)add('project',p?.id,p,key);
      if(v.invitations?.length)addIssue(key,'legacy-team-invitations-require-review');
    }else if(/^overdrive:boards(?::account:[^:]+)?$/.test(key)){
      if(!Array.isArray(v)){addIssue(key,'invalid-board-catalogue');continue;}
      for(const b of v){if(!object(b)){addIssue(key,'invalid-board');continue;}if(b.id==='demo'||b.storage==='demo'){addIssue(key,'demo-not-formal');continue;}if(b.storage==='server'||String(b.id).startsWith('board-')){if(typeof b.id==='string')referenceIds.add(b.id);continue;}add('board',b.id,b,key);catalogues.set(b.id,true);}
    }else if(key.startsWith('overdrive:workflow:')){addGraph(key.slice('overdrive:workflow:'.length),v,key);}
    else if(key==='overdrive:server-boards'||key==='overdrive:known-server-board-ids'||key==='overdrive:server-deleted-boards'){
      if(Array.isArray(v))for(const item of v){const id=typeof item==='string'?item:item?.id;if(typeof id==='string')referenceIds.add(id);}else addIssue(key,'invalid-server-reference-cache');
    }else if(!/^overdrive:(board-names|deleted-boards)(?::account:[^:]+)?$/.test(key)){addIssue(key,'unrecognized-storage-key');}
    else addIssue(key,'legacy-name-or-hidden-state-review');
  }
  for(const item of data.indexedDB.records){
    if(!object(item)||typeof item.key!=='string'||!object(item.value)||item.value.id!==item.key){addIssue('indexedDB/documents','document-key-mismatch');continue;}
    if(documentKeys.has(item.key)){
      duplicateDocuments.add(item.key);
      addIssue('indexedDB/documents','duplicate-document-key');
    }
    documentKeys.add(item.key);
    addGraph(item.key,item.value,'indexedDB/documents');
  }
  const approved=new Map();
  if(review!==null){if(!object(review)||review.backupSha256!==envelope.sha256||!Array.isArray(review.identities))throw Error('Review is not bound to this backup.');for(const r of review.identities){if(!object(r)||!['team','project','board'].includes(r.kind)||typeof r.id!=='string'||!UUID.test(r.userId)||typeof r.evidence!=='string'||!r.evidence.trim()||typeof r.sourceHash!=='string'||!/^([0-9a-f]{64})$/.test(r.sourceHash))throw Error('Invalid reviewed identity.');const key=`${r.kind}:${r.id}`;if(approved.has(key))throw Error('Duplicate reviewed identity.');approved.set(key,r);}}
  const items=[];
  for(const [key,entries] of records){const colon=key.indexOf(':'),kind=key.slice(0,colon),id=key.slice(colon+1),reasons=[];const v=entries[0].value;const docs=kind==='board'?(graphs.get(id)??[]):[];
    const contentHash=hashValue({catalogueHashes:[...new Set(entries.map(e=>e.hash))].sort(),documentHashes:[...new Set(docs.map(e=>e.hash))].sort()});
    const mapping=approved.get(key);
    if(new Set(entries.map(e=>e.source)).size!==entries.length)reasons.push('duplicate-catalogue-id');
    if(new Set(entries.map(e=>e.hash)).size!==1)reasons.push('catalogue-conflict');
    if(!mapping||mapping.sourceHash!==contentHash)reasons.push('identity-review-required');
    if(kind==='team'||kind==='project'){if(!UUID.test(id))reasons.push('unsupported-id');if(kind==='project'&&(!v?.teamId||!records.has(`team:${v.teamId}`)))reasons.push('team-reference-needs-db-review');reasons.push('organization-membership-and-acl-review-required');}
    if(kind==='board'){
      if(!isBoardId(id))reasons.push('unsupported-original-board-id');
      if(referenceIds.has(id))reasons.push('server-reference-conflict');
      if(v?.projectId||v?.teamId||v?.directTeamId)reasons.push('organization-scope-review-required');
      if(duplicateDocuments.has(id))reasons.push('duplicate-document-key');
      if(!docs.length)reasons.push('missing-graph');
      if(new Set(docs.map(e=>e.hash)).size>1)reasons.push('document-conflict');
      if(docs.length){const g=docs[0].value;try{if(g.id!==id||Object.keys(g).some(k=>!['id','nodes','edges','groups'].includes(k)))throw Error();splitReactFlowBoardGraph(g);if(Buffer.byteLength(JSON.stringify(g))>8*1024*1024)throw Error();}catch{reasons.push('graph-schema-or-size-review-required');}}
      // Actual Yjs/ACL/content equality requires source and destination inspection.
      reasons.push('yjs-comments-settings-and-id-compatibility-review-required');
    }
    items.push({kind,id,sourceHash:contentHash,sources:[...new Set([...entries,...docs].map(e=>e.source))].sort(),reviewedUserId:mapping?.sourceHash===contentHash?mapping.userId:null,status:'blocked-until-reviewed',reasons});
  }
  for(const id of graphs.keys())if(!catalogues.has(id))addIssue(id,'orphan-document-no-catalogue');
  for(const key of approved.keys())if(!records.has(key))throw Error('Review contains an unknown entity.');
  return {format:'overdrive.s10.migration-plan.v1',backupSha256:envelope.sha256,origin:data.origin,writeEnabled:false,items:items.sort((a,b)=>(a.kind+':'+a.id).localeCompare(b.kind+':'+b.id)),issues,serverReferenceCount:referenceIds.size,notice:'Private plan only. Hash is integrity, not identity proof. No database or browser writes. Missing/ambiguous data stays in backup.'};
}
export function writePrivateJson(path,data){writeFileSync(path,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});}
