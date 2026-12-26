import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import WebSocket from 'ws';
import { probeWss } from './cloudflare-wss.mjs';
import { STARTUP_SOCKET_PROBE_PATH, STARTUP_SOCKET_PROBE_HEADER } from '../packages/shared/src/startupSocketProbe.js';
const token = 'a'.repeat(64);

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
    assert.equal(request.url, STARTUP_SOCKET_PROBE_PATH);
    assert.equal(request.headers.origin, origin);
    assert.equal(request.headers.cookie, undefined);
    assert.equal(request.headers[STARTUP_SOCKET_PROBE_HEADER], token);
    client.on('message', () => assert.fail('unexpected subscription'));
    client.on('ping', payload => { ping = payload; });
  });
  await probeWss(origin, 5000, token);
  assert.ok(ping.length);
});

test('a rejected upgrade reports its HTTP status', async t => {
  const server = createServer((_, response) => response.writeHead(403).end());
  const origin = await listen(t, server);
  await assert.rejects(probeWss(origin, 5000, token), /HTTP_403/);
});

test('a stalled handshake times out and releases the connection', async t => {
  const server = createServer(() => {});
  const origin = await listen(t, server);
  await assert.rejects(probeWss(origin, 250, token), /HANDSHAKE_TIMEOUT/);
});

test('missing launcher capability fails locally without opening a connection', async () => {
  await assert.rejects(probeWss('http://127.0.0.1:1', 250, ''), /^Error: PROBE_TOKEN_MISSING$/);
});

test('redirects are rejected without forwarding the startup capability to another server', async t => {
  let forwarded = 0;
  const target = createServer((_, response) => { forwarded++; response.end(); });
  const destination = await listen(t, target);
  const source = createServer((_, response) => response.writeHead(302, { Location: destination }).end());
  const origin = await listen(t, source);
  await assert.rejects(probeWss(origin, 5000, token), /HTTP_302/);
  assert.equal(forwarded, 0);
});
