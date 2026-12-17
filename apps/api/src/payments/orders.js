import { randomBytes, randomUUID } from 'node:crypto';
import { priceOrder, getTemplateProducts } from './catalog.js';
import { checkoutFields, ECPAY_CHECKOUT_URL, verifyCheckMacValue } from './ecpay.js';
import { PaymentError } from './errors.js';

export function ownedOrder(order, userId, config) {
  if (!order || order.userId !== userId || order.environment !== config.environment) throw new PaymentError(404, '找不到訂單。');
  return order;
}
export function publicOrder(order, attempt = null) {
  return { id: order.id, totalAmount: order.totalAmount, currency: order.currency, status: order.status,
    createdAt: order.createdAt ?? null, environment: order.environment,
    paidAt: order.paidAt ?? null, item: order.item,
    payment: attempt ? { merchantTradeNo: attempt.merchantTradeNo, status: attempt.status, rtnCode: attempt.rtnCode ?? null } : null };
}
export function orderListQuery(params) {
  const page = params.get('page') ?? '1';
  const status = params.get('status') ?? '';
  const search = (params.get('q') ?? '').trim();
  if (!/^[1-9]\d{0,5}$/.test(page)) throw new PaymentError(400, '訂單頁碼格式無效。');
  if (!['', 'pending_payment', 'payment_confirming', 'paid', 'payment_failed'].includes(status)) {
    throw new PaymentError(400, '訂單狀態格式無效。');
  }
  if (search.length > 120) throw new PaymentError(400, '搜尋內容最多 120 個字元。');
  return { page: Number(page), pageSize: 10, search, status };
}
export async function createOrder(store, config, userId, input, key) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9-]{16,80}$/.test(key)) throw new PaymentError(400, '請提供有效的 Idempotency-Key。');
  const item = priceOrder(input);
  const existing = await store.orderByRequest(userId, key);
  if (existing) {
    if (existing.item.productId !== item.productId) throw new PaymentError(409, '同一請求編號不可用於不同商品。');
    return publicOrder(ownedOrder(existing, userId, config));
  }
  const template = getTemplateProducts().find(product => product.id === item.productId);
  if (template && (await store.unlockedTemplates(userId, config.environment)).includes(template.templateId)) {
    throw new PaymentError(409, '此範本已解鎖，請重新確認權限。');
  }
  const order = { id: randomUUID(), userId, totalAmount: item.totalAmount, currency: 'TWD', environment: config.environment, status: 'pending_payment', item };
  try {
    await store.transaction(tx => tx.insertOrder(order, key));
    return publicOrder(order);
  } catch (error) {
    // 併發建單由資料庫唯一索引決定，只取回同一會員的原訂單。
    if (error.code !== 'ER_DUP_ENTRY') throw error;
    const duplicate = ownedOrder(await store.orderByRequest(userId, key), userId, config);
    if (duplicate.item.productId !== item.productId) throw new PaymentError(409, '同一請求編號不可用於不同商品。');
    return publicOrder(duplicate);
  }
}
export async function createPayment(store, config, userId, orderId) {
  return store.transaction(async tx => {
    const order = ownedOrder(await tx.orderById(orderId, true), userId, config);
    const template = getTemplateProducts().find(product => product.id === order.item.productId);
    if (template && (await tx.unlockedTemplates(userId, config.environment)).includes(template.templateId)) {
      throw new PaymentError(409, '此範本已解鎖，不需要再次付款。');
    }
    if (order.status === 'paid') throw new PaymentError(409, '訂單已付款。');
    let attempt = await tx.latestAttempt(order.id);
    if (attempt && (attempt.status === 'confirming' || attempt.status === 'paid')) throw new PaymentError(409, '付款結果確認中，請稍後查詢。');
    if (attempt?.status === 'failed') {
      const job = await tx.jobByAttempt(attempt.id);
      if (job?.status !== 'done') throw new PaymentError(409, '上次付款仍在確認中，暫時無法重新付款。');
      attempt = null;
    }
    if (!attempt) {
      attempt = { id: randomUUID(), orderId: order.id, environment: config.environment, merchantId: config.merchantId,
        merchantTradeNo: `OD${randomBytes(9).toString('hex')}`, amount: order.totalAmount, status: 'pending' };
      attempt.fields = checkoutFields(order, attempt, config);
      await tx.insertAttempt(attempt);
      order.status = 'pending_payment';
      await tx.saveOrder(order);
    }
    // 同一筆待付款嘗試重用已保存的簽章，不因連點額外建立交易。
    if (!verifyCheckMacValue(attempt.fields, config) || attempt.fields.ReturnURL !== config.returnUrl) {
      throw new PaymentError(409, '此訂單的付款資料使用舊設定，請返回測試入口建立新的訂單。');
    }
    return { orderId: order.id, action: ECPAY_CHECKOUT_URL, fields: attempt.fields };
  });
}
