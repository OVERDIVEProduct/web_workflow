import { createHash } from 'node:crypto';
import { validateTrade, verifyCheckMacValue } from './ecpay.js';
import { PaymentError } from './errors.js';

export async function receiveNotification(store, config, params) {
  if (!verifyCheckMacValue(params, config)) throw new PaymentError(400, '付款資料檢查碼不符。');
  if (!/^\d{1,10}$/.test(params.RtnCode ?? '') || !['0', '1'].includes(params.SimulatePaid)) {
    throw new PaymentError(400, '付款通知狀態格式無效。');
  }
  const found = await store.attemptByTrade(config, params.MerchantTradeNo);
  if (!found) throw new PaymentError(400, '付款通知訂單不存在。');
  const fingerprint = createHash('sha256').update(`${config.environment}:${params.CheckMacValue.toUpperCase()}`).digest('hex');
  return store.transaction(async tx => {
    const order = await tx.orderById(found.orderId, true);
    const attempt = await tx.attemptById(found.id, true);
    validateTrade(params, attempt, config);
    if (await tx.notificationExists(fingerprint)) return { duplicate: true };
    const simulated = params.SimulatePaid === '1';
    // 保存必要欄位，不保存卡號等額外個資；驗簽仍使用完整原始參數。
    const payload = Object.fromEntries(['MerchantID', 'MerchantTradeNo', 'TradeNo', 'TradeAmt', 'RtnCode', 'RtnMsg', 'SimulatePaid', 'PaymentDate', 'PaymentType']
      .filter(key => params[key] !== undefined).map(key => [key, params[key]]));
    await tx.addNotification(fingerprint, attempt.id, simulated ? 'simulated' : params.RtnCode === '1' ? 'success_received' : 'failure_received', payload);
    if (simulated) return { simulated: true };
    attempt.tradeNo = params.TradeNo;
    // 成功優先；舊失敗通知不得將成功或確認中的成功結果降級。
    if (attempt.status !== 'paid' && !(attempt.rtnCode === '1' && params.RtnCode !== '1')) {
      attempt.rtnCode = params.RtnCode;
      attempt.paymentType = params.PaymentType ?? null;
      attempt.status = params.RtnCode === '1' || params.RtnCode === '10300066' ? 'confirming' : 'failed';
    }
    await tx.saveAttempt(attempt);
    if (order.status !== 'paid') {
      order.status = 'payment_confirming';
      await tx.saveOrder(order);
    }
    if (attempt.status !== 'paid') await tx.wakeJob(attempt.id);
    return { accepted: true };
  });
}
