import { t, type TranslationKey } from '../preferences/translations.ts';
import type { UserPreferences } from '../preferences/preferences';
import type { PaymentOrder } from './api/paymentApi';
import { requestFailureKey } from '../errors/requestFailure.ts';

type Language = UserPreferences['language'];

export const orderStatusKeys: Record<PaymentOrder['status'], TranslationKey> = {
  pending_payment: 'orderPending', payment_confirming: 'orderConfirming', paid: 'orderPaid', payment_failed: 'orderFailed',
};

const productKeys = new Map<string, TranslationKey>([
  ['template-mind-map', 'boardModeMindMap'],
  ['template-learning-map', 'editorLearningMap'],
  ['template-journey-map', 'editorUserJourneyMap'],
  ['test-product-001', 'paymentProduct'],
]);

export function productName(language: Language, id: string, original: string) {
  const key = productKeys.get(id);
  return key ? t(language, key) : original;
}

// The API provides a Chinese message without a stable error code.
// Match only known messages, keeping the original error intact.
const errorKeys: TranslationKey[] = [
  'paymentLogin',
  'paymentUnavailable',
  'paymentUrl',
  'paymentAlreadyPaid',
  'paymentUnlocked',
  'paymentOwned',
  'paymentChecking',
  'paymentPrevious',
  'paymentOld',
  'paymentDuplicate',
  'paymentKey',
  'paymentInvalidPage',
  'paymentInvalidStatus',
  'paymentSearchLimit',
  'paymentInvalidItem',
  'paymentPrice',
  'paymentService',
  'paymentNotEnabled',
  'paymentUnsupported',
  'paymentSize',
  'paymentEncoding',
  'paymentJson',
  'paymentInvalidJson',
];

export function paymentErrorKey(reason: unknown, status: number, fallback: TranslationKey): TranslationKey {
  if (status === 401) return 'paymentLogin';
  if (status === 404) return 'orderMissing';
  if (status === 403 || status === 410 || status === 429 || status >= 500) return requestFailureKey({ status });
  if ((reason as Error)?.name === 'TimeoutError') return 'requestTimeout';
  const key = reason instanceof Error && errorKeys.find(key => t('zh-TW', key) === reason.message);
  if (key) return key;
  if (status === 409) return 'paymentConflict';
  if (reason instanceof TypeError && (fallback === 'ordersLoadError' || fallback === 'orderLoadError')) {
    return 'ordersNetwork';
  }
  return fallback;
}

export function orderMoney(language: Language, amount: number, currency: string) {
  try { return new Intl.NumberFormat(language, { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount); }
  catch { return `${amount.toLocaleString(language)} ${currency}`; }
}
export function orderDate(language: Language, value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return '—';
  return new Intl.DateTimeFormat(language, { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value));
}
export function orderLoginUrl(returnTo: string) {
  return `/login?${new URLSearchParams({ returnTo })}`;
}
export function safeOrderReturn(value: string | null) {
  return value && value.length <= 2000 && /^\/orders(?:\/[a-f0-9-]{36})?(?:\?[^#]*)?$/i.test(value) ? value : null;
}
