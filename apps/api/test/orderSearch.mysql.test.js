import test from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import { MysqlPaymentStore } from '../src/payments/store.js';

const port = Number(process.env.ORDER_SEARCH_MYSQL_TEST_PORT);
test('隔離 MySQL 實測商品搜尋、權限、字面特殊字元及分頁', { skip: !port }, async t => {
  // The test container listens only on loopback and uses a disposable password.
  const db = await mysql.createConnection({ host: '127.0.0.1', port, user: 'root', password: 'isolated-test-only', database: 'order_search_test', allowPublicKeyRetrieval: true });
  t.after(() => db.end());
  await db.query("CREATE TEMPORARY TABLE orders (id VARCHAR(36) PRIMARY KEY, user_account_id VARCHAR(36), environment VARCHAR(20), status VARCHAR(30), created_at DATETIME) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
  await db.query("CREATE TEMPORARY TABLE order_items (order_id VARCHAR(36) PRIMARY KEY, product_id VARCHAR(80), product_name VARCHAR(200), unit_price INT, quantity INT) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
  const rows = [
    ['1', 'buyer', 'stage', 'paid', 'template-mind-map', '舊版名稱'],
    ['2', 'buyer', 'stage', 'pending_payment', 'template-learning-map', '學習地圖'],
    ['3', 'buyer', 'stage', 'payment_confirming', 'template-journey-map', '使用者旅程圖'],
    ['4', 'buyer', 'stage', 'payment_failed', 'test-product-001', '綠界串接測試商品'],
    ['5', 'buyer', 'stage', 'paid', 'legacy', '舊商品 50%_='],
    ['6', 'other', 'stage', 'paid', 'template-mind-map', '心智圖'],
    ['7', 'buyer', 'production', 'paid', 'template-mind-map', '心智圖'],
  ];
  for (const [id, user, environment, status, product, name] of rows) {
    await db.execute('INSERT INTO orders VALUES (?, ?, ?, ?, NOW())', [id, user, environment, status]);
    await db.execute('INSERT INTO order_items VALUES (?, ?, ?, 100, 1)', [id, product, name]);
  }
  const store = new MysqlPaymentStore(db);
  const find = (search, status = '', page = 1, pageSize = 10) => store.listOrders('buyer', 'stage', { search, status, page, pageSize });
  assert.deepEqual((await find('mInD')).orders.map(o => o.id), ['1']);
  const maps = await find('map', '', 2, 2);
  assert.equal(maps.total, 3); assert.equal(maps.totalPages, 2); assert.equal(maps.orders.length, 1);
  for (const [keyword, status] of [['心智', 'paid'], ['learn', 'pending_payment'], ['旅程', 'payment_confirming'], ['ECPAY', 'payment_failed']]) {
    assert.equal((await find(keyword, status)).total, 1);
  }
  assert.equal((await find('mind', 'payment_failed')).total, 0);
  assert.equal((await find('50%_=')).total, 1);
  assert.equal((await find('%')).total, 1);
  assert.equal((await find('舊商品')).total, 1);
  assert.equal((await find('5')).total, 1);
  assert.equal((await find('')).total, 5);
  assert.equal((await find('無此商品')).total, 0);
});
