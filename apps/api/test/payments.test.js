import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { PaymentMemoryStore } from './helpers/paymentMemoryStore.js';
import { createOrder, createPayment } from '../src/payments/orders.js';
import { receiveNotification } from '../src/payments/notifications.js';
import { reconcileOne } from '../src/payments/reconciliation.js';
import { generateCheckMacValue } from '../src/payments/ecpay.js';
import { createPaymentHandler } from '../src/payments/routes.js';

const config = { environment: 'stage', merchantId: '3002607', hashKey: 'test-key', hashIv: 'test-iv',
  returnUrl: 'https://callback.example.com/api/payments/ecpay/notify', appOrigin: 'http://127.0.0.1:5173' };
const input = { productId: 'test-product-001', quantity: 1 };
const sign = params => ({ ...params, CheckMacValue: generateCheckMacValue(params, config) });
async function fixture() {
  const store = new PaymentMemoryStore();
  const order = await createOrder(store, config, 'user', input, randomUUID());
  const form = await createPayment(store, config, 'user', order.id);
  const attempt = await store.latestAttempt(order.id);
  const params = { MerchantID: '3002607', MerchantTradeNo: form.fields.MerchantTradeNo, TradeNo: '2412311225437371',
    TradeAmt: '100', RtnCode: '1', RtnMsg: '成功', SimulatePaid: '0', PaymentType: 'Credit_CreditCard' };
  const query = async () => sign({ ...params, TradeStatus: '1' });
  return { store, order, attempt, params, query };
}
test('後端計價，拒絕自訂金額、商品或數量', async () => {
  const store = new PaymentMemoryStore();
  for (const patch of [{ totalAmount: 1 }, { quantity: 2 }, { productId: 'unknown' }, { quantity: '1' }]) {
    await assert.rejects(createOrder(store, config, 'user', { ...input, ...patch }, randomUUID()));
  }
  assert.equal(store.data.orders.size, 0);
});
test('併發建單及點擊付款只建立一張訂單和一筆付款嘗試', async () => {
  const store = new PaymentMemoryStore();
  const key = randomUUID();
  const orders = await Promise.all(Array.from({ length: 10 }, () => createOrder(store, config, 'user', input, key)));
  assert.equal(new Set(orders.map(order => order.id)).size, 1);
  const forms = await Promise.all(Array.from({ length: 10 }, () => createPayment(store, config, 'user', orders[0].id)));
  assert.equal(new Set(forms.map(form => form.fields.MerchantTradeNo)).size, 1);
  assert.equal(store.data.jobs.size, 1);
  await assert.rejects(createPayment(store, config, 'other-user', orders[0].id), error => error.status === 404);
});
test('成功通知經查單才付款；併發重送及回應遺失都不會重複更新', async () => {
  const { store, order, params, query } = await fixture();
  const notifications = await Promise.all(Array.from({ length: 10 }, () => receiveNotification(store, config, sign(params))));
  assert.equal(notifications.filter(item => item.duplicate).length, 9);
  assert.equal((await store.orderById(order.id)).status, 'payment_confirming');
  assert.equal(store.data.notifications.size, 1);
  await Promise.all([reconcileOne(store, config, query), reconcileOne(store, config, query)]);
  const paid = await store.orderById(order.id);
  assert.equal(paid.status, 'paid');
  const paidAt = paid.paidAt.getTime();
  assert.equal((await receiveNotification(store, config, sign(params))).duplicate, true);
  await receiveNotification(store, config, sign({ ...params, RtnCode: '10100248' }));
  assert.equal((await store.orderById(order.id)).paidAt.getTime(), paidAt);
  assert.equal((await store.orderById(order.id)).status, 'paid');
  await assert.rejects(createPayment(store, config, 'user', order.id), error => error.status === 409);
});
test('驗簽、金額、特店、編號及綠界交易編號不符時不入帳', async () => {
  const { store, order, params } = await fixture();
  for (const patch of [{ TradeAmt: '1' }, { MerchantID: 'wrong' }, { MerchantTradeNo: 'unknown' }, { TradeAmt: '100x' }, { SimulatePaid: '9' }]) {
    await assert.rejects(receiveNotification(store, config, sign({ ...params, ...patch })));
  }
  await assert.rejects(receiveNotification(store, config, { ...sign(params), TradeAmt: '1' }));
  assert.equal((await store.orderById(order.id)).status, 'pending_payment');
  assert.equal(store.data.notifications.size, 0);
  await receiveNotification(store, config, sign(params));
  await assert.rejects(receiveNotification(store, config, sign({ ...params, TradeNo: 'different' })));
});
test('設定修正後拒絕重送使用舊金鑰或舊通知網址的付款表單', async () => {
  const { store, order } = await fixture();
  for (const patch of [{ hashKey: 'updated-test-key' }, { hashIv: 'updated-test-iv' },
    { returnUrl: 'https://new.example.com/api/payments/ecpay/notify' }]) {
    await assert.rejects(createPayment(store, { ...config, ...patch }, 'user', order.id), error => error.status === 409 && error.message.includes('舊設定'));
  }
  assert.equal(store.data.attempts.size, 1);
  const next = await createOrder(store, { ...config, hashKey: 'updated-test-key' }, 'user', input, randomUUID());
  const form = await createPayment(store, { ...config, hashKey: 'updated-test-key' }, 'user', next.id);
  assert.equal(form.orderId, next.id);
});
test('SimulatePaid 只留紀錄、不觸發付款成功', async () => {
  const { store, order, params } = await fixture();
  await receiveNotification(store, config, sign({ ...params, SimulatePaid: '1' }));
  assert.equal((await store.orderById(order.id)).status, 'pending_payment');
  assert.equal(await reconcileOne(store, config, () => { throw new Error('不應立即查單'); }), false);
});
test('付款失敗查單確認後允許新嘗試；待確認代碼不能當失敗', async () => {
  const { store, order, attempt, params } = await fixture();
  await receiveNotification(store, config, sign({ ...params, RtnCode: '10100248' }));
  await assert.rejects(createPayment(store, config, 'user', order.id));
  await reconcileOne(store, config, async () => sign({ ...params, TradeStatus: '0' }));
  assert.equal((await store.orderById(order.id)).status, 'payment_failed');
  const next = await createPayment(store, config, 'user', order.id);
  assert.notEqual(next.fields.MerchantTradeNo, attempt.merchantTradeNo);
  await receiveNotification(store, config, sign({ ...params, MerchantTradeNo: next.fields.MerchantTradeNo, TradeNo: 'another', RtnCode: '10300066' }));
  assert.equal((await store.orderById(order.id)).status, 'payment_confirming');
});
test('資料庫交易失敗會回滾，重送可恢復', async () => {
  const { store, order, params } = await fixture();
  const save = store.saveOrder;
  store.saveOrder = async () => { throw new Error('database unavailable'); };
  await assert.rejects(receiveNotification(store, config, sign(params)));
  assert.equal(store.data.notifications.size, 0);
  assert.equal((await store.orderById(order.id)).status, 'pending_payment');
  store.saveOrder = save;
  await receiveNotification(store, config, sign(params));
  assert.equal((await store.orderById(order.id)).status, 'payment_confirming');
});
test('通知漏接、查單失敗和工作租約過期後可恢復，查單金額不符不能付款', async () => {
  const { store, order, attempt, params, query } = await fixture();
  store.data.jobs.get(attempt.id).available_at = 0;
  await reconcileOne(store, config, async () => { throw new Error('timeout'); });
  assert.equal((await store.orderById(order.id)).status, 'pending_payment');
  Object.assign(store.data.jobs.get(attempt.id), { status: 'running', available_at: 0, lease_token: 'expired' });
  await reconcileOne(store, config, async () => sign({ ...params, TradeStatus: '1', TradeAmt: '200' }));
  assert.equal((await store.orderById(order.id)).status, 'pending_payment');
  store.data.jobs.get(attempt.id).available_at = 0;
  await reconcileOne(store, config, query);
  assert.equal((await store.orderById(order.id)).status, 'paid');
});
test('通知在查單中到達時，舊租約不能覆寫新工作', async () => {
  const { store, order, attempt, params, query } = await fixture();
  store.data.jobs.get(attempt.id).available_at = 0;
  await reconcileOne(store, config, async () => {
    await receiveNotification(store, config, sign(params));
    return sign({ ...params, TradeStatus: '0' });
  });
  assert.equal((await store.orderById(order.id)).status, 'payment_confirming');
  await reconcileOne(store, config, query);
  assert.equal((await store.orderById(order.id)).status, 'paid');
});
test('HTTP：通知精確回 1|OK；錯誤格式、來源、登入與訂單權限受到限制', async t => {
  const { store, order, params } = await fixture();
  const handler = createPaymentHandler({ store, config, authenticate: async (_pool, req) => req.headers.cookie === 'test=user' ? { id: 'user' } : null });
  const server = http.createServer(async (req, res) => {
    if (!await handler(req, res, new URL(req.url, 'http://localhost'))) { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = (body, type = 'application/x-www-form-urlencoded') => fetch(`${base}/api/payments/ecpay/notify`, { method: 'POST', headers: { 'Content-Type': type }, body });
  const notification = await send(new URLSearchParams(sign(params)));
  assert.equal(notification.status, 200); assert.equal(await notification.text(), '1|OK');
  assert.equal((await send('{}', 'application/json')).status, 415);
  assert.equal((await send('CheckMacValue=bad')).status, 400);
  assert.equal((await fetch(`${base}/api/orders/${order.id}`)).status, 401);
  const forbidden = await fetch(`${base}/api/orders`, { method: 'POST', headers: { Cookie: 'test=user', Origin: 'https://evil.example' } });
  assert.equal(forbidden.status, 403);
  const other = await fetch(`${base}/api/orders/${randomUUID()}`, { headers: { Cookie: 'test=user' } });
  assert.equal(other.status, 404);
});
