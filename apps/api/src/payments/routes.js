import { getAccountSession } from '../accountSessions.js';
import { getTestProduct, getTemplateProducts } from './catalog.js';
import { parseForm } from './ecpay.js';
import { PaymentError } from './errors.js';
import { receiveNotification } from './notifications.js';
import { createOrder, createPayment, ownedOrder, publicOrder, orderListQuery } from './orders.js';
import { createAllowedOrigins, isAllowedOrigin, protectMutationOrigin } from '../security/requestOrigin.js';

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new PaymentError(413, '請求資料超過大小限制。');
    chunks.push(chunk);
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)); }
  catch { throw new PaymentError(400, '請求編碼無效。'); }
}
function json(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}
function text(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

export function createPaymentHandler({ store, config, pool, authenticate = getAccountSession }) {
  return async (req, res, url) => {
    const path = url.pathname;
    const callback = path === '/api/payments/ecpay/notify';
    const orderMatch = path.match(/^\/api\/orders\/([a-f0-9-]{36})(\/payments)?$/);
    const entitlements = path === '/api/templates/entitlements';
    const readingOrder = req.method === 'GET' && (path === '/api/orders' || (orderMatch && !orderMatch[2]));
    if (!callback && !entitlements && path !== '/api/payments/catalog' && path !== '/api/orders' && !orderMatch) return false;
    try {
      if (!config && !entitlements && !readingOrder) {
        if (path === '/api/payments/catalog' && req.method === 'GET') json(res, 200, { enabled: false });
        else throw new PaymentError(503, '測試金流尚未啟用。');
        return true;
      }
      if (callback) {
        if (req.method !== 'POST') throw new PaymentError(405, '通知僅接受 POST。');
        if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
          throw new PaymentError(415, '付款通知需使用表單格式。');
        }
        await receiveNotification(store, config, parseForm(await readBody(req, 32_768)));
        text(res, 200, '1|OK');
        return true;
      }
      // 會員 API 僅允許已設定的前端來源；不沿用全站開發用的 CORS 萬用字元。
      const appOrigin = config?.appOrigin ?? res.getHeader('Access-Control-Allow-Origin') ?? process.env.APP_PUBLIC_URL;
      res.removeHeader('Access-Control-Allow-Origin');
      const origins = createAllowedOrigins([appOrigin]);
      if (protectMutationOrigin(req, res, path, origins)) return true;
      if (req.headers.origin !== undefined && !isAllowedOrigin(req, origins)) { json(res, 403, { code: 'CSRF_ORIGIN_DENIED' }); return true; }
      if (isAllowedOrigin(req, origins)) {
        res.setHeader('Access-Control-Allow-Origin', appOrigin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Vary', 'Origin');
      }
      const session = await authenticate(pool, req);
      if (!session) throw new PaymentError(401, readingOrder ? '請先登入後查看訂單。' : '請先登入後再進行付款。');
      const readEnvironment = config?.environment ?? 'stage';
      if (entitlements && req.method === 'GET') {
        const environment = config?.environment ?? (process.env.ECPAY_ENV === 'stage' ? 'stage' : null);
        json(res, 200, { accountId: session.id, environment,
          checkoutEnabled: Boolean(config), unlocked: environment ? await store.unlockedTemplates(session.id, environment) : [] });
      } else if (path === '/api/payments/catalog' && req.method === 'GET') {
        json(res, 200, { enabled: true, environment: 'stage', product: getTestProduct(), templates: getTemplateProducts() });
      } else if (path === '/api/orders' && req.method === 'GET') {
        const result = await store.listOrders(session.id, readEnvironment, orderListQuery(url.searchParams));
        json(res, 200, { ...result, environment: readEnvironment, checkoutEnabled: Boolean(config), orders: result.orders.map(order => publicOrder(order)) });
      } else if (path === '/api/orders' && req.method === 'POST') {
        if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new PaymentError(415, '建單需使用 JSON。');
        let input;
        try { input = JSON.parse(await readBody(req, 4096)); }
        catch (error) { if (error instanceof PaymentError) throw error; throw new PaymentError(400, '建單 JSON 格式無效。'); }
        json(res, 201, await createOrder(store, config, session.id, input, req.headers['idempotency-key']));
      } else if (orderMatch && !orderMatch[2] && req.method === 'GET') {
        const order = ownedOrder(await store.orderById(orderMatch[1]), session.id, { environment: readEnvironment });
        json(res, 200, { ...publicOrder(order, await store.latestAttempt(order.id)), checkoutEnabled: Boolean(config) });
      } else if (orderMatch?.[2] && req.method === 'POST') {
        json(res, 200, await createPayment(store, config, session.id, orderMatch[1]));
      } else throw new PaymentError(405, '不支援的訂單操作。');
    } catch (error) {
      const status = error instanceof PaymentError ? error.status : 500;
      if (status === 500) console.error('[payments]', error.code ?? error.name);
      if (callback) text(res, status, '0|Error');
      else json(res, status, { error: status === 500 ? '訂單服務暫時無法使用，請稍後重試。' : error.message });
    }
    return true;
  };
}
