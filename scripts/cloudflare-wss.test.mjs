import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import WebSocket from 'ws';
import { probeWss } from './cloudflare-wss.mjs';

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return 'http://127.0.0.1:' + server.address().port;
}

test('probe uses the exact origin and receives a pong without subscribing', async t => {
  const server = createServer();
  const gateway = new WebSocket.Server({ server });
  t.after(() => gateway.close());
  const origin = await listen(t, server);
  let ping;
  gateway.on('connection', (client, request) => {
    assert.equal(request.url, '/api/boards/cloudflare-probe/run-events');
    assert.equal(request.headers.origin, origin);
    assert.equal(request.headers.cookie, undefined);
    client.on('message', () => assert.fail('unexpected subscription'));
    client.on('ping', payload => { ping = payload; });
  });
  await probeWss(origin);
  assert.ok(ping.length);
});

test('a rejected upgrade reports its HTTP status', async t => {
  const server = createServer((_, response) => response.writeHead(403).end());
  const origin = await listen(t, server);
  await assert.rejects(probeWss(origin), /HTTP_403/);
});

test('a stalled handshake times out and releases the connection', async t => {
  const server = createServer(() => {});
  const origin = await listen(t, server);
  await assert.rejects(probeWss(origin, 250), /HANDSHAKE_TIMEOUT/);
});
