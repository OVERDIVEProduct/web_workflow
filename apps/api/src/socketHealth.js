import { diagnostic } from './diagnostics/log.js';

// WebSocket control pings are invisible to y-websocket's 30 s message watchdog.
// A zero-entry Awareness update (type 1, payload length 1, count 0) refreshes
// that watchdog without publishing presence, changing the document or eliciting a reply.
const emptyAwareness = new Uint8Array([1, 1, 0]);

// A stale peer must reconnect and resync, rather than hold a room indefinitely.
export function monitorSocketHealth(ws, {kind, boardId, intervalMs=15_000}={}) {
  let alive=true;
  ws.on('pong',()=>{alive=true;});
  const timer=setInterval(()=>{
    if(ws.readyState!==1)return;
    if(!alive){diagnostic('ws.heartbeat_timeout',{kind,boardId},'warn');ws.terminate();return;}
    alive=false;
    try{
      ws.ping(undefined,false,error=>{if(error)ws.terminate();});
      if(kind==='board'||kind==='demo')sendCollaborationFrame(ws,emptyAwareness);
    }
    catch{ws.terminate();}
  },intervalMs);
  timer.unref?.();
  ws.once('close',()=>clearInterval(timer));
  ws.on('error',()=>ws.terminate());
}
export function sendCollaborationFrame(ws, bytes) {
  if(ws.readyState!==1||ws.quotaStopped)return false;
  // Preserve legitimate large sync frames, but bound the queued traffic of a
  // slow peer. Terminating forces normal state-vector sync/durability recovery.
  if((ws.bufferedAmount??0)+bytes.byteLength>16*1024*1024){
    diagnostic('ws.backpressure',{bufferedBytes:ws.bufferedAmount},'warn');
    ws.terminate();return false;
  }
  ws.send(bytes);return true;
}
