import { usePreferences } from '../features/preferences/preferences';
import { t, type TranslationKey } from '../features/preferences/translations';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import PageTitle from '../components/ui/PageTitle';
import { ROUTES } from '../app/routes';
import { goToPayment, loadOrder, PaymentApiError, type PaymentOrder } from '../features/payments/api/paymentApi';
import { useTemplateAccess } from '../features/payments/useTemplateAccess';
import { useOnlineStatus } from '../features/payments/useOnlineStatus';
import { productName, paymentErrorKey, orderStatusKeys, orderMoney, orderDate, orderLoginUrl } from '../features/payments/orderPresentation';
import CopyOrderButton from '../features/payments/CopyOrderButton';
import { paidTemplates } from '../../../../packages/shared/src/templateAccess.js';
import { boardTemplates, templatePreview } from '../features/workflow/templates/catalog';
import { TemplateThumbnail } from '../features/workflow/templates/TemplateCards';
import '../features/payments/payments.css';
import { ResourcePageFailure } from '../features/errors/ResourceRouteGuard';

export default function OrderPage() {
  const { language } = usePreferences();
  const { id = '' } = useParams();
  const [order, setOrder] = useState<PaymentOrder | null>(null);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [missing, setMissing] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const submitting = useRef(false);
  const online = useOnlineStatus();
  const access = useTemplateAccess();
  const template = paidTemplates.find(item => item.productId === order?.item.productId);
  const source = boardTemplates.find(item => item.id === template?.id);
  const preview = source && templatePreview(source, language);
  const unlocked = Boolean(template && access.unlocked.includes(template.id));
  let storedReturn: string | null = null;
  try { storedReturn = sessionStorage.getItem(`overdrive:order-return:${id}`); } catch { /* storage unavailable */ }
  const returnTo = storedReturn && /^\/workflows(?:\/[^/?#]+)?$/.test(storedReturn) ? storedReturn : ROUTES.workflows;
  useEffect(() => {
    if (order?.status === 'paid' && template) {
      void access.refresh();
      try {
        sessionStorage.removeItem(`overdrive:template-order:${access.account}:${template.id}`);
        sessionStorage.removeItem(`overdrive:template-order:${access.account}:${template.id}:request`);
      } catch { /* verified payment remains valid */ }
    }
  }, [id, order?.status, template?.id, access.account, access.refresh]);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setOrder(null); setError(null); setNeedsLogin(false); setMissing(false); setForbidden(false);
    if (!online) { setLoading(false); return; }
    setLoading(true);
    async function refresh() {
      try {
        const next = await loadOrder(id);
        if (!active) return;
        setOrder(next); setError(null); setLoading(false);
        if (next.status !== 'paid' && next.status !== 'payment_failed') timer = setTimeout(refresh, 5000);
      } catch (reason) {
        if (!active) return;
        const status = reason instanceof PaymentApiError ? reason.status : 0;
        if ([401, 403, 404].includes(status)) setOrder(null);
        setNeedsLogin(status === 401); setMissing(status === 404); setForbidden(status === 403);
        setError(status === 401 ? 'orderLoginHint' : status === 404 ? 'orderMissing'
          : paymentErrorKey(reason, status, 'orderLoadError'));
        setLoading(false);
      }
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [id, attempt, online]);
  async function pay() {
    if (submitting.current || !online || unlocked) return;
    submitting.current = true; setBusy(true); setError(null);
    try { await goToPayment(id); }
    catch (reason) {
      setError(paymentErrorKey(reason, reason instanceof PaymentApiError ? reason.status : 0, 'paymentOpenError'));
      if (reason instanceof PaymentApiError && reason.status === 401) { setOrder(null); setNeedsLogin(true); }
      if (reason instanceof PaymentApiError && reason.status === 404) { setOrder(null); setMissing(true); }
      if (reason instanceof PaymentApiError && reason.status === 403) { setOrder(null); setForbidden(true); }
    } finally { submitting.current = false; setBusy(false); }
  }
  if (missing) return <ResourcePageFailure status={404} />;
  if (forbidden) return <ResourcePageFailure status={403} />;
  if (needsLogin) return <ResourcePageFailure status={401} />;
  return <div className="page-container payment-page">
    <PageTitle title={t(language, 'orderDetails')} back={<Link to={ROUTES.orders}>{t(language, 'orderBack')}</Link>} />
    <section className="payment-card order-detail-card" aria-busy={busy || loading}>
      {!online && <p role="status">{t(language, 'ordersOffline')}</p>}
      {online && loading && <p role="status">{t(language, 'ordersLoading')}</p>}
      {order && <>
        <div className="order-detail-heading"><h2>{productName(language, order.item.productId, order.item.name)}</h2>
          <span className="order-status" data-status={order.status} role="status">{t(language, orderStatusKeys[order.status])}</span></div>
        {order.environment === 'stage' && <span className="payment-badge">{t(language, 'orderStage')}</span>}
        <div className={preview ? 'order-product-summary' : undefined}>
          {preview && <div className="order-product-preview" role="img" aria-label={t(language, 'orderPreview', { name: preview.name })}><TemplateThumbnail template={preview} /></div>}
          <dl className="payment-details">
            <div><dt>{t(language, 'orderProduct')}</dt><dd>{productName(language, order.item.productId, order.item.name)}</dd></div>
            <div><dt>{t(language, 'shopQuantity')}</dt><dd>{order.item.quantity}</dd></div>
            <div><dt>{t(language, 'shopTotal')}</dt><dd>{orderMoney(language, order.totalAmount, order.currency)}</dd></div>
            {template && <><div><dt>{t(language, 'orderLicense')}</dt><dd>{t(language, 'unlockPersonal')}</dd></div><div><dt>{t(language, 'orderDuration')}</dt><dd>{t(language, 'unlockLifetime')}</dd></div></>}
          </dl>
        </div>
        <dl className="payment-details">
          <div><dt>{t(language, 'shopOrderId')}</dt><dd className="order-full-id">{order.id}<CopyOrderButton key={order.id} id={order.id} /></dd></div>
          <div><dt>{t(language, 'orderCreated')}</dt><dd>{orderDate(language, order.createdAt)}</dd></div>
          <div><dt>{t(language, 'orderPaidAt')}</dt><dd>{orderDate(language, order.paidAt)}</dd></div>
          <div><dt>{t(language, 'orderTrade')}</dt><dd>{order.payment?.merchantTradeNo ?? t(language, 'orderNoTrade')}</dd></div>
          {template && <div><dt>{t(language, 'orderAccess')}</dt><dd>{unlocked ? t(language, 'editorUnlocked') : access.status === 'error' ? t(language, 'orderAccessError')
            : access.status === 'loading' || order.status === 'paid' ? t(language, 'orderVerifying') : t(language, 'orderLocked')}</dd></div>}
        </dl>
        {order.status === 'payment_confirming' && <p className="payment-hint">{t(language, 'orderConfirmHint')}</p>}
        {order.status === 'paid' && <p>{template ? unlocked ? t(language, 'orderReady') : t(language, 'orderVerifyHint')
          : t(language, 'orderTestPaid')}</p>}
        {order.status === 'payment_failed' && <p>{t(language, 'orderFailure', { code: order.payment?.rtnCode ?? t(language, 'orderIncomplete') })}</p>}
        {order.status === 'pending_payment' && <p className="payment-hint">{t(language, 'orderPendingHint')}</p>}
        {unlocked && order.status !== 'paid' && <p className="payment-hint">{t(language, 'orderOwned')}</p>}
        {order.checkoutEnabled === false && ['pending_payment', 'payment_failed'].includes(order.status) && <p className="payment-hint">{t(language, 'orderDisabled')}</p>}
      </>}
      {online && error && <p role="alert" className="payment-error">{t(language, error)}</p>}
      <div className="payment-actions">
        {order && ['pending_payment', 'payment_failed'].includes(order.status) && !unlocked && order.checkoutEnabled !== false &&
          <button type="button" className="payment-primary" disabled={busy || !online || loading} onClick={() => void pay()}>
            {busy ? t(language, 'orderPreparing') : order.status === 'payment_failed' ? t(language, 'orderRetry') : t(language, 'orderContinue')}</button>}
        {!missing && !needsLogin && <button type="button" className="payment-secondary" disabled={busy || !online || loading} onClick={() => setAttempt(value => value + 1)}>{t(language, 'orderRefresh')}</button>}
        {needsLogin && <Link className="payment-primary" to={orderLoginUrl(ROUTES.order(id))}>{t(language, 'orderLogin')}</Link>}
        {template && order?.status === 'paid' && !unlocked && <button type="button" className="payment-secondary" disabled={!online || access.status === 'loading'} onClick={() => void access.refresh()}>{t(language, 'orderVerify')}</button>}
        {order && <Link className={unlocked ? 'payment-primary' : 'payment-secondary'} to={returnTo}>{unlocked ? t(language, 'orderUse') : t(language, 'orderReturn')}</Link>}
      </div>
      {order?.status === 'paid' && <aside className="order-support"><h3>{t(language, 'orderHelp')}</h3><p>{t(language, 'orderPolicy')}</p></aside>}
    </section>
  </div>;
}
