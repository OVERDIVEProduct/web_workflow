import { monitorSocketHealth, sendCollaborationFrame } from "./socketHealth.js";
import { isAllowedOrigin } from './security/requestOrigin.js';
import { observeSocket } from "./diagnostics/log.js";
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as sync from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import {readJsonBody} from './readJsonBody.js';
import {executeDemo, testDemoDiscord} from './demoExecution.js';
import {describeRoom, describeSession, forbidden, joinRoom, legacySocketMember, manageRoom, newRoomMembers,
  newToken, rejectDemo, roomAccess, roomComments} from './demoRoomMembers.js';
import {admitWebhook, checkDemoGraph, checkSharing, createSharedResults, manageWebhook, webhookTriggerChanged} from './demoRoomRuns.js';
import {projectYjsGraph} from '../../../packages/shared/src/yjsDurability.js';
import { DEMO_PERMISSIONS_CHANGED, DEMO_WEBHOOK_REVOKED } from '../../../packages/shared/src/demoRoomProtocol.js';

const TTL = 2 * 60 * 60 * 1000;
const MAX_ROOMS = 128;
const MAX_CLIENTS = 12;
const MAX_MESSAGE = 1024 * 1024;
const MAX_DOCUMENT = 4 * 1024 * 1024;
const MAX_AWARENESS = 16 * 1024;
const MAX_RATE_KEYS = 4096;
const roomAction = /^\/api\/demo\/rooms\/([A-Za-z0-9_-]{43})\/(join|manage|comments|results|webhook)$/;
const hookRoute = /^\/api\/demo\/hooks\/([A-Za-z0-9_-]{43})$/;
// A server-to-server delivery has no browser session. This exception only
// selects the receiver. It must still verify the secret before reading input.
export function isExternalDemoDelivery(req, pathname) {
  return (req.method==='GET'||req.method==='POST') && hookRoute.test(pathname) &&
    req.headers.origin===undefined && req.headers['sec-fetch-site']!=='cross-site' &&
    /^Bearer [A-Za-z0-9_-]{43}$/i.test(req.headers.authorization??'');
}
const json = (res,status,body) => {res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(body));return true;};
const send = sendCollaborationFrame;
function abortUnauthorizedRuns(room) {
  for(const [controller,stillAuthorized] of room.controllers)if(!stillAuthorized())controller.abort();
}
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
    const safeState=state===null?null:{user:{name:ws.member?.nickname ?? `訪客-${String(id).slice(-4)}`,
      ...(/^#[0-9a-f]{6}$/i.test(color??'')?{color}:{})},
      ...(Number.isFinite(cursor?.x)&&Number.isFinite(cursor?.y)&&Math.abs(cursor.x)<1e7&&Math.abs(cursor.y)<1e7?{cursor:{x:cursor.x,y:cursor.y}}:{})};
    encoding.writeVarUint(encoder,id);encoding.writeVarUint(encoder,clock);
    encoding.writeVarString(encoder,JSON.stringify(safeState));
  }
  return encoding.toUint8Array(encoder);
}

export function attachDemoRooms(server,{allowedOrigins=[],ttlMs=TTL,
  resolveIp=req=>String(req.socket.remoteAddress??'unknown')}={}) {
  const rooms=new Map();
  const recentCreates=new Map();
  const recentRuns=new Map();
  const recentActions=new Map();
  const results=createSharedResults();
  const controllers=new Set();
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
  const closeRoom=(room,code=4404)=>{
    if(room.expired)return;
    room.expired=true;
    for(const client of room.clients)client.close(code,'Demo room closed');
    for(const controller of room.controllers.keys())controller.abort();
    results.clear(room);
    room.members.clear();
    room.threads.length=0;
    room.hook=undefined;
    room.awareness.destroy();room.doc.destroy();rooms.delete(room.id);
  };
  const cleanup=()=>{
    const now=Date.now();
    for(const room of rooms.values())if(now>=room.expiresAt)closeRoom(room);
    for(const counters of [recentCreates,recentRuns,recentActions])
      for(const [ip,times] of counters)if(times.every(time=>now-time>=60_000))counters.delete(ip);
  };
  const timer=setInterval(cleanup,30_000);timer.unref?.();
  const find=(id,credential)=>roomAccess(rooms.get(id),credential);
  function requireRoom(id) {
    const room=rooms.get(id);
    if(!room || room.expired || room.expiresAt<=Date.now())rejectDemo(404,'DEMO_ROOM_NOT_FOUND');
    return room;
  }
  function canRun(access){
    return access && (access.role==='owner' || (access.role==='editor' && access.room.permissions.allowEditorRun));
  }
  async function execute(req,res,url,hookId) {
    const ip=await resolveIp(req);
    const step=url.pathname.endsWith('/steps');
    const discord=url.pathname.endsWith('/discord/test');
    if(activeRuns>=3)rejectDemo(429,'DEMO_BUSY');
    let body,room,member,hook,event;
    if(hookId){
      room=requireRoom(hookId);
      ({body,hook,event}=await admitWebhook(room,req,url));
    }else{
      body=await readJsonBody(req,discord?4096:MAX_MESSAGE);
      if(!body || typeof body!=='object')rejectDemo();
      if(body.roomId!==undefined || body.token!==undefined){
        const access=find(body.roomId,body.token);
        if(!canRun(access))forbidden();
        ({room,member}=access);
      }
      if(!step && !discord){
        if(!validGraph(body.graph)||typeof body.triggerId!=='string'||
          (body.targetNodeId!==undefined && !body.graph.nodes.some(n=>n.id===body.targetNodeId)))rejectDemo();
        checkDemoGraph(body.graph);
        if(body.shareResult===true){
          if(!member)forbidden();
          checkSharing(body);
        }
      }
    }
    if(activeRuns>=3||!reserve(recentRuns,ip,10,Date.now()))rejectDemo(429,'DEMO_BUSY');
    activeRuns++;
    const controller=new AbortController();
    const abort=()=>controller.abort();
    const deadline=setTimeout(abort,Math.max(0,Math.min(15_000,(room?.expiresAt??Infinity)-Date.now())));
    controllers.add(controller);
    const stillAuthorized=()=>hook ? room.hook===hook : canRun(find(room.id,body.token));
    room?.controllers.set(controller,stillAuthorized);
    res.once('close',abort);
    try{
      const options={step,ip,signal:controller.signal,workflowId:room?'demo-'+room.id:'demo',triggerData:event};
      const run=discord ? await testDemoDiscord(body.url,options) : await executeDemo(body,options);
      if(room){
        requireRoom(room.id);
        if(!stillAuthorized())forbidden();
      }
      if(hook || (!discord && !step && body.shareResult===true)){
        if(!results.publish(room,run,hook?'Webhook':member.nickname))rejectDemo(400,'DEMO_PRIVATE_RESULT');
      }
      return json(res,200,hook?{id:run.id,status:run.status}:run);
    }finally{
      activeRuns--;
      clearTimeout(deadline);
      res.off('close',abort);
      room?.controllers.delete(controller);
      controllers.delete(controller);
    }
  }
  async function handleRoomAction(req,res,id,action) {
    const body=await readJsonBody(req,16_384);
    if(!body || typeof body!=='object')rejectDemo();
    const ip=action==='join'?await resolveIp(req):undefined;
    const room=requireRoom(id);
    if(action==='join'){
      if(!reserve(recentActions,'join:'+ip,60,Date.now()))rejectDemo(429,'DEMO_BUSY');
      return json(res,200,describeSession(room,joinRoom(room,body)));
    }
    const member=roomAccess(room,body.token)?.member;
    if(!member)forbidden();
    if(!reserve(recentActions,member.id,180,Date.now()))rejectDemo(429,'DEMO_BUSY');
    if(action==='comments')return json(res,200,roomComments(room,member,body));
    if(action==='results')return json(res,200,results.read(room,member,body.runId));
    const state=action==='manage'?manageRoom(room,member,body,closeRoom):manageWebhook(room,member,body);
    if(action==='manage' && body.action==='permissions'){
      const changed=Uint8Array.of(DEMO_PERMISSIONS_CHANGED);
      for(const client of room.clients)send(client,changed);
    }
    if(body.action!=='state'){
      abortUnauthorizedRuns(room);
    }
    return json(res,200,state);
  }
  async function handleHttp(req,res,url) {
    if(!url.pathname.startsWith('/api/demo/'))return false;
    try{
      return await dispatch(req,res,url);
    }catch(error){
      req.resume?.();
      const status=error?.status>=400&&error.status<=599?error.status:400;
      const code=/^(?:DEMO|WEBHOOK)_[A-Z_]+$/.test(error?.code)?error.code:
        status===413?'DEMO_TOO_LARGE':'DEMO_INVALID';
      return json(res,status,{code,error:code});
    }
  }
  async function dispatch(req,res,url) {
    const hook=hookRoute.exec(url.pathname);
    if(hook){
      if((req.headers.origin!==undefined && !isAllowedOrigin(req,origins)) ||
        req.headers['sec-fetch-site']==='cross-site')forbidden();
      if(!['GET','POST'].includes(req.method))rejectDemo(405,'WEBHOOK_METHOD');
      return execute(req,res,url,hook[1]);
    }
    // Same-origin browser GET normally omits Origin. It is read-only and still
    // requires the room capability. All writes and WS upgrades require Origin.
    const readOnlyLookup=req.method==='GET'&&/^\/api\/demo\/rooms\/[A-Za-z0-9_-]{43}$/.test(url.pathname);
    const origin=req.headers.origin;
    if(origin !== undefined ? !isAllowedOrigin(req,origins) : !readOnlyLookup||req.headers['sec-fetch-site']==='cross-site')
      return json(res,403,{error:'來源未授權。'});
    if(['/api/demo/runs','/api/demo/steps','/api/demo/discord/test'].includes(url.pathname)&&req.method==='POST')
      return execute(req,res,url);
    const action=roomAction.exec(url.pathname);
    if(action && req.method==='POST')return handleRoomAction(req,res,action[1],action[2]);
    if(!url.pathname.startsWith('/api/demo/rooms'))return false;
    if(url.pathname==='/api/demo/rooms'&&req.method==='POST'){
      const ip=await resolveIp(req);
      const now=Date.now(),times=(recentCreates.get(ip)??[]).filter(time=>now-time<60_000);
      if(rooms.size>=MAX_ROOMS||times.length>=5)rejectDemo(429,'DEMO_BUSY');
      const body=await readJsonBody(req,MAX_MESSAGE);
      if(!validGraph(body?.graph))rejectDemo();
      const members=newRoomMembers(body);
      if(rooms.size>=MAX_ROOMS||!reserve(recentCreates,ip,5,Date.now()))rejectDemo(429,'DEMO_BUSY');
      const doc=new Y.Doc();
      try{seed(doc,body.graph);if(!validGraph(projectYjsGraph(doc)))rejectDemo();}catch{doc.destroy();rejectDemo();}
      if(Y.encodeStateAsUpdate(doc).byteLength>MAX_DOCUMENT){doc.destroy();rejectDemo(413,'DEMO_TOO_LARGE');}
      const id=newToken();
      const room={...members,id,doc,awareness:new awarenessProtocol.Awareness(doc),expiresAt:Date.now()+ttlMs,
        clients:new Set(),controllers:new Map(),threads:[],results:new Map(),resultBytes:0};
      rooms.set(id,room);
      room.awareness.setLocalState(null);
      doc.on('update',(update,origin,_doc,transaction)=>{
        if(webhookTriggerChanged(room,transaction)){
          room.hook=undefined;
          abortUnauthorizedRuns(room);
          const revoked=Uint8Array.of(DEMO_WEBHOOK_REVOKED);
          for(const client of room.clients)if(client.member.role==='owner')send(client,revoked);
        }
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
      return json(res,201,{id,name:room.name,editorToken:room.editorToken,viewerToken:room.viewerToken,
        ownerToken:room.ownerToken,expiresAt:room.expiresAt});
    }
    const match=/^\/api\/demo\/rooms\/([A-Za-z0-9_-]{43})$/.exec(url.pathname);
    if(match&&req.method==='GET'){
      const access=find(match[1],url.searchParams.get('token'));
      if(!access)rejectDemo(404,'DEMO_ROOM_NOT_FOUND');
      return json(res,200,describeRoom(access.room,access.role));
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
    const {room,role,member}=access;
    if(room.clients.size>=MAX_CLIENTS)return reject('429 Too Many Requests');
    wss.handleUpgrade(req,socket,head,ws=>{
      observeSocket(ws, "demo", undefined, req);
      monitorSocketHealth(ws, {kind:"demo"});
      ws.member=member??legacySocketMember(room,role);
      ws.inviteRole=member?undefined:role;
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
          if(room.expired||room.expiresAt<=Date.now())return ws.close(4404,'Demo room expired');
          if(ws.readyState!==WebSocket.OPEN)return;
          if(!room.members.has(ws.member.id))return ws.close(4403,'Session revoked');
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
              if(role==='viewer'&&!Buffer.from(after).equals(Buffer.from(before)))return ws.close(4403,'Viewer cannot edit');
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
        if(!member)room.members.delete(ws.member.id);
        if(!room.expired&&ws.clientId!==undefined)awarenessProtocol.removeAwarenessStates(room.awareness,[ws.clientId],ws);
      });
    });
  });
  return {handleHttp,close:()=>{
    clearInterval(timer);
    for(const controller of controllers)controller.abort();
    for(const room of rooms.values())closeRoom(room,1001);
    wss.close();
  },rooms};
}
