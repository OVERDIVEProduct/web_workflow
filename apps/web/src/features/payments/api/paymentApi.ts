import { apiBaseUrl } from '../../profile/api/apiBase';
import { csrfAwareFetch as fetch } from '../../security/csrf';
import { retryAt } from '../../errors/requestFailure';

export type PaymentOrder = {
  id: string;
  totalAmount: number;
  currency: string;
  status: 'pending_payment' | 'payment_confirming' | 'paid' | 'payment_failed';
  paidAt: string | null;
  createdAt: string | null;
  environment: string;
  checkoutEnabled?: boolean;
  item: { productId: string; name: string; unitPrice: number; quantity: number };
  payment: { merchantTradeNo: string; status: string; rtnCode: string | null } | null;
};
export type PaymentCatalog = { enabled: false } | {
  enabled: true;
  environment: 'stage';
  product: { id: string; name: string; unitPrice: number; currency: string };
};
export class PaymentApiError extends Error {
  status: number;
  retryAt?: number;
  constructor(status: number, message: string, retryHeader: string | null = null) {
    super(message); this.status = status; this.retryAt = retryAt(retryHeader);
  }
}
async function request<T>(path: string, method = 'GET', body?: unknown, key?: string): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, { method, credentials: 'include', cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(key ? { 'Idempotency-Key': key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new PaymentApiError(response.status, result?.error ?? '付款服務暫時無法使用。', response.headers.get('Retry-After'));
  return result as T;
}
export const loadPaymentCatalog = () => request<PaymentCatalog>('/api/payments/catalog');
export type TemplateEntitlements = { accountId: string; environment: 'stage' | null; checkoutEnabled: boolean; unlocked: string[] };
export const loadTemplateEntitlements = () => request<TemplateEntitlements>('/api/templates/entitlements');
export const createTestOrder = (productId: string, key: string) => request<PaymentOrder>('/api/orders', 'POST', { productId, quantity: 1 }, key);
export const loadOrder = (id: string) => request<PaymentOrder>(`/api/orders/${encodeURIComponent(id)}`);
export type OrderList = { orders: PaymentOrder[]; page: number; pageSize: number; total: number; totalPages: number; environment: string; checkoutEnabled: boolean };
export const loadOrders = (params: { search: string; status: string; page: number }) => {
  const query = new URLSearchParams({ q: params.search, status: params.status, page: String(params.page) });
  return request<OrderList>(`/api/orders?${query}`);
};
export async function goToPayment(id: string) {
  const payment = await request<{ action: string; fields: Record<string, string> }>(`/api/orders/${encodeURIComponent(id)}/payments`, 'POST');
  if (payment.action !== 'https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5') throw new Error('付款網址無效。');
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = payment.action;
  form.acceptCharset = 'UTF-8';
  for (const [name, value] of Object.entries(payment.fields)) {
    const input = document.createElement('input');
    input.type = 'hidden'; input.name = name; input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
  form.remove();
}
