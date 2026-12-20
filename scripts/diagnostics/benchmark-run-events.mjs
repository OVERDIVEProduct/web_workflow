// Isolated repeatable HTTP/WS fixture; no application DB or external service.
// Same RunStore, payload, updates and clients in both modes; compares previous
// 450ms owner polling against current watcher + WebSocket notification.
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {monitorEventLoopDelay} from 'node:perf_hooks';
import WebSocket from 'ws';
import {RunStore} from '../../apps/api/src/runStore.js';
import {attachRunEventsGateway} from '../../apps/api/src/runEventsGateway.js';
import {watchRunEvents} from '../../apps/web/src/features/workflow/api/runEventWatch.ts';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const origin='http://localhost:5173';
async function scenario(mode){
 const boardStore=new RunStore(),localStore=new RunStore(),id=randomUUID(),owner={kind:'account',id:'fixture',boardId:'fixture'};
 boardStore.begin({id,owner,workflowId:'fixture',controller:new AbortController()});
 let apiRequests=0, responseBytes=0, wsMessages=0, wsBytes=0;
 const payload='x'.repeat(1024*1024);
 const setStatus=(step)=>boardStore.update(id,{status:'running',nodeRuns:[{nodeId:'node',status:'success',outputItemsByPort:{main:[{json:{payload,step}}]}}]});
 setStatus(0);
 const server=createServer((_req,res)=>{
  const value=JSON.stringify(boardStore.getBoardRun(id,'fixture',owner));apiRequests++;responseBytes+=Buffer.byteLength(value);
  res.setHeader('content-type','application/json');res.end(value);
 });
 const gateway=attachRunEventsGateway(server,{boardStore,localStore,allowedOrigins:new Set([origin]),authorize:async()=>({id:'fixture'}),localAllowed:()=>false});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${server.address().port}`, controller=new AbortController(),stops=[];
 const lag=monitorEventLoopDelay({resolution:10});lag.enable();
 const cpu=process.cpuUsage(),started=performance.now();
 let clients=0;const observed=new Map();
 for(let i=0;i<4;i++){
  const poll=async()=>{
   if(controller.signal.aborted)return null;
   try{const response=await fetch(base+'/runs/'+id,{signal:controller.signal});const run=await response.json();const step=run.nodeRuns[0].outputItemsByPort.main[0].json.step; if(!observed.has(step))observed.set(step,performance.now()-started);clients++;return 450;}
   catch{return controller.signal.aborted?null:-450;}
  };
  if(mode==='polling'){
   let timer;const loop=async()=>{await poll();if(!controller.signal.aborted)timer=setTimeout(loop,450);};void loop();stops.push(()=>clearTimeout(timer));
  }else{
   stops.push(watchRunEvents({base:base+'/api',boardId:'fixture',runId:id,pageUrl:base,makeSocket:url=>{
    const ws=new WebSocket(url,{headers:{origin}});ws.on('message',msg=>{wsMessages++;wsBytes+=Buffer.byteLength(msg);});return ws;
   },poll,onDenied:()=>{throw Error('unexpected denial');}}));
  }
 }
 await sleep(1100);const t1=performance.now()-started;setStatus(1);
 await sleep(1400);const t2=performance.now()-started;setStatus(2);
 await sleep(2000);
 controller.abort();stops.forEach(stop=>stop());gateway.close();server.closeAllConnections();await new Promise(r=>server.close(r));
 const elapsed=performance.now()-started,used=process.cpuUsage(cpu);lag.disable();
 return {mode,clients:4,durationMs:Math.round(elapsed),apiRequests,responseBytes,wsMessages,wsBytes,completedReads:clients,cpuMs:Math.round((used.user+used.system)/1000),maxEventLoopMs:Math.round(lag.max/1e4)/100,firstObservedUpdateMs:[Math.round((observed.get(1)??Infinity)-t1),Math.round((observed.get(2)??Infinity)-t2)]};
}
console.log(JSON.stringify([await scenario('polling'),await scenario('websocket')],null,2));
