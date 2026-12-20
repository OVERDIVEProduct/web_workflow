import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {monitorSocketHealth,sendCollaborationFrame} from '../src/socketHealth.js';
class Socket extends EventEmitter {
  readyState=1;bufferedAmount=0;sent=0;terminated=false;
  ping(_data,_mask,cb){cb();}
  send(){this.sent++;}
  terminate(){this.terminated=true;this.readyState=3;this.emit('close');}
}
test('stale collaboration peer without pong is terminated; responsive peer remains',async()=>{
  const stale=new Socket(), healthy=new Socket();
  healthy.ping=()=>healthy.emit('pong');
  monitorSocketHealth(stale,{intervalMs:10});monitorSocketHealth(healthy,{intervalMs:10});
  try{await new Promise(r=>setTimeout(r,65));assert(stale.terminated);assert(!healthy.terminated);}
  finally{healthy.terminate();}
});
test('slow peer queued bytes are bounded without blocking healthy peer',()=>{
  const slow=new Socket(), healthy=new Socket();slow.bufferedAmount=17*1024*1024;
  assert.equal(sendCollaborationFrame(slow,new Uint8Array(5)),false);assert(slow.terminated);
  assert.equal(sendCollaborationFrame(healthy,new Uint8Array(5)),true);assert.equal(healthy.sent,1);
});
