import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import { WebsocketProvider } from 'y-websocket';
import { Doc } from 'yjs';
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

test('outbound limit includes the frame about to be sent', () => {
  const socket = new Socket(); socket.bufferedAmount = 16 * 1024 * 1024 - 2;
  assert.equal(sendCollaborationFrame(socket, new Uint8Array(3)), false);
  assert(socket.terminated); assert.equal(socket.sent, 0);
});

test('idle board and demo connections survive the y-websocket watchdog without presence or document changes', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  class Client extends Socket {
    OPEN = 1;
    close() { this.terminate(); }
  }
  for (const kind of ['board', 'demo']) {
    const doc = new Doc();
    const provider = new WebsocketProvider('ws://localhost', kind, doc, { WebSocketPolyfill: Client, disableBc: true });
    const client = provider.ws;
    client.onopen();
    provider.awareness.setLocalState(null);
    const initialSends = client.sent;
    const server = new Socket();
    server.ping = () => server.emit('pong');
    server.send = data => {
      server.sent++;
      client.onmessage({ data });
    };
    // lib0 captures the real Date.now at import time. Age this connection's
    // last message alongside the timers, letting onmessage reset it naturally.
    function elapse(seconds) {
      for (let i = 0; i < seconds; i++) {
        provider.wsLastMessageReceived -= 1000;
        t.mock.timers.tick(1000);
      }
    }
    try {
      monitorSocketHealth(server, { kind });
      elapse(65);
      assert.equal(server.sent, 4);
      assert.equal(provider.ws, client);
      assert.equal(provider.wsconnected, true);
      assert.equal(client.sent, initialSends, 'no replies or resyncs');
      assert.equal(provider.awareness.getStates().size, 0);
      assert.equal(doc.store.clients.size, 0);
      server.terminate();
      elapse(36);
      assert.equal(server.sent, 4, 'close clears the timer');
      assert.equal(client.terminated, true, 'a silent connection must still time out');
    } finally {
      server.terminate();
      provider.destroy();
      doc.destroy();
    }
  }
});
