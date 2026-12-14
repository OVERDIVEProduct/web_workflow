import { createHash, timingSafeEqual } from 'node:crypto';
import { PaymentError } from './errors.js';

// 規格來源：references/Payment/全方位金流API技術文件.md；2026-12-09 即時核對
// https://developers.ecpay.com.tw/2866/、2878/、2890/、2902/。
export const ECPAY_CHECKOUT_URL = 'https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5';
const QUERY_URL = 'https://payment-stage.ecpay.com.tw/Cashier/QueryTradeInfo/V5';

export function readPaymentConfig(env = process.env) {
  if (env.ECPAY_ENABLED !== 'true') return null;
  if (env.ECPAY_ENV !== 'stage') throw new Error('目前金流僅支援 ECPAY_ENV=stage。');
  for (const key of ['ECPAY_MERCHANT_ID', 'ECPAY_HASH_KEY', 'ECPAY_HASH_IV', 'ECPAY_RETURN_URL', 'APP_PUBLIC_URL']) {
    if (!env[key] || /[<>\r\n]/.test(env[key])) throw new Error(`請設定後端環境變數 ${key}。`);
  }
  if (env.ECPAY_MERCHANT_ID !== '3002607') throw new Error('測試商品僅允許官方 AIO 測試 MerchantID。');
  for (const key of ['ECPAY_HASH_KEY', 'ECPAY_HASH_IV']) {
    if (!/^[A-Za-z0-9]{16}$/.test(env[key])) {
      throw new Error(`${key} 必須是 16 個英數字元，請填入官方 AIO 測試值，不包含欄位名稱或空白。`);
    }
  }
  const callback = new URL(env.ECPAY_RETURN_URL);
  const app = new URL(env.APP_PUBLIC_URL);
  if (callback.protocol !== 'https:' || callback.port || callback.username || callback.password || callback.search || callback.hash ||
      ['localhost', '127.0.0.1', '[::1]'].includes(callback.hostname) || !callback.hostname.includes('.') ||
      !callback.pathname.endsWith('/api/payments/ecpay/notify') || callback.href.length > 200) {
    throw new Error('ECPAY_RETURN_URL 必須是公開 HTTPS 443 的付款通知網址。');
  }
  if (!['http:', 'https:'].includes(app.protocol) || app.username || app.password || app.pathname !== '/' || app.search || app.hash) {
    throw new Error('APP_PUBLIC_URL 請填前端 origin，不含路徑、帳密或查詢參數。');
  }
  return Object.freeze({ environment: 'stage', merchantId: env.ECPAY_MERCHANT_ID,
    hashKey: env.ECPAY_HASH_KEY, hashIv: env.ECPAY_HASH_IV, returnUrl: callback.href, appOrigin: app.origin });
}

export function generateCheckMacValue(params, config) {
  const keys = Object.keys(params).filter(key => key !== 'CheckMacValue')
    .sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0);
  const raw = `HashKey=${config.hashKey}&${keys.map(key => `${key}=${params[key]}`).join('&')}&HashIV=${config.hashIv}`;
  const encoded = encodeURIComponent(raw).replace(/%20/g, '+').replace(/~/g, '%7e').replace(/'/g, '%27').toLowerCase()
    .replace(/%2d/g, '-').replace(/%5f/g, '_').replace(/%2e/g, '.')
    .replace(/%21/g, '!').replace(/%2a/g, '*').replace(/%28/g, '(').replace(/%29/g, ')');
  return createHash('sha256').update(encoded, 'utf8').digest('hex').toUpperCase();
}

export function verifyCheckMacValue(params, config) {
  if (typeof params.CheckMacValue !== 'string' || !/^[A-Fa-f0-9]{64}$/.test(params.CheckMacValue)) return false;
  return timingSafeEqual(Buffer.from(params.CheckMacValue.toUpperCase(), 'hex'), Buffer.from(generateCheckMacValue(params, config), 'hex'));
}

export function parseForm(body) {
  if (/%(?![a-fA-F0-9]{2})/.test(body)) throw new PaymentError(400, '通知編碼無效。');
  const params = Object.create(null);
  const seen = new Set();
  for (const [key, value] of new URLSearchParams(body)) {
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(key) || seen.has(key.toLowerCase()) || value.includes('\uFFFD') || Object.keys(params).length >= 100) {
      throw new PaymentError(400, '通知欄位重複或格式無效。');
    }
    seen.add(key.toLowerCase());
    params[key] = value;
  }
  return params;
}

export function positiveAmount(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,8}$/.test(value)) throw new PaymentError(400, '交易金額格式無效。');
  return Number(value);
}

export function taiwanTradeDate(date = new Date()) {
  return new Date(date.getTime() + 8 * 60 * 60_000).toISOString().slice(0, 19).replace(/-/g, '/').replace('T', ' ');
}

export function checkoutFields(order, attempt, config) {
  const params = { MerchantID: config.merchantId, MerchantTradeNo: attempt.merchantTradeNo,
    MerchantTradeDate: taiwanTradeDate(), PaymentType: 'aio', TotalAmount: String(order.totalAmount),
    TradeDesc: '測試訂單', ItemName: order.item.name, ReturnURL: config.returnUrl,
    ChoosePayment: 'Credit', EncryptType: '1', ClientBackURL: `${config.appOrigin}/orders/${order.id}` };
  return { ...params, CheckMacValue: generateCheckMacValue(params, config) };
}

export function validateTrade(params, attempt, config) {
  if (!verifyCheckMacValue(params, config)) throw new PaymentError(400, '付款資料檢查碼不符。');
  if (params.MerchantID !== config.merchantId || attempt.merchantId !== config.merchantId || attempt.environment !== config.environment ||
      params.MerchantTradeNo !== attempt.merchantTradeNo || positiveAmount(params.TradeAmt) !== attempt.amount ||
      !/^[A-Za-z0-9]{1,20}$/.test(params.TradeNo ?? '') || (attempt.tradeNo && params.TradeNo !== attempt.tradeNo)) {
    throw new PaymentError(400, '付款資料與訂單不符。');
  }
}

export async function queryTrade(attempt, config, fetchImpl = fetch) {
  const params = { MerchantID: config.merchantId, MerchantTradeNo: attempt.merchantTradeNo, TimeStamp: String(Math.floor(Date.now() / 1000)) };
  params.CheckMacValue = generateCheckMacValue(params, config);
  const response = await fetchImpl(QUERY_URL, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString() });
  if (!response.ok) {
    const error = new Error(`綠界查詢暫時失敗 (${response.status})`);
    error.retryAfterMs = response.status === 403 ? 30 * 60_000 : 10 * 60_000;
    throw error;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 32_768) throw new Error('綠界查詢回應超過大小限制。');
    chunks.push(chunk);
  }
  const body = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  const result = parseForm(body);
  validateTrade(result, attempt, config);
  return result;
}
