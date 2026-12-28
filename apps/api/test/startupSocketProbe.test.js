import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import WebSocket from 'ws';
import { attachRunEventsGateway } from '../src/runEventsGateway.js';
import { RunStore } from '../src/runStore.js';
import { WebSocketQuotas } from '../src/webSocketQuotas.js';
import { probeWss } from '../../../scripts/cloudflare-wss.mjs';
import { STARTUP_SOCKET_PROBE_PATH, STARTUP_SOCKET_PROBE_HEADER } from '../../../packages/shared/src/startupSocketProbe.js';

const token = 'a'.repeat(64);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate) { for (let i = 0; i < 200; i++) { if (predicate()) return; await sleep(5); } assert.fail('probe cleanup timeout'); }
async function fixture(t, config = {}) {
  const allowedOrigins = new Set(), quotas = new WebSocketQuotas(config.limits), server = createServer(); let authorizations = 0;
  const gateway = attachRunEventsGateway(server, {
    boardStore: new RunStore(), localStore: new RunStore(), allowedOrigins, localAllowed: () => false, quotas,
    authorize: async () => { authorizations++; return null; },
    startupProbe: config.disabled ? undefined : { token, ttlMs: 1000, ...config.startupProbe },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`; allowedOrigins.add(origin);
  t.after(async () => { gateway.close(); await new Promise(resolve => server.close(resolve)); assert.equal(quotas.snapshot().connections, 0); });
  return { origin, allowedOrigins, quotas, authorizations: () => authorizations };
}

test('dedicated probe completes handshake/pong without a session or any board authorization', async t => {
  const f = await fixture(t);
  await probeWss(f.origin, 5000, token); await until(() => f.quotas.snapshot().connections === 0);
  assert.equal(f.authorizations(), 0); assert.equal(f.quotas.snapshot().pending, 0);
});

test('probe is disabled by default and rejects wrong capability, origin and query strings', async t => {
  const disabled = await fixture(t, { disabled: true });
  await assert.rejects(probeWss(disabled.origin, 5000, token), /HTTP_404/);
  const f = await fixture(t);
  await assert.rejects(probeWss(f.origin, 5000, 'b'.repeat(64)), /HTTP_403/);
  const queryStatus = await new Promise(resolve => {
    const ws = new WebSocket(f.origin.replace('http:', 'ws:') + STARTUP_SOCKET_PROBE_PATH + '?probe=1', { origin: f.origin, headers: { [STARTUP_SOCKET_PROBE_HEADER]: token } });
    ws.on('error', () => {}); ws.on('unexpected-response', (_, response) => { response.resume(); ws.terminate(); resolve(response.statusCode); });
  });
  assert.equal(queryStatus, 403);
  f.allowedOrigins.clear(); await assert.rejects(probeWss(f.origin, 5000, token), /HTTP_403/);
  assert.equal(f.authorizations(), 0); assert.equal(f.quotas.snapshot().connections, 0);
});

test('probe expires and only permits three completed handshakes', async t => {
  let now = 0;
  const f = await fixture(t, { startupProbe: { now: () => now } });
  for (let i = 0; i < 3; i++) { await probeWss(f.origin, 5000, token); await until(() => f.quotas.snapshot().connections === 0); }
  await assert.rejects(probeWss(f.origin, 5000, token), /HTTP_403/);
  const expiring = await fixture(t, { startupProbe: { now: () => now } }); now = 1001;
  await assert.rejects(probeWss(expiring.origin, 5000, token), /HTTP_403/);
});

test('probe cannot subscribe and is bounded by both concurrency and service quotas', async t => {
  const f = await fixture(t, { limits: { connections: 1 } });
  const ws = new WebSocket(f.origin.replace('http:', 'ws:') + STARTUP_SOCKET_PROBE_PATH, { origin: f.origin, headers: { [STARTUP_SOCKET_PROBE_HEADER]: token } });
  await once(ws, 'open');
  await assert.rejects(probeWss(f.origin, 5000, token), /HTTP_503/);
  const closed = once(ws, 'close'); ws.send(JSON.stringify({ type: 'subscribe', runId: 'private-run' }));
  assert.equal((await closed)[0], 1008); assert.equal(f.authorizations(), 0);
  await until(() => f.quotas.snapshot().connections === 0);
});

test('real Vite proxy + protected run gateway accepts startup probe while business stream still requires authentication', async t => {
  const f = await fixture(t, { startupProbe: { ttlMs: 30_000 } });
  const previous = process.env.OVERDRIVE_EXECUTION_API_PROXY_TARGET;
  process.env.OVERDRIVE_EXECUTION_API_PROXY_TARGET = f.origin;
  let vite;
  try { vite = await createViteServer({ root: fileURLToPath(new URL('../../web/', import.meta.url)), server: { host: '127.0.0.1', port: 0 } }); await vite.listen(); }
  finally { if (previous === undefined) delete process.env.OVERDRIVE_EXECUTION_API_PROXY_TARGET; else process.env.OVERDRIVE_EXECUTION_API_PROXY_TARGET = previous; }
  t.after(() => vite.close());
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`; f.allowedOrigins.add(origin);
  await probeWss(origin, 5000, token); await until(() => f.quotas.snapshot().connections === 0);
  assert.equal(f.authorizations(), 0);
  const denied = await new Promise((resolve, reject) => {
    const ws = new WebSocket(origin.replace('http:', 'ws:') + '/api/boards/cloudflare-probe/run-events', { origin, headers: { [STARTUP_SOCKET_PROBE_HEADER]: token } });
    ws.on('error', () => {}); ws.on('open', () => { ws.terminate(); reject(new Error('business authorization bypassed')); });
    ws.on('unexpected-response', (_, response) => { response.resume(); ws.terminate(); resolve(response.statusCode); });
  });
  assert.equal(denied, 403); assert.equal(f.authorizations(), 1);
});
