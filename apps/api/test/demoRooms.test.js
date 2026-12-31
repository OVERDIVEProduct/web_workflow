import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as sync from 'y-protocols/sync';
import {attachDemoRooms} from '../src/demoRooms.js';

const origin='http://localhost:5173';
function updateMessage(update){const e=encoding.createEncoder();encoding.writeVarUint(e,0);sync.writeUpdate(e,update);return encoding.toUint8Array(e);}
function connect(port,id,token){return new Promise((resolve,reject)=>{const ws=new WebSocket(`ws://127.0.0.1:${port}/demo-collab/${id}?token=${token}`,{origin});ws.once('open',()=>resolve(ws));ws.once('error',reject);});}
function waitUpdate(ws){return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{ws.off('message',read);reject(Error('No Yjs update received'));},2000);function read(bytes){try{const d=decoding.createDecoder(new Uint8Array(bytes));if(decoding.readVarUint(d)!==0||decoding.readVarUint(d)!==sync.messageYjsUpdate)return;clearTimeout(timer);ws.off('message',read);resolve(decoding.readVarUint8Array(d));}catch(error){clearTimeout(timer);ws.off('message',read);reject(error);}}ws.on('message',read);});}

test('demo rooms isolate editor and viewer, then expire without MySQL',async()=>{
  const server=createServer((req,res)=>{void rooms.handleHttp(req,res,new URL(req.url,'http://localhost')).then(handled=>{if(!handled){res.writeHead(404);res.end();}});});
  const rooms=attachDemoRooms(server,{allowedOrigins:[origin]});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const port=server.address().port;
  const base=`http://127.0.0.1:${port}`;
  const sockets=[];
  try{
    const created=await fetch(base+'/api/demo/rooms',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({graph:{nodes:[],edges:[],groups:[]}})});
    assert.equal(created.status,201);
    const {id,editorToken,viewerToken}=await created.json();
    const viewerLookup=await fetch(`${base}/api/demo/rooms/${id}?token=${viewerToken}`,{headers:{origin}});
    assert.equal((await viewerLookup.json()).role,'viewer');
    assert.equal((await fetch(`${base}/api/demo/rooms/${id}?token=wrong`,{headers:{origin}})).status,404);
    const safeGraph={nodes:[{id:'trigger',type:'manualTrigger',position:{x:0,y:0},data:{label:'Trigger',config:{}}}],edges:[],groups:[]};
    const run=(payload,requestOrigin=origin)=>fetch(base+'/api/demo/runs',{method:'POST',headers:{origin:requestOrigin,'content-type':'application/json'},body:JSON.stringify(payload)});
    assert.equal((await run({graph:safeGraph,triggerId:'trigger',roomId:id,token:viewerToken})).status,403);
    assert.equal((await run({graph:safeGraph,triggerId:'trigger'},'https://invalid.example')).status,403);
    const safeRun=await run({graph:safeGraph,triggerId:'trigger',roomId:id,token:editorToken});
    assert.equal(safeRun.status,200);assert.equal((await safeRun.json()).status,'success');
    const unsafe={...safeGraph,nodes:[{id:'trigger',type:'httpRequest',position:{x:0,y:0},data:{label:'HTTP',config:{url:'http://127.0.0.1'}}}]};
    assert.equal((await run({graph:unsafe,triggerId:'trigger'})).status,400);
    const editor=await connect(port,id,editorToken);sockets.push(editor);
    const viewer=await connect(port,id,viewerToken);sockets.push(viewer);
    const doc=new Y.Doc();doc.getMap('nodes').set('test',new Y.Map());
    const received=waitUpdate(viewer);
    editor.send(updateMessage(Y.encodeStateAsUpdate(doc)));
    const mirror=new Y.Doc();Y.applyUpdate(mirror,await received);
    assert.equal(mirror.getMap('nodes').has('test'),true);
    const illegal=new Y.Doc();illegal.getMap('nodes').set('unauthorized',new Y.Map());
    const closed=once(viewer,'close');viewer.send(updateMessage(Y.encodeStateAsUpdate(illegal)));
    const [code]=await closed;assert.equal(code,4403);
    assert.equal(rooms.rooms.get(id).doc.getMap('nodes').has('unauthorized'),false);
    // Exercise expiry after completing the worker and WS checks, independently
    // of process scheduling. The next test covers a real short TTL.
    rooms.rooms.get(id).expiresAt=Date.now()-1;
    assert.equal((await fetch(`${base}/api/demo/rooms/${id}?token=${editorToken}`,{headers:{origin}})).status,404);
  }finally{for(const ws of sockets)ws.terminate();rooms.close();await new Promise(resolve=>server.close(resolve));}
});

test('expired demo room closes an active editor and rejects reconnect',async()=>{
  const server=createServer((req,res)=>{void rooms.handleHttp(req,res,new URL(req.url,'http://localhost')).then(handled=>{if(!handled){res.writeHead(404);res.end();}});});
  const rooms=attachDemoRooms(server,{allowedOrigins:[origin],ttlMs:300});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const port=server.address().port,base=`http://127.0.0.1:${port}`;
  let editor;
  try{
    const created=await fetch(base+'/api/demo/rooms',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({graph:{nodes:[],edges:[],groups:[]}})});
    assert.equal(created.status,201);
    const {id,editorToken}=await created.json();
    editor=await connect(port,id,editorToken);
    await new Promise(resolve=>setTimeout(resolve,350));
    const closed=once(editor,'close');
    editor.send(updateMessage(Y.encodeStateAsUpdate(new Y.Doc())));
    assert.equal((await closed)[0],4404);
    assert.equal((await fetch(`${base}/api/demo/rooms/${id}?token=${editorToken}`,{headers:{origin}})).status,404);
    const reconnect=await new Promise(resolve=>{
      const socket=new WebSocket(`ws://127.0.0.1:${port}/demo-collab/${id}?token=${editorToken}`,{origin});
      socket.once('unexpected-response',(_request,response)=>resolve(response.statusCode));
      socket.once('error',()=>resolve('error'));
    });
    assert.equal(reconnect,404);
  }finally{editor?.terminate();rooms.close();await new Promise(resolve=>server.close(resolve));}
});

// Use the same provider as the actual frontend; raw WS tests do not reproduce
// y-websocket's automatic awareness relay or reconnect handshake.
import {WebsocketProvider} from 'y-websocket';
const waitFor=async(check,message)=>{
  const deadline=Date.now()+3000;
  while(!check()){
    if(Date.now()>deadline)throw Error(message);
    await new Promise(resolve=>setTimeout(resolve,15));
  }
};
class BrowserSocket extends WebSocket {
  constructor(url){super(url,{origin});}
}
test('S14 demo browser lookup, two providers, viewer isolation and reconnection',async()=>{
  const server=createServer((req,res)=>{void rooms.handleHttp(req,res,new URL(req.url,'http://localhost')).catch(()=>{res.writeHead(500);res.end();});});
  const rooms=attachDemoRooms(server,{allowedOrigins:[origin]});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const port=server.address().port,base=`http://127.0.0.1:${port}`;
  const clients=[];
  const graph={nodes:[{id:'trigger',type:'manualTrigger',position:{x:0,y:0},data:{label:'Trigger',config:{}}}],edges:[],groups:[]};
  const create=()=>fetch(base+'/api/demo/rooms',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({graph})});
  const open=(id,token)=>{
    const doc=new Y.Doc();
    const provider=new WebsocketProvider(`ws://127.0.0.1:${port}/demo-collab`,id,doc,{params:{token},WebSocketPolyfill:BrowserSocket,disableBc:true});
    provider.awareness.setLocalStateField('user',{name:'Test',avatarUrl:'https://invalid.example/private'});
    clients.push({doc,provider});return {doc,provider};
  };
  try{
    const response=await create();assert.equal(response.status,201);
    const {id,editorToken,viewerToken}=await response.json();
    const lookup=(token,headers={})=>fetch(`${base}/api/demo/rooms/${id}?token=${encodeURIComponent(token)}`,{headers});
    assert.equal((await lookup(editorToken)).status,200,'same-origin GET without Origin');
    const viewerLookup=await (await lookup(viewerToken)).json();assert.equal(viewerLookup.role,'viewer');assert.equal(viewerLookup.viewerToken,undefined);
    assert.equal((await lookup('中'.repeat(43))).status,404,'malformed Unicode token does not throw');
    assert.equal((await lookup(editorToken,{origin:'https://invalid.example'})).status,403);
    assert.equal((await lookup(editorToken,{'sec-fetch-site':'cross-site'})).status,403);
    assert.equal((await fetch(base+'/api/demo/rooms',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({graph})})).status,403);
    const a=open(id,editorToken),b=open(id,editorToken),v=open(id,viewerToken);
    await waitFor(()=>clients.every(c=>c.provider.synced&&c.provider.awareness.getStates().size===3),'three browser clients sync and relay awareness');
    assert.equal([...a.provider.awareness.getStates().values()].some(state=>state.user?.avatarUrl&&state.user?.name!=='Test'),false);
    const an=a.doc.getMap('nodes').get('trigger'),bn=b.doc.getMap('nodes').get('trigger');
    an.set('x',21);bn.set('y',42);
    await waitFor(()=>clients.every(c=>{const n=c.doc.getMap('nodes').get('trigger');return n?.get('x')===21&&n?.get('y')===42;}),'concurrent changes converge');
    b.provider.disconnect();await waitFor(()=>!b.provider.wsconnected,'editor disconnects');
    an.set('label','Reconnected');b.provider.connect();
    await waitFor(()=>b.provider.synced&&b.doc.getMap('nodes').get('trigger')?.get('label')==='Reconnected','reconnect receives authoritative room data');
    assert.equal(a.provider.wsconnected,true);assert.equal(v.provider.wsconnected,true);
    const other=await (await create()).json();
    const isolated=open(other.id,other.editorToken);
    await waitFor(()=>isolated.provider.synced,'separate room sync');
    assert.equal(isolated.doc.getMap('nodes').get('trigger').get('label'),'Trigger');
    assert.equal((await fetch(`${base}/api/demo/rooms/${other.id}?token=${editorToken}`)).status,404);
    const stopped=once(v.provider.ws,'close');v.doc.getMap('nodes').get('trigger').set('x',999);
    assert.equal((await stopped)[0],4403);assert.equal(rooms.rooms.get(id).doc.getMap('nodes').get('trigger').get('x'),21);
    v.provider.disconnect();
  }finally{for(const {provider,doc} of clients){provider.destroy();doc.destroy();}rooms.close();await new Promise(resolve=>server.close(resolve));}
});

test('S14 demo concurrent room creation respects the per-address quota',async()=>{
  const server=createServer((req,res)=>{void rooms.handleHttp(req,res,new URL(req.url,'http://localhost'));});
  const rooms=attachDemoRooms(server,{allowedOrigins:[origin]});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try{
    const base=`http://127.0.0.1:${server.address().port}`;
    const responses=await Promise.all(Array.from({length:9},()=>fetch(base+'/api/demo/rooms',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({graph:{nodes:[],edges:[],groups:[]}})})));
    assert.equal(responses.filter(response=>response.status===201).length,5);
    assert.equal(responses.filter(response=>response.status===429).length,4);
    assert.equal(rooms.rooms.size,5);
    await Promise.all(responses.map(response=>response.json()));
  }finally{rooms.close();await new Promise(resolve=>server.close(resolve));}
});

test('S15 demo target execution respects Manual Trigger scope and Pin Data without enabling HTTP',async()=>{
  const server=createServer((req,res)=>{void rooms.handleHttp(req,res,new URL(req.url,'http://localhost')).then(handled=>{if(!handled){res.writeHead(404);res.end();}});});
  const rooms=attachDemoRooms(server,{allowedOrigins:[origin]});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base=`http://127.0.0.1:${server.address().port}`;
  const node=(id,type,config={})=>({id,type,position:{x:0,y:0},data:{label:id,config}});
  const pinned=node('set','set',{fields:[]});
  pinned.data.pinnedData={version:1,outputItemsByPort:{main:[{json:{pinned:true}}]}};
  const graph={nodes:[node('trigger','manualTrigger',{initialItems:[{live:true}]}),pinned,node('output','output')],edges:[{id:'a',source:'trigger',target:'set'},{id:'b',source:'set',target:'output'}],groups:[]};
  const post=(path,body)=>fetch(base+'/api/demo/'+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
  try{
    const trigger=await post('runs',{graph,triggerId:'trigger',targetNodeId:'trigger'});assert.equal(trigger.status,200);
    const triggerRun=await trigger.json();assert.equal(triggerRun.status,'success');assert.deepEqual(triggerRun.nodeRuns.map(r=>r.nodeId),['trigger']);
    const partial=await post('runs',{graph,triggerId:'trigger',targetNodeId:'set'});assert.equal(partial.status,200);
    const result=await partial.json();assert.equal(result.status,'success');assert.equal(result.targetNodeId,'set');assert.deepEqual(result.nodeRuns.map(r=>r.nodeId),['trigger','set']);
    assert.deepEqual(result.nodeRuns.at(-1).outputItemsByPort.main.map(x=>x.json),[{pinned:true}]);
    const step=await post('steps',{node:pinned,inputItems:[{json:{live:true}}]});assert.equal(step.status,200);assert.deepEqual((await step.json()).outputItemsByPort.main.map(x=>x.json),[{pinned:true}]);
    assert.equal((await post('runs',{graph,triggerId:'trigger',targetNodeId:'missing'})).status,400);
    assert.equal((await post('steps',{node:node('http','httpRequest',{url:'http://127.0.0.1'}),inputItems:[]})).status,400);
  }finally{rooms.close();await new Promise(resolve=>server.close(resolve));}
});
