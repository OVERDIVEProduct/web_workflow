import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import WebSocket from 'ws';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
test('actual offline execution process: REST start/results and WS notification, no database',{timeout:15000},async t=>{
 const reservation=createServer();await new Promise(r=>reservation.listen(0,'127.0.0.1',r));const port=reservation.address().port;await new Promise(r=>reservation.close(r));
 const env={...process.env,NODE_ENV:'development',OVERDRIVE_LOCAL_EXECUTION_DEV:'1',OVERDRIVE_ANONYMOUS_DEV:'0',OVERDRIVE_DIAGNOSTICS:'0',EXECUTION_BIND_HOST:'127.0.0.1',API_PORT:String(port),MYSQL_HOST:'127.0.0.1',MYSQL_PORT:'1'};
 const child=spawn(process.execPath,[fileURLToPath(new URL('../src/executionServer.js',import.meta.url))],{env,stdio:['ignore','pipe','pipe']});
 let output='';child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>output+=d);
 t.after(async()=>{if(child.exitCode===null){child.kill();await once(child,'exit');}});
 const base=`http://127.0.0.1:${port}`;
 let health;
 for(let i=0;i<100;i++){try{health=await(await fetch(base+'/health')).json();break;}catch{await sleep(30);}}
 assert.equal(health?.mode,'offline-development',output);
 const sessionKey=randomUUID(),headers={'content-type':'application/json','x-execution-session':sessionKey};
 const response=await fetch(base+'/api/runs',{method:'POST',headers,body:JSON.stringify({sessionKey,triggerId:'t',graph:{id:'fixture',nodes:[{id:'t',type:'manualTrigger',data:{config:{initialItems:[{value:42}]}}},{id:'o',type:'output',data:{config:{}}}],edges:[{id:'e',source:'t',target:'o',sourceHandle:'main'}]}})});
 const started=await response.json();assert.equal(response.status,202,JSON.stringify(started));
 const ws=new WebSocket(base.replace('http','ws')+'/api/run-events/local',{headers:{origin:'http://localhost:5173'}});
 t.after(()=>ws.terminate());
 const message=once(ws,'message');await once(ws,'open');ws.send(JSON.stringify({type:'subscribe',runId:started.runId,sessionKey}));
 assert.deepEqual(JSON.parse(String((await message)[0])),{type:'run.ready'});
 let result;
 for(let i=0;i<100;i++){result=await(await fetch(base+'/api/runs/'+started.runId,{headers})).json();if(result.status==='success')break;await sleep(20);}
 assert.equal(result.status,'success',JSON.stringify(result));assert.equal(result.nodeRuns.find(n=>n.nodeId==="t").outputItemsByPort.main[0].json.value,42);
 const unauthorized=await fetch(base+'/api/runs/'+started.runId,{headers:{'x-execution-session':randomUUID()}});assert.equal(unauthorized.status,404);
 ws.terminate();
 // Exercise the actual Vite proxy config as well as the direct gateway.
 process.env.OVERDRIVE_EXECUTION_API_PROXY_TARGET=base;
 const {createServer:createVite}=await import('vite');
 const vite=await createVite({root:fileURLToPath(new URL('../../web/',import.meta.url)),server:{host:'127.0.0.1',port:0,strictPort:true}});
 try {
   await vite.listen();
   const proxyBase=`http://127.0.0.1:${vite.httpServer.address().port}`;
   const via=await fetch(proxyBase+'/api/runs/'+started.runId,{headers});
   assert.equal(via.status,200);
   const proxied=new WebSocket(proxyBase.replace('http','ws')+'/api/run-events/local',{headers:{origin:proxyBase}});
   const received=once(proxied,'message');
   try{await once(proxied,'open');proxied.send(JSON.stringify({type:'subscribe',runId:started.runId,sessionKey}));assert.deepEqual(JSON.parse(String((await received)[0])),{type:'run.ready'});}
   finally{proxied.terminate();}
 }finally{await vite.close();delete process.env.OVERDRIVE_EXECUTION_API_PROXY_TARGET;}
});
