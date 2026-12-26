import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { changesAutomation } from '../src/boardModules/triggerState.js';
import { checkWebhook, digest, readWebhookEvent, webhookCredential } from '../src/boardModules/webhookInput.js';

const workflow = {
  nodes: [
    { id: 'start', type: 'webhookTrigger', position: { x: 0, y: 0 }, data: { config: { method: 'POST' } } },
    { id: 'end', type: 'output', position: { x: 200, y: 0 }, data: {} },
  ],
  edges: [{ id: 'edge-1', source: 'start', target: 'end', sourceHandle: 'main' }],
};

test('moving nodes or the viewport preserves activation, changing execution requires reactivation', () => {
  const moved = structuredClone(workflow);
  moved.nodes[0].position.x = 100;
  moved.viewport = { x: 20, y: 50, zoom: 2 };
  assert.equal(changesAutomation(workflow, moved), false);

  // The worker sorts outgoing branches by edge ID, even if endpoints are unchanged.
  const rewired = structuredClone(workflow);
  rewired.edges[0].id = 'edge-2';
  assert.equal(changesAutomation(workflow, rewired), true);
  const configured = structuredClone(workflow);
  configured.nodes[0].data.config.method = 'GET';
  assert.equal(changesAutomation(workflow, configured), true);
  const pinned = structuredClone(workflow);
  pinned.nodes[0].data.pinnedData = { version: 1, outputItemsByPort: { main: [{ json: { value: 1 } }] } };
  assert.equal(changesAutomation(workflow, pinned), true);
  assert.equal(changesAutomation(pinned, workflow), true);
});

test('replacing a webhook with a manual start revokes the old activation', () => {
  const manual = structuredClone(workflow);
  manual.nodes[0].type = 'manualTrigger';
  manual.nodes[0].data.config = {};
  assert.equal(changesAutomation(workflow, manual), true);
  assert.equal(changesAutomation(manual, workflow), false);
});

test('webhook requires a valid bearer credential, active URL and configured method', () => {
  const token = 'a'.repeat(41) + '-_';
  const state = { id: 'active', method: 'POST', tokenHash: digest(token) };
  const hash = webhookCredential({ authorization: 'bearer ' + token });
  assert.equal(hash, state.tokenHash);
  assert.doesNotThrow(() => checkWebhook(state, state.id, hash, 'POST'));
  const unauthorized = { status: 401, code: 'WEBHOOK_UNAUTHORIZED' };
  for (const authorization of [undefined, 'Basic ' + token, 'Bearer ' + token.slice(1), 'Bearer ' + token + '=']) {
    assert.throws(() => webhookCredential({ authorization }), unauthorized);
  }
  assert.throws(() => checkWebhook(state, state.id, digest('wrong'), 'POST'), unauthorized);
  assert.throws(() => checkWebhook(state, state.id, hash, 'GET'), { status: 405, code: 'WEBHOOK_METHOD' });
  const disabled = { status: 404, code: 'WEBHOOK_DISABLED' };
  assert.throws(() => checkWebhook(undefined, state.id, hash, 'POST'), disabled);
  assert.throws(() => checkWebhook(state, 'expired', hash, 'POST'), disabled);
});

function event({ method = 'POST', raw = '{}', headers = {}, query = '' } = {}) {
  const request = Readable.from([Buffer.from(raw)]);
  request.method = method;
  request.headers = { 'content-type': 'application/json; charset=utf-8', ...headers };
  return readWebhookEvent(request, new URL('https://example.test/?' + query));
}

test('webhook preserves JSON and repeated query values, removing private fields and proxy metadata', async () => {
  const body = [{ district: '大安區', bikes: 2 }];
  const result = await event({
    raw: JSON.stringify(body),
    headers: {
      authorization: 'private', cookie: 'private', 'x-api-key': 'private', 'x-signature': 'private',
      'x-forwarded-for': 'private', 'x-real-ip': 'private', 'x-auth-user': 'private',
      'x-event': 'station', accept: 'application/json',
    },
    query: 'tag=a&tag=b&tag=c&area=大安區&api_key=private&accessToken=private&Password=private' +
      '&secret=private&session=private&__proto__=bad&constructor=bad&prototype=bad',
  });
  assert.deepEqual(result.body, body);
  assert.deepEqual({ ...result.query }, { tag: ['a', 'b', 'c'], area: '大安區' });
  assert.deepEqual(result.headers, {
    'content-type': 'application/json; charset=utf-8', 'x-event': 'station', accept: 'application/json',
  });
  assert.equal(result.method, 'POST');
  assert.equal(new Date(result.receivedAt).toISOString(), result.receivedAt);
});

const invalidBody = { status: 400, code: 'WEBHOOK_INVALID_BODY' };
test('webhook rejects unsafe keys inside nested arrays and objects beyond depth 32', async () => {
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const raw = JSON.stringify({ items: [{ [key]: {} }] });
    await assert.rejects(event({ raw }), invalidBody);
  }
  const atLimit = '['.repeat(32) + '{}' + ']'.repeat(32);
  assert.deepEqual((await event({ raw: atLimit })).body, JSON.parse(atLimit));
  await assert.rejects(event({ raw: '[' + atLimit + ']' }), invalidBody);
});

test('webhook distinguishes unsupported media, malformed JSON, invalid values and oversized bodies', async () => {
  await assert.rejects(event({ headers: { 'content-type': 'text/plain' } }), { status: 415, code: 'WEBHOOK_JSON_REQUIRED' });
  for (const raw of ['', '{', Buffer.from([0xff])]) await assert.rejects(event({ raw }), { status: 400, message: 'Invalid JSON' });
  for (const raw of ['null', 'true', '42', '"text"']) await assert.rejects(event({ raw }), invalidBody);
  const raw = JSON.stringify({ text: '車'.repeat(43_000) });
  await assert.rejects(event({ raw }), { status: 413, code: 'REQUEST_TOO_LARGE' });
});

test('GET webhook has no body and rejects both fixed-length and chunked bodies', async () => {
  assert.equal((await event({ method: 'GET', raw: '' })).body, null);
  for (const headers of [{ 'content-length': '2' }, { 'transfer-encoding': 'chunked' }]) {
    await assert.rejects(event({ method: 'GET', headers }), invalidBody);
  }
});
