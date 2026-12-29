import { matchingProductIds } from './productSearch.js';

function orderRow(row) {
  return row && { id: row.id, userId: row.user_account_id, totalAmount: row.total_amount,
    currency: row.currency, environment: row.environment, status: row.status, paidAt: row.paid_at, createdAt: row.created_at,
    paidAttemptId: row.paid_attempt_id, item: { productId: row.product_id, name: row.product_name,
      unitPrice: row.unit_price, quantity: row.quantity } };
}
function attemptRow(row) {
  return row && { id: row.id, orderId: row.order_id, environment: row.environment, merchantId: row.merchant_id,
    merchantTradeNo: row.merchant_trade_no, tradeNo: row.trade_no, amount: row.amount, status: row.status,
    rtnCode: row.rtn_code, paymentType: row.payment_type,
    fields: typeof row.checkout_fields === 'string' ? JSON.parse(row.checkout_fields) : row.checkout_fields };
}

export class MysqlPaymentStore {
  constructor(pool, connection = null) { this.pool = pool; this.db = connection ?? pool; }
  async transaction(work) {
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const result = await work(new MysqlPaymentStore(this.pool, connection));
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally { connection.release(); }
  }
  async checkSchema() {
    for (const table of ['orders', 'order_items', 'payment_attempts', 'payment_notifications', 'payment_jobs']) {
      await this.db.query(`SELECT 1 FROM ${table} LIMIT 0`);
    }
  }
  async orderByRequest(userId, key) {
    const [rows] = await this.db.execute('SELECT id FROM orders WHERE user_account_id = ? AND idempotency_key = ?', [userId, key]);
    return rows[0] ? this.orderById(rows[0].id) : null;
  }
  async unlockedTemplates(userId, environment) {
    const [rows] = await this.db.execute(`SELECT DISTINCT i.product_id FROM orders o
      JOIN order_items i ON i.order_id = o.id
      WHERE o.user_account_id = ? AND o.environment = ? AND o.status = 'paid'`, [userId, environment]);
    return rows.map(row => row.product_id).filter(id => id.startsWith('template-')).map(id => id.slice(9));
  }
  async listOrders(userId, environment, { page, pageSize, search, status }) {
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 50) throw new TypeError('Invalid order pagination');
    const clauses = ['o.user_account_id = ?', 'o.environment = ?'];
    const values = [userId, environment];
    if (status) { clauses.push('o.status = ?'); values.push(status); }
    if (search) {
      // Escape LIKE wildcards as literals, in addition to binding SQL parameters.
      const pattern = `%${search.replace(/[=%_]/g, value => `=${value}`)}%`;
      const productIds = matchingProductIds(search);
      const productClause = productIds.length ? ` OR i.product_id IN (${productIds.map(() => '?').join(', ')})` : '';
      clauses.push(`(o.id LIKE ? ESCAPE '=' OR i.product_name LIKE ? ESCAPE '='${productClause})`);
      values.push(pattern, pattern);
      values.push(...productIds);
    }
    const from = `FROM orders o JOIN order_items i ON i.order_id = o.id WHERE ${clauses.join(' AND ')}`;
    const [counts] = await this.db.execute(`SELECT COUNT(*) AS total ${from}`, values);
    const total = Number(counts[0].total);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const actualPage = Math.min(page, totalPages);
    const offset = (actualPage - 1) * pageSize;
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 50) throw new TypeError('Invalid order pagination');
    const [rows] = await this.db.execute(`SELECT o.*, i.product_id, i.product_name, i.unit_price, i.quantity
      ${from} ORDER BY o.created_at DESC, o.id DESC LIMIT ${pageSize} OFFSET ${offset}`, values);
    return { orders: rows.map(orderRow), total, page: actualPage, pageSize, totalPages };
  }
  async orderById(id, lock = false) {
    const [rows] = await this.db.execute(`SELECT o.*, i.product_id, i.product_name, i.unit_price, i.quantity
      FROM orders o JOIN order_items i ON i.order_id = o.id WHERE o.id = ?${lock ? ' FOR UPDATE' : ''}`, [id]);
    return orderRow(rows[0]);
  }
  async insertOrder(order, key) {
    await this.db.execute(`INSERT INTO orders (id, user_account_id, idempotency_key, total_amount, environment) VALUES (?, ?, ?, ?, ?)`,
      [order.id, order.userId, key, order.totalAmount, order.environment]);
    await this.db.execute(`INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity) VALUES (?, ?, ?, ?, ?)`,
      [order.id, order.item.productId, order.item.name, order.item.unitPrice, order.item.quantity]);
  }
  async latestAttempt(orderId) {
    const [rows] = await this.db.execute('SELECT * FROM payment_attempts WHERE order_id = ? ORDER BY sequence DESC LIMIT 1', [orderId]);
    return attemptRow(rows[0]);
  }
  async attemptByTrade(config, tradeNo) {
    const [rows] = await this.db.execute(`SELECT * FROM payment_attempts WHERE environment = ? AND merchant_id = ? AND merchant_trade_no = ?`,
      [config.environment, config.merchantId, tradeNo]);
    return attemptRow(rows[0]);
  }
  async attemptById(id, lock = false) {
    const [rows] = await this.db.execute(`SELECT * FROM payment_attempts WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [id]);
    return attemptRow(rows[0]);
  }
  async insertAttempt(attempt) {
    await this.db.execute(`INSERT INTO payment_attempts
      (id, order_id, environment, merchant_id, merchant_trade_no, amount, checkout_fields) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [attempt.id, attempt.orderId, attempt.environment, attempt.merchantId, attempt.merchantTradeNo, attempt.amount, JSON.stringify(attempt.fields)]);
    // 即使瀏覽器未返回或通知漏接，也保留延遲查單工作。
    await this.db.execute('INSERT INTO payment_jobs (attempt_id, available_at) VALUES (?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE))', [attempt.id]);
  }
  async saveOrder(order) {
    await this.db.execute('UPDATE orders SET status = ?, paid_attempt_id = ?, paid_at = ? WHERE id = ?',
      [order.status, order.paidAttemptId ?? null, order.paidAt ?? null, order.id]);
  }
  async saveAttempt(attempt) {
    await this.db.execute('UPDATE payment_attempts SET status = ?, trade_no = ?, rtn_code = ?, payment_type = ? WHERE id = ?',
      [attempt.status, attempt.tradeNo ?? null, attempt.rtnCode ?? null, attempt.paymentType ?? null, attempt.id]);
  }
  async addNotification(fingerprint, attemptId, outcome, payload) {
    const [result] = await this.db.execute(`INSERT INTO payment_notifications (fingerprint, attempt_id, outcome, payload)
      VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE fingerprint = VALUES(fingerprint)`,
    [fingerprint, attemptId, outcome, JSON.stringify(payload)]);
    return result.affectedRows === 1;
  }
  async notificationExists(fingerprint) {
    const [rows] = await this.db.execute('SELECT id FROM payment_notifications WHERE fingerprint = ?', [fingerprint]);
    return rows.length > 0;
  }
  async wakeJob(attemptId) {
    await this.db.execute(`UPDATE payment_jobs SET status = 'pending', available_at = UTC_TIMESTAMP(), lease_token = NULL
      WHERE attempt_id = ?`, [attemptId]);
  }
  async jobByAttempt(attemptId, lock = false) {
    const [rows] = await this.db.execute(`SELECT * FROM payment_jobs WHERE attempt_id = ?${lock ? ' FOR UPDATE' : ''}`, [attemptId]);
    return rows[0];
  }
  async claimJob(token) {
    const [rows] = await this.db.query(`SELECT * FROM payment_jobs WHERE status IN ('pending', 'running')
      AND available_at <= UTC_TIMESTAMP() ORDER BY available_at LIMIT 1 FOR UPDATE SKIP LOCKED`);
    if (!rows[0]) return null;
    await this.db.execute(`UPDATE payment_jobs SET status = 'running', lease_token = ?, attempts = attempts + 1,
      available_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 60 SECOND) WHERE attempt_id = ?`, [token, rows[0].attempt_id]);
    return { ...rows[0], lease_token: token, attempts: rows[0].attempts + 1 };
  }
  async finishJob(job, status, delayMs = 0, error = null) {
    await this.db.execute(`UPDATE payment_jobs SET status = ?, available_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MICROSECOND), lease_token = NULL, last_error = ?
      WHERE attempt_id = ? AND lease_token = ?`,
    [status, delayMs * 1000, error, job.attempt_id, job.lease_token]);
  }
}
