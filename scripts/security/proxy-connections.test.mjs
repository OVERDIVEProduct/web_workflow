import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as httpServer } from 'node:http';
import { once } from 'node:events';
import { createServer, createLogger } from 'vite';
import WebSocket from 'ws';
import { configureBrowserSecurityProxy, browserSecurityMiddleware } from '../../apps/web/browserSecurityPlugin.ts';
import { safeConnectionEvent } from '../../packages/shared/src/connectionEvents.js';

test('proxy diagnoses rejection and abnormal close without changing another live connection', async () => {
  const records = [];
  const backend = httpServer(), wss = new WebSocket.Server({ noServer: true });
  backend.on('upgrade', (request, socket, head) => {
    if (request.url.startsWith('/collab/private-board')) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return; }
    wss.handleUpgrade(request, socket, head, ws => {
      ws.on('message', data => ws.send(data));
      if (request.url.startsWith('/api/')) setTimeout(() => ws.terminate(), 30);
    });
  });
  backend.listen(0, '127.0.0.1'); await once(backend, 'listening');
  let vite; const clients = [];
  const logger = createLogger('silent');
  const configure = proxy => configureBrowserSecurityProxy(proxy, {}, { write: (event, fields) => records.push(safeConnectionEvent('vite', event, fields)), close() {} });
  try {
    const target = `http://127.0.0.1:${backend.address().port}`;
    vite = await createServer({ configFile: false, customLogger: logger, server: { host: '127.0.0.1', port: 0, hmr: false,
      proxy: { '/collab': { target, ws: true, configure }, '/api': { target, ws: true, configure } } },
      plugins: [{ name: 'security-fixture', configureServer(server) { server.middlewares.use(browserSecurityMiddleware({})); } }] });
    await vite.listen(); const origin = `ws://127.0.0.1:${vite.httpServer.address().port}`;
    const connect = async path => { const ws = new WebSocket(origin + path, { handshakeTimeout: 2000 }); clients.push(ws); await once(ws, 'open'); return ws; };
    const healthy = await connect('/collab/metadata');
    const rejected = new WebSocket(origin + '/collab/private-board?token=secret', { handshakeTimeout: 2000 }); clients.push(rejected);
    const rejection = once(rejected, 'error'); rejected.on('error', () => {});
    assert.match((await rejection)[0].message, /403/);
    const interrupted = await connect('/api/boards/private-board/run-events?token=secret');
    const [code] = await once(interrupted, 'close'); assert.equal(code, 1006);
    assert.equal(healthy.readyState, WebSocket.OPEN);
    const message = once(healthy, 'message'); healthy.send('still-live'); assert.equal(String((await message)[0]), 'still-live');
    const replacement = await connect('/collab/metadata'); replacement.close(); await once(replacement, 'close');
    await new Promise(resolve => setTimeout(resolve, 30));
    assert(records.some(record => record.event === 'ws.http_rejected' && record.status === 403));
    const run = records.filter(record => record.kind === 'run');
    assert(run.some(record => record.event === 'ws.upgrade' && record.status === 101));
    assert(run.some(record => record.event === 'ws.socket_close' && record.side === 'upstream'));
    assert.equal(new Set(run.map(record => record.connectionId)).size, 1);
    assert.doesNotMatch(JSON.stringify(records), /private-board|token|secret|still-live/);
  } finally {
    for (const ws of clients) { ws.on('error', () => {}); ws.terminate(); }
    await vite?.close(); for (const ws of wss.clients) ws.terminate(); wss.close(); backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve));
  }
});
