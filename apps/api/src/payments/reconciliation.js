import { randomUUID } from 'node:crypto';
import { queryTrade, validateTrade } from './ecpay.js';

export async function reconcileOne(store, config, query = queryTrade) {
  const job = await store.transaction(tx => tx.claimJob(randomUUID()));
  if (!job) return false;
  const original = await store.attemptById(job.attempt_id);
  let result;
  try {
    result = await query(original, config);
    validateTrade(result, original, config);
  } catch (error) {
    await store.transaction(tx => tx.finishJob(job, job.attempts >= 12 ? 'review' : 'pending',
      error.retryAfterMs ?? 10 * 60_000, '查單失敗或驗證不符，等待補查。'));
    return true;
  }
  await store.transaction(async tx => {
    const order = await tx.orderById(original.orderId, true);
    const currentJob = await tx.jobByAttempt(original.id, true);
    // 若通知已更新工作或另一個程序接手，舊租約不可提交結果。
    if (currentJob.lease_token !== job.lease_token) return;
    const attempt = await tx.attemptById(original.id, true);
    validateTrade(result, attempt, config);
    if (result.TradeStatus === '1') {
      attempt.status = 'paid';
      attempt.tradeNo = result.TradeNo;
      if (order.status !== 'paid') {
        order.status = 'paid';
        order.paidAt = new Date();
        order.paidAttemptId = attempt.id;
        await tx.saveOrder(order);
      }
      await tx.saveAttempt(attempt);
      await tx.finishJob(job, 'done');
    } else if (result.TradeStatus === '10200095' || (result.TradeStatus === '0' && attempt.status === 'failed')) {
      attempt.status = 'failed';
      await tx.saveAttempt(attempt);
      const latest = await tx.latestAttempt(order.id);
      if (order.status !== 'paid' && latest?.id === attempt.id) {
        order.status = 'payment_failed';
        await tx.saveOrder(order);
      }
      await tx.finishJob(job, 'done');
    } else {
      // 未付款不等於失敗。超出自動補查次數後保留待確認供人工檢查。
      await tx.finishJob(job, job.attempts >= 12 ? 'review' : 'pending', 10 * 60_000, '付款結果尚未確認。');
    }
  });
  return true;
}

export function startReconciliation(store, config) {
  let stopping = false;
  let running = null;
  const tick = () => {
    if (running || stopping) return;
    running = reconcileOne(store, config).catch(error => console.error('[payments:reconcile]', error.code ?? error.name))
      .finally(() => { running = null; });
  };
  const timer = setInterval(tick, 5000);
  timer.unref();
  tick();
  return async () => { stopping = true; clearInterval(timer); await running; };
}
