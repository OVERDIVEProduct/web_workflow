import { monitorSocketHealth, sendCollaborationFrame } from "./socketHealth.js";
import { isAllowedOrigin } from './security/requestOrigin.js';
import { observeSocket } from "./diagnostics/log.js";
import {randomBytes, timingSafeEqual} from 'node:crypto';
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as sync from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import {readJsonBody} from './readJsonBody.js';
import {runWorkflow,runNodeStep} from '../../worker/src/engine.js';
import {projectYjsGraph} from '../../../packages/shared/src/yjsDurability.js';

const TTL = 2 * 60 * 60 * 1000;
const MAX_ROOMS = 128;
const MAX_CLIENTS = 12;
const MAX_MESSAGE = 1024 * 1024;
const MAX_DOCUMENT = 4 * 1024 * 1024;
const MAX_AWARENESS = 16 * 1024;
const MAX_RATE_KEYS = 4096;
const SAFE_NODES=new Set(['manualTrigger','filter','set','sort','limit','if','output','splitOut']);
const compare = (a,b) => typeof b === 'string' && /^[A-Za-z0-9_-]{43}$/.test(b)
  && timingSafeEqual(Buffer.from(a),Buffer.from(b));
const token = () => randomBytes(32).toString('base64url');
const json = (res,status,body) => {res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(body));return true;};
const send = sendCollaborationFrame;
const syncMessage = (write,doc) => {
  const encoder=encoding.createEncoder();
  encoding.writeVarUint(encoder,0);
  write(encoder,doc);
  return encoding.toUint8Array(encoder);
};
function seed(doc,graph) {
  const nodes=doc.getMap('nodes'),edges=doc.getMap('edges'),groups=doc.getMap('templateGroups');
  doc.transact(()=>{
    for(const node of graph.nodes){
      const {selected:_selected,dragging:_dragging,resizing:_resizing,position,data,...base}=node;
      const {label,...rest}=data;
      const record=new Y.Map();
      record.set('base',JSON.stringify({...base,data:rest}));
      record.set('x',position.x);record.set('y',position.y);record.set('label',label??'');
      nodes.set(node.id,record);
    }
    for(const edge of graph.edges){const {selected:_selected,...shared}=edge;edges.set(edge.id,JSON.stringify(shared));}
    for(const group of graph.groups??[])groups.set(group.id,JSON.stringify(group));
    doc.getMap('workflowMetadata').set('initialized',true);
  });
}
function validGraph(graph) {
  if(!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges) || !Array.isArray(graph.groups)
      || graph.nodes.length>500 || graph.edges.length>1000 || graph.groups.length>100
      || graph.nodes.some(n=>typeof n?.id!=='string'||!n.id||!Number.isFinite(n?.position?.x)||!Number.isFinite(n?.position?.y)||!n.data||typeof n.data!=='object')
      || graph.edges.some(e=>typeof e?.id!=='string'||typeof e?.source!=='string'||typeof e?.target!=='string')
      || graph.groups.some(g=>typeof g?.id!=='string'||!Array.isArray(g.nodeIds)||!Array.isArray(g.edgeIds)))return false;
  return true;
}
// y-websocket also relays remote awareness entries. Ignore those entries;
// only accept the single local identity claimed by this socket.
function trustedAwareness(update,ws,room) {
  const decoder=decoding.createDecoder(update);
  const count=decoding.readVarUint(decoder);
  if(count>MAX_CLIENTS+1)throw Error('Too many presence entries');
  const entries=[];
  for(let i=0;i<count;i++){
    const id=decoding.readVarUint(decoder),clock=decoding.readVarUint(decoder);
    const state=JSON.parse(decoding.readVarString(decoder));
    if(!Number.isSafeInteger(id)||!Number.isSafeInteger(clock)||
        (state!==null&&(typeof state!=='object'||Array.isArray(state))))throw Error('Invalid presence');
    entries.push({id,clock,state});
  }
  if(decoding.hasContent(decoder))throw Error('Trailing presence data');
  if(ws.clientId===undefined){
    const first=entries.find(({id,state})=>state!==null&&id!==room.doc.clientID&&
      ![...room.clients].some(other=>other!==ws&&other.clientId===id));
    if(!first)return;
    ws.clientId=first.id;
  }
  const local=entries.filter(({id})=>id===ws.clientId);
  if(!local.length)return;
  const encoder=encoding.createEncoder();encoding.writeVarUint(encoder,local.length);
  for(const {id,clock,state} of local){
    const cursor=state?.cursor,color=state?.user?.color;
    const safeState=state===null?null:{user:{name:`訪客-${String(id).slice(-4)}`,
      ...(/^#[0-9a-f]{6}$/i.test(color??'')?{color}:{})},
      ...(Number.isFinite(cursor?.x)&&Number.isFinite(cursor?.y)&&Math.abs(cursor.x)<1e7&&Math.abs(cursor.y)<1e7?{cursor:{x:cursor.x,y:cursor.y}}:{})};
    encoding.writeVarUint(encoder,id);encoding.writeVarUint(encoder,clock);
    encoding.writeVarString(encoder,JSON.stringify(safeState));
  }
  return encoding.toUint8Array(encoder);
}

export function attachDemoRooms(server,{allowedOrigins=[],ttlMs=TTL}={}) {
  const rooms=new Map();
  const recentCreates=new Map();
  const recentRuns=new Map();
  let activeRuns=0;
  const origins=new Set(allowedOrigins.filter(Boolean));
  const wss=new WebSocket.Server({noServer:true,maxPayload:MAX_MESSAGE});
  // Check and reserve together, after the asynchronous request-body read.
  // Bound the number of per-address counters as well as the requests per address.
  const reserve=(counters,ip,limit,now)=>{
    const times=(counters.get(ip)??[]).filter(time=>now-time<60_000);
    if(times.length>=limit || (!counters.has(ip)&&counters.size>=MAX_RATE_KEYS))return false;
    counters.set(ip,[...times,now]);return true;
  };
  const cleanup=()=>{
    const now=Date.now();
    for(const [id,room] of rooms)if(now>=room.expiresAt){
      room.expired=true;
      for(const client of room.clients)client.close(4404,'Demo room expired');
      room.awareness.destroy();room.doc.destroy();rooms.delete(id);
    }
    for(const counters of [recentCreates,recentRuns])
      for(const [ip,times] of counters)if(times.every(time=>now-time>=60_000))counters.delete(ip);
  };
  const timer=setInterval(cleanup,30_000);timer.unref?.();
  const find=(id,credential)=>{
    const room=rooms.get(id);
    if(!room||room.expiresAt<=Date.now())return null;
    const role=compare(room.editorToken,credential)?'editor':compare(room.viewerToken,credential)?'viewer':null;
    return role?{room,role}:null;
  };
  async function handleHttp(req,res,url) {
    if(!url.pathname.startsWith('/api/demo/'))return false;
    // Same-origin browser GET normally omits Origin. It is read-only and still
    // requires the room capability. All writes and WS upgrades require Origin.
    const readOnlyLookup=req.method==='GET'&&/^\/api\/demo\/rooms\/[A-Za-z0-9_-]{43}$/.test(url.pathname);
    const origin=req.headers.origin;
    if(origin !== undefined ? !isAllowedOrigin(req,origins) : !readOnlyLookup||req.headers['sec-fetch-site']==='cross-site')
      return json(res,403,{error:'來源未授權。'});
    if(['/api/demo/runs','/api/demo/steps'].includes(url.pathname)&&req.method==='POST'){
      const ip=String(req.socket.remoteAddress??'');
      const now=Date.now(),times=(recentRuns.get(ip)??[]).filter(time=>now-time<60_000);
      if(activeRuns>=3||times.length>=10)return json(res,429,{error:'範例執行已達暫時上限。'});
      let body;
      try{body=await readJsonBody(req,128_000);}catch{return json(res,400,{error:'範例執行資料無效或過大。'});}
      const graph=body?.graph,step=url.pathname.endsWith('/steps');
      if(step){
        if(!body?.node||!SAFE_NODES.has(body.node.type)||!Array.isArray(body.inputItems)||body.inputItems.length>100)return json(res,400,{error:'範例單節點執行資料無效或節點不支援。'});
      }else if(!validGraph(graph)||graph.nodes.length>12||graph.edges.length>24||graph.nodes.some(node=>!SAFE_NODES.has(node.type))
          ||typeof body.triggerId!=='string'||(body.targetNodeId!==undefined&&(typeof body.targetNodeId!=='string'||!graph.nodes.some(node=>node.id===body.targetNodeId))))return json(res,400,{error:'範例執行僅支援 12 個以內的安全節點，不包含 HTTP Request。'});
      if(body.roomId!==undefined || body.token!==undefined){
        const access=find(body.roomId,body.token);
        if(!access||access.role!=='editor')return json(res,403,{error:'沒有此範例房間的執行權限。'});
      }
      if(activeRuns>=3||!reserve(recentRuns,ip,10,Date.now()))return json(res,429,{error:'範例執行已達暫時上限。'});
      activeRuns++;
      try{
        const run=step?await runNodeStep(body.node,body.inputItems,{timeoutMs:5000,usePinnedData:true,fetchImpl:()=>{throw Error('範例模式不執行 HTTP Request。');}})
          :await runWorkflow({id:body.roomId?`demo-${body.roomId}`:'demo',nodes:graph.nodes,edges:graph.edges},
            {triggerId:body.triggerId,targetNodeId:body.targetNodeId,timeoutMs:5000,usePinnedData:true,fetchImpl:()=>{throw Error('範例模式不執行 HTTP Request。');}});
        if(Buffer.byteLength(JSON.stringify(run))>2_000_000)return json(res,413,{error:'範例執行結果過大。'});
        return json(res,200,run);
      }catch{return json(res,400,{error:'範例執行失敗，請檢查節點設定。'});}
      finally{activeRuns--;}
    }
    if(!url.pathname.startsWith('/api/demo/rooms'))return false;
    if(url.pathname==='/api/demo/rooms'&&req.method==='POST'){
      const ip=String(req.socket.remoteAddress??'');
      const now=Date.now(),times=(recentCreates.get(ip)??[]).filter(time=>now-time<60_000);
      if(rooms.size>=MAX_ROOMS||times.length>=5)return json(res,429,{error:'範例房間暫時已達上限。'});
      let body;
      try{body=await readJsonBody(req,MAX_MESSAGE);}catch{return json(res,400,{error:'範例白板資料無效或過大。'});}
      if(!validGraph(body?.graph))return json(res,400,{error:'範例白板資料無效。'});
      if(rooms.size>=MAX_ROOMS||!reserve(recentCreates,ip,5,Date.now()))return json(res,429,{error:'範例房間暫時已達上限。'});
      const doc=new Y.Doc();
      try{seed(doc,body.graph);if(!validGraph(projectYjsGraph(doc)))throw Error('Invalid graph');}catch{doc.destroy();return json(res,400,{error:'範例白板資料無效。'});}
      if(Y.encodeStateAsUpdate(doc).byteLength>MAX_DOCUMENT){doc.destroy();return json(res,413,{error:'範例白板超過房間大小限制。'});}
      const id=token(),editorToken=token(),viewerToken=token();
      const room={id,doc,awareness:new awarenessProtocol.Awareness(doc),editorToken,viewerToken,expiresAt:Date.now()+ttlMs,clients:new Set()};
      rooms.set(id,room);
      room.awareness.setLocalState(null);
      doc.on('update',(update,origin)=>{
        const bytes=syncMessage(encoder=>sync.writeUpdate(encoder,update),doc);
        for(const client of room.clients)if(client!==origin)send(client,bytes);
      });
      room.awareness.on('update',({added,updated,removed},origin)=>{
        const changed=[...added,...updated,...removed];
        if(!changed.length)return;
        const encoder=encoding.createEncoder();
        encoding.writeVarUint(encoder,1);
        encoding.writeVarUint8Array(encoder,awarenessProtocol.encodeAwarenessUpdate(room.awareness,changed));
        for(const client of room.clients)if(client!==origin)send(client,encoding.toUint8Array(encoder));
      });
      return json(res,201,{id,editorToken,viewerToken,expiresAt:room.expiresAt});
    }
    const match=/^\/api\/demo\/rooms\/([A-Za-z0-9_-]{43})$/.exec(url.pathname);
    if(match&&req.method==='GET'){
      const access=find(match[1],url.searchParams.get('token'));
      return access?json(res,200,{id:match[1],role:access.role,expiresAt:access.room.expiresAt,...(access.role==='editor'?{viewerToken:access.room.viewerToken}:{})}):json(res,404,{error:'範例房間不存在、已過期或分享憑證無效。'});
    }
    return json(res,404,{error:'找不到範例房間。'});
  }
  server.on('upgrade',(req,socket,head)=>{
    let url;
    try{url=new URL(req.url??'/', 'http://localhost');}catch{return;}
    if(!url.pathname.startsWith('/demo-collab/'))return;
    const reject=(code)=>{socket.write('HTTP/1.1 '+code+'\r\nConnection: close\r\n\r\n');socket.destroy();};
    if(!isAllowedOrigin(req,origins))return reject('403 Forbidden');
    const match=/^\/demo-collab\/([A-Za-z0-9_-]{43})$/.exec(url.pathname);
    if(!match)return reject('404 Not Found');
    const access=find(match[1],url.searchParams.get('token'));
    if(!access)return reject('404 Not Found');
    const {room,role}=access;
    if(room.clients.size>=MAX_CLIENTS)return reject('429 Too Many Requests');
    wss.handleUpgrade(req,socket,head,ws=>{
      observeSocket(ws, "demo", undefined, req);
      monitorSocketHealth(ws, {kind:"demo"});
      room.clients.add(ws);
      send(ws,syncMessage(sync.writeSyncStep1,room.doc));
      const current=[...room.awareness.getStates().keys()];
      if(current.length){
        const encoder=encoding.createEncoder();encoding.writeVarUint(encoder,1);
        encoding.writeVarUint8Array(encoder,awarenessProtocol.encodeAwarenessUpdate(room.awareness,current));
        send(ws,encoding.toUint8Array(encoder));
      }
      ws.on('message',bytes=>{
        try{
          if(room.expiresAt<=Date.now())return ws.close(4404,'Demo room expired');
          const decoder=decoding.createDecoder(new Uint8Array(bytes));
          const type=decoding.readVarUint(decoder);
          if(type===0){
            const subtype=decoding.readVarUint(decoder);
            if(subtype===sync.messageYjsSyncStep1){
              const encoder=encoding.createEncoder();encoding.writeVarUint(encoder,0);
              sync.readSyncStep1(decoder,encoder,room.doc);send(ws,encoding.toUint8Array(encoder));return;
            }
            if(subtype!==sync.messageYjsSyncStep2&&subtype!==sync.messageYjsUpdate)return ws.close(4400,'Unknown sync message');
            const update=decoding.readVarUint8Array(decoder);
            const candidate=new Y.Doc();
            try{
              const before=Y.encodeStateAsUpdate(room.doc);
              Y.applyUpdate(candidate,before);
              Y.applyUpdate(candidate,update);
              // Never accept unresolved structures: their effects may only appear
              // after a later update, bypassing the viewer and size checks.
              if(candidate.store.pendingStructs||candidate.store.pendingDs)return ws.close(4400,'Incomplete demo update');
              const after=Y.encodeStateAsUpdate(candidate);
              if(role!=='editor'&&!Buffer.from(after).equals(Buffer.from(before)))return ws.close(4403,'Viewer cannot edit');
              if(after.byteLength>MAX_DOCUMENT)return ws.close(4413,'Demo room size limit');
              if(candidate.getMap('nodes').size>500||candidate.getMap('edges').size>1000||candidate.getMap('templateGroups').size>100
                  ||candidate.getMap('workflowMetadata').get('initialized')!==true||!validGraph(projectYjsGraph(candidate)))
                return ws.close(4400,'Invalid demo graph');
            }finally{candidate.destroy();}
            Y.applyUpdate(room.doc,update,ws);
            return;
          }
          if(type===1){
            const update=decoding.readVarUint8Array(decoder);
            if(update.byteLength>MAX_AWARENESS)return ws.close(4403,'Invalid presence');
            const trusted=trustedAwareness(update,ws,room);
            if(trusted)awarenessProtocol.applyAwarenessUpdate(room.awareness,trusted,ws);
          }
        }catch{ws.close(4400,'Invalid demo collaboration message');}
      });
      ws.on('close',()=>{
        room.clients.delete(ws);
        if(!room.expired&&ws.clientId!==undefined)awarenessProtocol.removeAwarenessStates(room.awareness,[ws.clientId],ws);
      });
    });
  });
  return {handleHttp,close:()=>{clearInterval(timer);for(const room of rooms.values()){room.expired=true;for(const ws of room.clients)ws.close(1001,'Server shutdown');room.awareness.destroy();room.doc.destroy();}rooms.clear();wss.close();},rooms};
}
