import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createShop, destination, ordersFor } from './server.mjs';

const token = randomBytes(32).toString('base64url');
const config = url => ({ DEMO_SHOP_WEBHOOK_URL: url, DEMO_SHOP_WEBHOOK_TOKEN: 'Authorization: Bearer ' + token });
const order = { product: 'mouse', eventId: randomUUID(), quantity: 1 };
async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return 'http://127.0.0.1:' + server.address().port;
}

test('only an explicit local Webhook can receive orders', () => {
  assert.equal(destination({}), null);
  assert.equal(destination(config('http://localhost:3001/api/webhooks/board-1/shopping')).token, token);
  for (const url of ['https://example.org/api/webhooks/b/p', 'http://127.0.0.1:8080/admin',
    'http://localhost@other.test/api/webhooks/b/p', 'http://localhost/api/webhooks/b/p?token=secret',
    'http://user:pass@localhost/api/webhooks/b/p']) assert.throws(() => destination(config(url)));
  assert.throws(() => destination({ DEMO_SHOP_WEBHOOK_URL: 'http://localhost/api/webhooks/b/p' }));
});

test('server calculates amounts and stable batch IDs from the catalog', () => {
  for (const quantity of [0, -1, 1.5, 100, '1']) assert.equal(ordersFor({ ...order, quantity }), null);
  assert.equal(ordersFor({ ...order, product: 'unknown' }), null);
  assert.equal(ordersFor({ ...order, eventId: undefined }), null);
  assert.equal(ordersFor({ ...order, amount: 0 })[0].amount, 1290);
  assert.equal(ordersFor({ ...order, product: 'laptop', quantity: 2 })[0].amount, 89800);
  const batch = ordersFor({ ...order, product: 'batch' });
  assert.deepEqual(batch, ordersFor({ ...order, product: 'batch' }));
  assert.equal(new Set(batch.map(row => row.orderId)).size, 100);
  assert.equal(batch.filter(row => row.amount >= 30000).length, 12);
});

test('shop checks origin and size, keeps secrets private and rejects redirects', async t => {
  const requests = [];
  const receiver = await listen(t, createServer(async (req, res) => {
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    requests.push({ headers: req.headers, body: Buffer.concat(parts).toString('utf8') });
    if (requests.length === 1) res.writeHead(307, { Location: '/unexpected' }).end();
    else if (requests.length === 2) res.writeHead(503).end();
    else res.writeHead(202).end(JSON.stringify({ runId: randomUUID(), duplicate: true, ignored: token }));
  }));
  const webhook = receiver + '/api/webhooks/board-1/order';
  const origin = await listen(t, await createShop(config(webhook)));
  const post = (data, from = origin) => fetch(origin + '/orders', {
    method: 'POST', headers: { Origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  assert.deepEqual(await (await fetch(origin + '/settings')).json(), { configured: true });
  assert.equal((await fetch(origin + '/.env.local')).status, 404);
  assert.equal((await post(order, 'http://localhost:5197')).status, 403);
  assert.equal((await post('a'.repeat(1200))).status, 413);
  assert.equal((await post({ ...order, quantity: 0 })).status, 400);
  assert.equal(requests.length, 0);
  assert.equal((await post(order)).status, 502);
  assert.equal(requests.length, 1);
  const result = await post(order);
  assert.equal(result.status, 202);
  assert.deepEqual(await result.json(), { duplicate: true });
  assert.equal(requests.length, 3);
  for (const { headers, body } of requests) {
    assert.ok(headers.authorization === 'Bearer ' + token);
    assert.equal(headers['idempotency-key'], order.eventId);
    assert.deepEqual(JSON.parse(body), { orders: ordersFor(order) });
  }
});
