import type { PaymentOrder } from './api/paymentApi';

export const orderStatusLabels: Record<PaymentOrder['status'], string> = {
  pending_payment: '等待付款', payment_confirming: '付款確認中', paid: '付款成功', payment_failed: '付款失敗',
};
export function orderMoney(amount: number, currency: string) {
  try { return new Intl.NumberFormat('zh-TW', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount); }
  catch { return `${amount.toLocaleString('zh-TW')} ${currency}`; }
}
export function orderDate(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return '—';
  return new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value));
}
export function orderLoginUrl(returnTo: string) {
  return `/login?${new URLSearchParams({ returnTo })}`;
}
export function safeOrderReturn(value: string | null) {
  return value && value.length <= 2000 && /^\/orders(?:\/[a-f0-9-]{36})?(?:\?[^#]*)?$/i.test(value) ? value : null;
}
