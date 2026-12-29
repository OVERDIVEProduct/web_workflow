import { productName, paymentErrorKey, orderMoney } from '../features/payments/orderPresentation';
import { usePreferences } from '../features/preferences/preferences';
import { t, type TranslationKey } from '../features/preferences/translations';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import PageTitle from '../components/ui/PageTitle';
import { ROUTES } from '../app/routes';
import { createTestOrder, loadPaymentCatalog, PaymentApiError, type PaymentCatalog } from '../features/payments/api/paymentApi';
import '../features/payments/payments.css';

const draftKey = 'overdrive:payment-test-request';
export default function PaymentTestPage() {
  const { language } = usePreferences();
  const [catalog, setCatalog] = useState<PaymentCatalog | null>(null);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const navigate = useNavigate();
  useEffect(() => {
    let active = true;
    loadPaymentCatalog().then(result => { if (active) setCatalog(result); }).catch(reason => {
      if (!active) return;
      setError(paymentErrorKey(reason, reason instanceof PaymentApiError ? reason.status : 0, 'paymentCatalogError'));
      setNeedsLogin(reason instanceof PaymentApiError && reason.status === 401);
    });
    return () => { active = false; };
  }, []);
  async function create() {
    if (!catalog?.enabled || submitting.current) return;
    submitting.current = true; setBusy(true); setError(null);
    try {
      const key = sessionStorage.getItem(draftKey) ?? crypto.randomUUID();
      sessionStorage.setItem(draftKey, key);
      const order = await createTestOrder(catalog.product.id, key);
      sessionStorage.removeItem(draftKey);
      navigate(ROUTES.order(order.id));
    } catch (reason) {
      setError(paymentErrorKey(reason, reason instanceof PaymentApiError ? reason.status : 0, 'paymentCreateError'));
      setNeedsLogin(reason instanceof PaymentApiError && reason.status === 401);
    } finally { submitting.current = false; setBusy(false); }
  }
  return <div className="page-container payment-page">
    <PageTitle title={t(language, 'pagePaymentTest')} />
    <section className="payment-card" aria-busy={busy}>
      <span className="payment-badge">{t(language, 'paymentStage')}</span>
      <h2>{t(language, 'paymentCreate')}</h2>
      <p>{t(language, 'paymentNotice')}</p>
      {!catalog && !error && <p role="status">{t(language, 'paymentLoading')}</p>}
      {catalog && !catalog.enabled && <p role="status">{t(language, 'paymentDisabled')}</p>}
      {catalog?.enabled && <>
        <dl className="payment-details">
          <div><dt>{t(language, 'orderProduct')}</dt><dd>{productName(language, catalog.product.id, catalog.product.name)}</dd></div>
          <div><dt>{t(language, 'shopQuantity')}</dt><dd>1</dd></div>
          <div><dt>{t(language, 'orderAmount')}</dt><dd>{orderMoney(language, catalog.product.unitPrice, catalog.product.currency)}</dd></div>
        </dl>
        <p className="payment-hint">{t(language, 'paymentNext')}</p>
      </>}
      {error && <p role="alert" className="payment-error">{t(language, error)}</p>}
      <div className="payment-actions">
        <button type="button" className="payment-primary" disabled={!catalog?.enabled || busy} onClick={create}>{busy ? t(language, 'unlockBusy') : t(language, 'paymentCreate')}</button>
        {needsLogin && <Link to={ROUTES.login}>{t(language, 'goToLogin')}</Link>}
        <Link to={ROUTES.settings}>{t(language, 'orderBackSettings')}</Link>
      </div>
    </section>
  </div>;
}
