import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { createMysqlPoolOptions } from '../src/mysqlConfig.js';
import { MysqlPaymentStore } from '../src/payments/store.js';
import { createOrder, createPayment } from '../src/payments/orders.js';
import { receiveNotification } from '../src/payments/notifications.js';
import { reconcileOne } from '../src/payments/reconciliation.js';
import { generateCheckMacValue } from '../src/payments/ecpay.js';

const database = process.env.MYSQL_PAYMENT_TEST_DATABASE;
test('MySQL 實際交易、唯一索引、併發通知及程序重建後補查', { skip: !database }, async t => {
  // 僅使用專用測試資料庫；不對正式或既有業務資料庫執行測試 DDL。
  assert.match(database, /^overdrive_payment_test(?:_[a-z0-9]+)?$/);
  const pool = mysql.createPool({ ...createMysqlPoolOptions(), database });
  const userId = randomUUID();
  let inserted = false;
  t.after(async () => {
    try {
      if (!inserted) return;
      // 只清理本次測試 UUID 擁有的資料，保留資料庫及其他測試執行的資料。
      await pool.execute('DELETE n FROM payment_notifications n JOIN payment_attempts a ON a.id=n.attempt_id JOIN orders o ON o.id=a.order_id WHERE o.user_account_id=?', [userId]);
      await pool.execute('DELETE j FROM payment_jobs j JOIN payment_attempts a ON a.id=j.attempt_id JOIN orders o ON o.id=a.order_id WHERE o.user_account_id=?', [userId]);
      await pool.execute('DELETE a FROM payment_attempts a JOIN orders o ON o.id=a.order_id WHERE o.user_account_id=?', [userId]);
      await pool.execute('DELETE i FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.user_account_id=?', [userId]);
      await pool.execute('DELETE FROM orders WHERE user_account_id=?', [userId]);
      await pool.execute('DELETE FROM user_accounts WHERE id=?', [userId]);
    } finally { await pool.end(); }
  });
  await pool.query('CREATE TABLE IF NOT EXISTS user_accounts (id CHAR(36) NOT NULL PRIMARY KEY) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin');
  const sql = await readFile(new URL('../../../mysql/建立金流訂單資料表.sql', import.meta.url), 'utf8');
  for (const statement of sql.split(';').filter(value => value.trim())) await pool.query(statement);
  await pool.execute('INSERT INTO user_accounts (id) VALUES (?)', [userId]);
  inserted = true;
  const config = { environment: 'stage', merchantId: '3002607', hashKey: 'test-key', hashIv: 'test-iv',
    returnUrl: 'https://example.com/api/payments/ecpay/notify', appOrigin: 'http://127.0.0.1:5173' };
  const store = new MysqlPaymentStore(pool);
  await store.checkSchema();
  const key = randomUUID();
  const orders = await Promise.all(Array.from({ length: 6 }, () => createOrder(store, config, userId, { productId: 'test-product-001', quantity: 1 }, key)));
  assert.equal(new Set(orders.map(order => order.id)).size, 1);
  const order = orders[0];
  const forms = await Promise.all(Array.from({ length: 6 }, () => createPayment(store, config, userId, order.id)));
  assert.equal(new Set(forms.map(form => form.fields.MerchantTradeNo)).size, 1);
  const params = { MerchantID: '3002607', MerchantTradeNo: forms[0].fields.MerchantTradeNo,
    TradeNo: `T${randomUUID().replaceAll('-', '').slice(0, 18)}`, TradeAmt: '100', RtnCode: '1', SimulatePaid: '0' };
  const signed = { ...params, CheckMacValue: generateCheckMacValue(params, config) };
  const received = await Promise.all(Array.from({ length: 6 }, () => receiveNotification(store, config, signed)));
  assert.equal(received.filter(value => value.duplicate).length, 5);
  const restartedStore = new MysqlPaymentStore(pool);
  const response = { ...params, TradeStatus: '1' };
  await reconcileOne(restartedStore, config, async () => ({ ...response, CheckMacValue: generateCheckMacValue(response, config) }));
  const paid = await restartedStore.orderById(order.id);
  assert.equal(paid.status, 'paid');
  const stamp = paid.paidAt.getTime();
  await receiveNotification(restartedStore, config, signed);
  assert.equal((await restartedStore.orderById(order.id)).paidAt.getTime(), stamp);
});
