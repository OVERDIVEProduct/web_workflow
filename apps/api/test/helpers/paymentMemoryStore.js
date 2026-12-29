import { matchingProductIds } from '../../src/payments/productSearch.js';

// 交易序列化及回滾的測試替身；MySQL 的真實索引與鎖另由 payments-mysql.test.js 驗證。
export class PaymentMemoryStore {
  constructor() {
    this.data = { orders: new Map(), keys: new Map(), attempts: new Map(), notifications: new Map(), jobs: new Map() };
    this.queue = Promise.resolve();
  }
  async transaction(work) {
    const previous = this.queue;
    let unlock;
    this.queue = new Promise(resolve => { unlock = resolve; });
    await previous;
    const snapshot = structuredClone(this.data);
    try { return await work(this); }
    catch (error) { this.data = snapshot; throw error; }
    finally { unlock(); }
  }
  async orderByRequest(user, key) { return this.orderById(this.data.keys.get(`${user}:${key}`)); }
  async orderById(id) { return structuredClone(this.data.orders.get(id)); }
  async unlockedTemplates(userId, environment) {
    return [...new Set([...this.data.orders.values()].filter(order => order.userId === userId &&
      order.environment === environment && order.status === 'paid' && order.item.productId.startsWith('template-'))
      .map(order => order.item.productId.slice(9)))];
  }
  async insertOrder(order, key) {
    const index = `${order.userId}:${key}`;
    if (this.data.keys.has(index)) throw Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' });
    this.data.keys.set(index, order.id); this.data.orders.set(order.id, structuredClone({ createdAt: new Date(), ...order }));
  }
  async listOrders(userId, environment, { page, pageSize, search, status }) {
    const productIds = matchingProductIds(search);
    const rows = [...this.data.orders.values()].filter(order => order.userId === userId && order.environment === environment &&
      (!status || order.status === status) && (!search || order.id.includes(search) || order.item.name.includes(search) || productIds.includes(order.item.productId)))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt) || b.id.localeCompare(a.id));
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    const actualPage = Math.min(page, totalPages);
    return { orders: structuredClone(rows.slice((actualPage - 1) * pageSize, actualPage * pageSize)), total: rows.length, totalPages, page: actualPage, pageSize };
  }
  async latestAttempt(id) { return structuredClone([...this.data.attempts.values()].filter(attempt => attempt.orderId === id).at(-1)); }
  async attemptByTrade(config, number) {
    return structuredClone([...this.data.attempts.values()].find(attempt => attempt.merchantTradeNo === number &&
      attempt.environment === config.environment && attempt.merchantId === config.merchantId));
  }
  async attemptById(id) { return structuredClone(this.data.attempts.get(id)); }
  async insertAttempt(attempt) {
    this.data.attempts.set(attempt.id, structuredClone(attempt));
    this.data.jobs.set(attempt.id, { attempt_id: attempt.id, status: 'pending', attempts: 0, available_at: Date.now() + 600000, lease_token: null });
  }
  async saveOrder(order) { this.data.orders.set(order.id, structuredClone(order)); }
  async saveAttempt(attempt) { this.data.attempts.set(attempt.id, structuredClone(attempt)); }
  async notificationExists(key) { return this.data.notifications.has(key); }
  async addNotification(key, id, outcome, payload) { this.data.notifications.set(key, { id, outcome, payload }); }
  async wakeJob(id) { Object.assign(this.data.jobs.get(id), { status: 'pending', available_at: Date.now(), lease_token: null }); }
  async jobByAttempt(id) { return structuredClone(this.data.jobs.get(id)); }
  async claimJob(token) {
    const job = [...this.data.jobs.values()].find(item => ['pending', 'running'].includes(item.status) && item.available_at <= Date.now());
    if (!job) return null;
    Object.assign(job, { status: 'running', lease_token: token, attempts: job.attempts + 1, available_at: Date.now() + 60000 });
    return structuredClone(job);
  }
  async finishJob(job, status, delay = 0, error = null) {
    const current = this.data.jobs.get(job.attempt_id);
    if (current.lease_token === job.lease_token) Object.assign(current, { status, lease_token: null, available_at: Date.now() + delay, last_error: error });
  }
}
