import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createClientDiagnostics } from '../src/features/workflow/api/clientDiagnostics.ts';
const response = (status = 200, headers = {}) => new Response(null, { status, headers });

test('disabled uploads make zero requests, including after a fresh page instance', async () => {
  let count = 0;
  for (let page = 0; page < 3; page++) {
    const report = createClientDiagnostics({ send: async () => { count++; return response(); } });
    await report('provider.created'); await report('run.stream_ready');
  }
  assert.equal(count, 0);
});
test('404/401/403 stops both event producers for the page; refresh permits one new attempt', async () => {
  for (const status of [404, 401, 403]) {
    let count = 0;
    const options = { enabled: true, send: async () => { count++; return response(status); } };
    const report = createClientDiagnostics(options);
    await report('provider.created'); await report('run.stream_ready'); await report('provider.close');
    assert.equal(count, 1);
    await createClientDiagnostics(options)('run.stream_ready'); assert.equal(count, 2);
  }
});
test('concurrent producers are dropped rather than queued; successful uploads remain usable', async () => {
  let release, count = 0;
  const report = createClientDiagnostics({ enabled: true, send: () => { count++; return new Promise(resolve => { release = resolve; }); } });
  const first = report('provider.created');
  await Promise.all(Array.from({ length: 100 }, () => report('run.stream_ready'))); assert.equal(count, 1);
  release(response()); await first; assert.equal(count, 1);
  const next = report('run.stream_ready'); assert.equal(count, 2); release(response()); await next;
});
test('30 attempts per minute includes failures, then allows a new window', async () => {
  let time = 0, count = 0;
  const report = createClientDiagnostics({ enabled: true, now: () => time, send: async () => { count++; return response(400); } });
  for (let index = 0; index < 100; index++) await report('provider.status');
  assert.equal(count, 30); time = 60000; await report('run.stream_ready'); assert.equal(count, 31);
});
test('429 honors delta and date Retry-After, with a safe default for malformed values', async () => {
  for (const [header, delay] of [['2', 2000], [new Date(3000).toUTCString(), 3000], ['invalid', 60000], [undefined, 60000]]) {
    let time = 0, count = 0;
    const report = createClientDiagnostics({ enabled: true, now: () => time, send: async () => { count++; return response(count === 1 ? 429 : 200, header ? { 'Retry-After': header } : {}); } });
    await report('provider.created'); time = delay - 1; await report('run.stream_ready'); assert.equal(count, 1);
    time = delay; await report('run.stream_ready'); assert.equal(count, 2);
  }
});
test('network and 5xx errors back off, do not replay, and never reject the caller', async () => {
  let time = 0, count = 0;
  const report = createClientDiagnostics({ enabled: true, now: () => time, send: async () => { count++; if (count === 1) throw Error('offline'); return response(count === 2 ? 503 : 200); } });
  await report('provider.created'); await report('run.stream_ready'); assert.equal(count, 1);
  time = 5000; await report('run.stream_ready'); assert.equal(count, 2);
  time = 14999; await report('provider.close'); assert.equal(count, 2);
  time = 15000; await report('provider.created'); assert.equal(count, 3);
});
test('timeout aborts, releases the single-flight slot and does not retain a pending queue', async () => {
  let time = 0, count = 0, signal;
  const report = createClientDiagnostics({ enabled: true, now: () => time, timeoutMs: 10,
    send: async (_url, options) => { count++; signal = options.signal; return count === 1 ? new Promise(() => {}) : response(); } });
  await report('provider.created'); assert(signal.aborted); assert.equal(count, 1);
  await report('run.stream_ready'); assert.equal(count, 1);
  time = 5000; await report('run.stream_ready'); assert.equal(count, 2);
});
test('payloads use allowed fields only and enforce UTF-8 byte size before sending', async () => {
  const requests = [];
  const report = createClientDiagnostics({ enabled: true, base: '/backend/', send: async (...args) => { requests.push(args); return response(); } });
  await report('unknown', { token: 'secret' }); assert.equal(requests.length, 0);
  await report('provider.close', { boardId: 'b', code: 1006, status: 'disconnected', cookie: 'secret', token: 'secret', content: 'private' });
  assert.equal(requests[0][0], '/backend/diagnostics/client'); assert.equal(requests[0][1].credentials, 'include');
  assert.deepEqual(JSON.parse(requests[0][1].body), { event: 'provider.close', boardId: 'b', status: 'disconnected', code: 1006 });
  assert(Buffer.byteLength(requests[0][1].body) <= 2048);
  await report('provider.created', { connectionId: '\ud800'.repeat(10000), boardId: '\ud800'.repeat(10000), runId: '\ud800'.repeat(10000), code: -Number.MAX_VALUE, status: 'disconnected' });
  assert(requests.every(([, options]) => Buffer.byteLength(options.body) <= 2048));
  assert.equal(JSON.parse(requests[1][1].body).boardId.length, 128);
});
test('both callers share the uploader and local console logging uses a separate flag', () => {
  for (const path of ['api/runEventWatch.ts', 'collaboration/useCollaborativeWorkflow.ts']) {
    const code = readFileSync(new URL('../src/features/workflow/' + path, import.meta.url), 'utf8');
    assert.match(code, /reportClientDiagnostic\(event,/); assert.doesNotMatch(code, /\/diagnostics\/client/);
  }
  const metadata = readFileSync(new URL('../src/features/workflow/api/metadataEvents.ts', import.meta.url), 'utf8');
  assert.match(metadata, /VITE_CONNECTION_DIAGNOSTICS/); assert.doesNotMatch(metadata, /VITE_COLLAB_DIAGNOSTICS/);
});
