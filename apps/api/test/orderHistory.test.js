import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { createPaymentHandler } from '../src/payments/routes.js';
import { MysqlPaymentStore } from '../src/payments/store.js';
import { orderListQuery } from '../src/payments/orders.js';
import { PaymentMemoryStore } from './helpers/paymentMemoryStore.js';
import { matchingProductIds } from '../src/payments/productSearch.js';

async function fixture(t, enabled = true) {
  const store = new PaymentMemoryStore();
  for (let index = 0; index < 24; index++) {
    const order = { id: randomUUID(), userId: index === 22 ? 'other' : 'buyer', environment: index === 23 ? 'production' : 'stage',
      status: index % 2 ? 'paid' : 'pending_payment', totalAmount: 500, currency: 'TWD',
      createdAt: new Date(Date.UTC(2026, 11, 1, index)), paidAt: index % 2 ? new Date(Date.UTC(2026, 11, 1, index, 5)) : null,
      item: { productId: index % 2 ? 'template-mind-map' : 'template-learning-map', name: index % 2 ? '心智圖' : '學習地圖', unitPrice: 500, quantity: 1 } };
    await store.insertOrder(order, randomUUID());
  }
  const config = enabled ? { environment: 'stage', appOrigin: 'http://127.0.0.1:5173' } : null;
  const handler = createPaymentHandler({ store, config, authenticate: async (_pool, req) =>
    req.headers.cookie ? { id: req.headers.cookie === 'test=other' ? 'other' : 'buyer' } : null });
  const server = http.createServer(async (req, res) => {
    if (!await handler(req, res, new URL(req.url, 'http://localhost'))) { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (query = '', cookie = 'test=buyer') => fetch(`${base}/api/orders${query}`, { headers: cookie ? { Cookie: cookie } : {} });
  return { store, get, base };
}

test('訂單清單驗證登入與本人隔離，依時間排序、每頁十筆並限制環境', async t => {
  const { get } = await fixture(t);
  assert.equal((await get('', null)).status, 401);
  const first = await (await get()).json();
  assert.equal(first.total, 22); assert.equal(first.orders.length, 10); assert.equal(first.totalPages, 3);
  assert.ok(first.orders.every(order => order.environment === 'stage' && !('userId' in order)));
  assert.ok(new Date(first.orders[0].createdAt) > new Date(first.orders[1].createdAt));
  const second = await (await get('?page=2')).json();
  assert.equal(second.orders.length, 10);
  assert.ok(second.orders.every(order => !first.orders.some(old => old.id === order.id)));
  const last = await (await get('?page=999')).json();
  assert.equal(last.page, 3); assert.equal(last.orders.length, 2);
  const other = await (await get('', 'test=other')).json();
  assert.equal(other.total, 1);
  assert.ok(!first.orders.some(order => order.id === other.orders[0].id));
});

test('搜尋、狀態篩選及空結果可搭配，訂單明細補上建立時間與環境', async t => {
  const { get } = await fixture(t);
  const paid = await (await get('?q=心智圖&status=paid')).json();
  assert.equal(paid.total, 11);
  assert.ok(paid.orders.every(order => order.status === 'paid' && order.item.name === '心智圖'));
  const exact = await (await get(`?q=${paid.orders[0].id}`)).json();
  assert.equal(exact.total, 1);
  const detail = await (await get(`/${paid.orders[0].id}`)).json();
  assert.ok(detail.createdAt); assert.equal(detail.environment, 'stage'); assert.equal(detail.checkoutEnabled, true);
  const empty = await (await get('?q=不存在的商品')).json();
  assert.equal(empty.total, 0); assert.deepEqual(empty.orders, []);
  assert.equal((await get(`/${paid.orders[0].id}`, 'test=other')).status, 404);
});

test('讀取訂單不依賴付款開關；停用時仍驗證本人且不能再次付款', async t => {
  const { get, base } = await fixture(t, false);
  assert.equal((await get('', null)).status, 401);
  const list = await (await get()).json();
  assert.equal(list.checkoutEnabled, false); assert.equal(list.total, 22);
  const detail = await (await get(`/${list.orders[0].id}`)).json();
  assert.equal(detail.checkoutEnabled, false);
  const pay = await fetch(`${base}/api/orders/${detail.id}/payments`, { method: 'POST', headers: { Cookie: 'test=buyer' } });
  assert.equal(pay.status, 503);
});

test('無效頁碼、狀態或過長搜尋字串回報 400，不執行清單查詢', async t => {
  const { get, store } = await fixture(t);
  store.listOrders = async () => { throw Error('must not query'); };
  for (const query of ['?page=0', '?page=-1', '?page=1.2', '?page=1000000', '?status=refunded', `?q=${'a'.repeat(121)}`]) {
    assert.equal((await get(query)).status, 400, query);
  }
  assert.deepEqual(orderListQuery(new URLSearchParams()), { page: 1, pageSize: 10, status: '', search: '' });
});

test('MySQL 清單查詢綁定帳號、環境與搜尋，LIKE 萬用字元不擴大查詢', async () => {
  const calls = [];
  const store = new MysqlPaymentStore({ execute: async (sql, values) => {
    calls.push({ sql, values }); return [calls.length === 1 ? [{ total: 26 }] : []];
  } });
  const query = { page: 99, pageSize: 10, status: 'paid', search: "50%_=' OR 1=1" };
  const result = await store.listOrders('buyer', 'stage', query);
  assert.equal(result.page, 3);
  for (const { sql, values } of calls) {
    assert.match(sql, /o\.user_account_id = \? AND o\.environment = \? AND o\.status = \?/);
    assert.ok(!sql.includes('OR 1=1')); assert.deepEqual(values.slice(0, 3), ['buyer', 'stage', 'paid']);
    assert.equal(values[3], "%50=%=_==' OR 1==1%"); assert.equal(values[4], values[3]);
  }
  assert.match(calls[1].sql, /ORDER BY o.created_at DESC, o.id DESC LIMIT 10 OFFSET 20/);
});

test('商品中英文全名、片段與大小寫可對應，空搜尋不展開全部商品', () => {
  const cases = [
    ['template-mind-map', '心智圖', '心智', 'Mind Map', 'mInD'],
    ['template-learning-map', '學習地圖', '學習', 'Learning Map', 'lEaRn'],
    ['template-journey-map', '使用者旅程圖', '旅程', 'User Journey Map', 'jOuRnEy'],
    ['test-product-001', '綠界串接測試商品', '串接測試', 'ECPay test product', 'eCpAy'],
  ];
  for (const [id, ...names] of cases) for (const name of names) assert.ok(matchingProductIds(name).includes(id), name);
  assert.deepEqual(matchingProductIds('MAP'), cases.slice(0, 3).map(item => item[0]));
  assert.deepEqual(matchingProductIds(''), []);
  assert.deepEqual(matchingProductIds('不存在'), []);
});

test('英文搜尋結合付款狀態、帳號、環境、分頁及歷史名稱', async t => {
  const { get, store } = await fixture(t);
  const query = value => `?q=${encodeURIComponent(value)}`;
  const result = await (await get(query('mAp'))).json();
  assert.equal(result.total, 22); assert.equal(result.totalPages, 3); assert.equal(result.orders.length, 10);
  const last = await (await get(query('MAP') + '&page=99')).json();
  assert.equal(last.page, 3); assert.equal(last.orders.length, 2);
  const paid = await (await get(query('mind') + '&status=paid')).json();
  assert.equal(paid.total, 11); assert.ok(paid.orders.every(order => order.status === 'paid'));
  assert.equal((await (await get(query('mind') + '&status=pending_payment')).json()).total, 0);
  assert.equal((await get(query('mind'), null)).status, 401);
  assert.equal((await (await get(query('mind'), 'test=other')).json()).total, 0);
  const historic = { id: randomUUID(), userId: 'buyer', environment: 'stage', status: 'payment_failed', totalAmount: 100, currency: 'TWD',
    item: { productId: 'old-product', name: '舊商品 50%_=', unitPrice: 100, quantity: 1 } };
  await store.insertOrder(historic, randomUUID());
  assert.equal((await (await get(query('舊商品'))).json()).total, 1);
  assert.equal((await (await get(query('50%_='))).json()).total, 1);
  assert.equal((await (await get(query(historic.id))).json()).total, 1);
  assert.equal((await (await get(query('不存在'))).json()).total, 0);
  assert.equal((await (await get('?q=%20%20')).json()).total, 23);
});

test('SQL 將多個商品 ID 參數化且與原始名稱及權限條件正確組合', async () => {
  const calls = [];
  const store = new MysqlPaymentStore({ execute: async (sql, values) => {
    calls.push({ sql, values: [...values] }); return [calls.length === 1 ? [{ total: 11 }] : []];
  } });
  const result = await store.listOrders('buyer', 'stage', { page: 2, pageSize: 10, status: 'paid', search: 'map' });
  assert.equal(result.total, 11); assert.equal(result.totalPages, 2);
  for (const { sql, values } of calls) {
    assert.match(sql, /o\.user_account_id = \? AND o\.environment = \? AND o\.status = \? AND \(o\.id LIKE \? ESCAPE '=' OR i\.product_name LIKE \? ESCAPE '=' OR i\.product_id IN \(\?, \?, \?\)\)/);
    assert.deepEqual(values, ['buyer', 'stage', 'paid', '%map%', '%map%', 'template-mind-map', 'template-learning-map', 'template-journey-map']);
  }
  assert.match(calls[1].sql, /LIMIT 10 OFFSET 10/);
});
