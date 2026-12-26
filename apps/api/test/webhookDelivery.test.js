import test from 'node:test';
import assert from 'node:assert/strict';
import { admitWithRetry, deliveryKey, previousRun, rememberRun } from '../src/boardModules/webhookDelivery.js';
import { digest, checkWebhook } from '../src/boardModules/webhookInput.js';
import { activateTrigger, describeTrigger, editCredential, requestedPath } from '../src/boardModules/webhookSettings.js';
import { pauseTrigger, triggerState } from '../src/boardModules/triggerState.js';

test('old live records keep their public address and credential through activation changes', () => {
  const original = { id: 'legacy-path', tokenHash: digest('example'), userId: 'member',
    triggerId: 'trigger', type: 'webhookTrigger', method: 'GET', events: [] };
  const state = triggerState(original);
  const check = s => checkWebhook(s, original.id, original.tokenHash, 'GET');
  check(state);
  const paused = pauseTrigger(state);
  assert.throws(() => check(paused), { status: 404 });
  const oldVersion = paused.id;
  const issued = activateTrigger(paused, { path: original.id, method: 'GET', userId: 'member' });
  assert.notEqual(paused.id, oldVersion);
  assert.deepEqual(issued, {});
  check(paused);
  assert.equal(describeTrigger('board', paused).webhookPath, '/api/webhooks/board/legacy-path');
  assert.ok(!JSON.stringify(describeTrigger('board', paused)).includes(original.tokenHash));
  assert.equal(triggerState({}), undefined);
});

test('paths, credential names and count have enforced bounds', () => {
  for (const good of ['x', 'shop_orders-1', 'z'.repeat(64)]) assert.equal(requestedPath(good), good);
  for (const bad of ['a b', '_a', 'z-', 'a.b', 'ABC', 'a/b', '0'.repeat(65), false, {}])
    assert.throws(() => requestedPath(bad), { code: 'WEBHOOK_INVALID_PATH' });
  const state = { credentials: [] };
  const add = name => editCredential(state, { action: 'createCredential', name }, 'member');
  for (const invalid of [' ', 'x'.repeat(51), 'https://example.com', 'Bearer invalid'])
    assert.throws(() => add(invalid), { code: 'WEBHOOK_INVALID_CREDENTIAL' });
  for (let i = 0; i < 8; i++) add('Shop ' + i);
  assert.throws(() => add('One too many'), { code: 'WEBHOOK_CREDENTIAL_LIMIT' });
});

test('unkeyed requests run every time, keyed requests distinguish content and ignore key order', () => {
  const state = {};
  const event = { method: 'POST', query: { type: ['x', 'y'] }, body: { b: 1, a: { c: 2, d: 3 } } };
  const header = { 'idempotency-key': 'order-42' };
  const identity = deliveryKey(header, event);
  assert.equal(deliveryKey({}, event), undefined);
  for (const bad of ['', 'a,b', 'a b', 'x'.repeat(129)]) {
    assert.throws(() => deliveryKey({ 'x-event-id': bad }, event), { status: 400 });
  }
  rememberRun(state, undefined, 10, 'unkeyed');
  assert.deepEqual(state, {});
  rememberRun(state, identity, 10, 'run');
  const retry = deliveryKey({ 'x-event-id': 'order-42' }, { ...event, body: { a: { d: 3, c: 2 }, b: 1 } });
  assert.ok(!JSON.stringify(state).includes('order-42'));
  assert.equal(previousRun(state, retry, 11), 'run');
  const conflict = deliveryKey(header, { ...event, query: { type: ['y', 'x'] } });
  assert.throws(() => previousRun(state, conflict, 11), { status: 409, code: 'WEBHOOK_EVENT_CONFLICT' });
  assert.equal(previousRun(state, identity, 10 + 86_400_000), undefined);
  assert.equal(state.receipts.length, 0);
  for (let i = 0; i < 257; i++) rememberRun(state, { key: String(i) }, i, 'run-' + i);
  assert.equal(state.receipts.length, 256);
  assert.equal(state.receipts.at(-1).runId, 'run-1');
});

test('admission retries are bounded, transient-only and do not replay an ambiguous commit', async () => {
  const delays = [], errors = [];
  const retry = code => errors.push(code);
  const sleep = async ms => delays.push(ms);
  const fail = code => { throw Object.assign(Error('fixture'), { code }); };
  const id = await admitWithRetry(i => i === 0 ? fail('RUN_BUSY') : i === 1 ? fail('ER_LOCK_DEADLOCK') : 'accepted', retry, sleep);
  assert.equal(id, 'accepted');
  assert.deepEqual(delays, [100, 200]);
  assert.deepEqual(errors, ['RUN_BUSY', 'ER_LOCK_DEADLOCK']);
  for (const code of ['ER_LOCK_WAIT_TIMEOUT', 'WEBHOOK_UNAUTHORIZED', 'ECONNRESET']) {
    let count = 0;
    await assert.rejects(admitWithRetry(() => { count++; fail(code); }, retry, sleep), { code });
    assert.equal(count, code === 'ER_LOCK_WAIT_TIMEOUT' ? 3 : 1);
  }
});
