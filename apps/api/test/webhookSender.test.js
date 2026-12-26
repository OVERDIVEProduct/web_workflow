import test from 'node:test';
import assert from 'node:assert/strict';
import { sendWebhook } from '../../../scripts/examples/send-webhook.mjs';

const url = 'https://example.invalid/api/webhooks/board/orders';
const options = { url, token: 'x'.repeat(43), eventId: 'order:452/paid', body: { amount: 1280 } };
const accepted = (duplicate = false) => Response.json({ runId: 'run-1', duplicate }, { status: 202 });
const rejected = (status, after) => new Response(null, { status, headers: after ? { 'Retry-After': after } : {} });

test('sender posts one stable JSON payload and event ID even if the first receipt is lost', async () => {
  const body = { items: ['車票'] };
  let attempts = 0;
  const result = await sendWebhook({ ...options, body, fetchImpl: async (address, init) => {
    attempts++;
    assert.equal(address, url);
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer ' + options.token);
    assert.equal(init.headers['Idempotency-Key'], options.eventId);
    assert.equal(init.headers['Content-Type'], 'application/json');
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(init.body), { items: ['車票'] });
    body.items.push('new');
    if (attempts === 1) throw Object.assign(Error('lost receipt'), { cause: { code: 'UND_ERR_SOCKET' } });
    if (attempts === 2) return rejected(503, '0');
    return accepted(true);
  } });
  assert.equal(attempts, 3);
  assert.deepEqual(result, { runId: 'run-1', duplicate: true });
});

test('sender requires an event ID, a valid token, a bounded JSON body and a trusted URL', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return accepted(); };
  for (const eventId of ['', undefined, 'a b', 'a,b', '\n', 'a\tb', '訂單', 'a'.repeat(129)])
    await assert.rejects(sendWebhook({ ...options, eventId, fetchImpl }), /WEBHOOK_INVALID_EVENT_ID/);
  for (const address of ['http://example.invalid', 'http://localhost.example.invalid', 'https://user:secret@example.invalid',
    'file:///example', 'not a URL'])
    await assert.rejects(sendWebhook({ ...options, url: address, fetchImpl }), /WEBHOOK_INVALID_URL/);
  for (const body of [null, false, 123, 'invalid', { bad: 1n }, { a: '票'.repeat(43000) }])
    await assert.rejects(sendWebhook({ ...options, body, fetchImpl }), /WEBHOOK_INVALID_BODY/);
  await assert.rejects(sendWebhook({ ...options, token: '', fetchImpl }), /WEBHOOK_INVALID_TOKEN/);
  assert.equal(calls, 0);
  for (const host of ['127.0.0.1', '[::1]', 'localhost']) {
    assert.deepEqual(await sendWebhook({ ...options, eventId: 'x'.repeat(128), url: 'http://' + host + ':5173/hook', fetchImpl }),
      { runId: 'run-1', duplicate: false });
  }
});

test('sender rejects malformed receipts, permanent failures, redirects and long or invalid retry delays', async () => {
  for (const response of [
    rejected(200), rejected(301), rejected(400), rejected(401), rejected(409),
    rejected(429, '10'), rejected(503, 'invalid'), rejected(202), Response.json({ runId: ' ' }, { status: 202 }),
  ]) {
    let calls = 0;
    await assert.rejects(sendWebhook({ ...options, fetchImpl: async () => { calls++; return response; } }),
      { message: response.status === 202 ? 'WEBHOOK_INVALID_RESPONSE' : 'WEBHOOK_HTTP_' + response.status });
    assert.equal(calls, 1);
  }
  await assert.rejects(sendWebhook({ ...options, fetchImpl: async () => { throw Error(options.token + url); } }),
    { message: 'WEBHOOK_REQUEST_FAILED' });
});

test('sender stops after three attempts and cancellation interrupts backoff', async () => {
  let attempts = 0;
  const fetchImpl = async () => { attempts++; return rejected(429, '0'); };
  await assert.rejects(sendWebhook({ ...options, fetchImpl }), /WEBHOOK_HTTP_429/);
  assert.equal(attempts, 3);
  const controller = new AbortController();
  const pending = sendWebhook({ ...options, fetchImpl, signal: controller.signal });
  setTimeout(() => controller.abort(Error(options.token)), 10);
  await assert.rejects(pending, { message: 'WEBHOOK_CANCELLED' });
  await assert.rejects(sendWebhook({ ...options, fetchImpl, signal: controller.signal }), /WEBHOOK_CANCELLED/);
  assert.equal(attempts, 4);
});

test('sender bounds each attempt and retries timed out transport with the same event', async t => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const durations = [];
  t.mock.method(AbortSignal, 'timeout', ms => { durations.push(ms); return timeout(10); });
  let calls = 0;
  const result = await sendWebhook({ ...options, fetchImpl: async (_, { signal }) => {
    if (++calls === 2) return accepted();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 1000);
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
    });
  } });
  assert.equal(result.runId, 'run-1');
  assert.deepEqual(durations, [5000, 5000]);
});
