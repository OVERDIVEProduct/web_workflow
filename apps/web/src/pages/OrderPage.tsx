import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import PageTitle from '../components/ui/PageTitle';
import { ROUTES } from '../app/routes';
import { goToPayment, loadOrder, PaymentApiError, type PaymentOrder } from '../features/payments/api/paymentApi';
import { useTemplateAccess } from '../features/payments/useTemplateAccess';
import { useOnlineStatus } from '../features/payments/useOnlineStatus';
import { orderStatusLabels, orderMoney, orderDate, orderLoginUrl } from '../features/payments/orderPresentation';
import CopyOrderButton from '../features/payments/CopyOrderButton';
import { paidTemplates } from '../../../../packages/shared/src/templateAccess.js';
import { boardTemplates } from '../features/workflow/templates/catalog';
import { TemplateThumbnail } from '../features/workflow/templates/TemplateCards';
import '../features/payments/payments.css';

export default function OrderPage() {
  const { id = '' } = useParams();
  const [order, setOrder] = useState<PaymentOrder | null>(null);
  const [error, setError] = useState('');
  const [needsLogin, setNeedsLogin] = useState(false);
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const submitting = useRef(false);
  const online = useOnlineStatus();
  const access = useTemplateAccess();
  const template = paidTemplates.find(item => item.productId === order?.item.productId);
  const preview = boardTemplates.find(item => item.id === template?.id);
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
    setOrder(null); setError(''); setNeedsLogin(false); setMissing(false);
    if (!online) { setLoading(false); return; }
    setLoading(true);
    async function refresh() {
      try {
        const next = await loadOrder(id);
        if (!active) return;
        setOrder(next); setError(''); setLoading(false);
        if (next.status !== 'paid' && next.status !== 'payment_failed') timer = setTimeout(refresh, 5000);
      } catch (reason) {
        if (!active) return;
        const status = reason instanceof PaymentApiError ? reason.status : 0;
        if ([401, 403, 404].includes(status)) setOrder(null);
        setNeedsLogin(status === 401); setMissing(status === 403 || status === 404);
        setError(status === 401 ? '登入後即可查看這筆訂單。' : status === 403 || status === 404 ? '找不到此訂單。'
          : reason instanceof TypeError ? '無法連線到訂單服務，請稍後重試。'
          : reason instanceof Error ? reason.message : '無法載入訂單，請稍後重試。');
        setLoading(false);
      }
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [id, attempt, online]);
  async function pay() {
    if (submitting.current || !online || unlocked) return;
    submitting.current = true; setBusy(true); setError('');
    try { await goToPayment(id); }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : '無法開啟付款頁面。');
      if (reason instanceof PaymentApiError && reason.status === 401) { setOrder(null); setNeedsLogin(true); }
    } finally { submitting.current = false; setBusy(false); }
  }
  return <div className="page-container payment-page">
    <Link className="orders-back" to={ROUTES.orders}>返回我的訂單</Link>
    <PageTitle title="訂單明細" />
    <section className="payment-card order-detail-card" aria-busy={busy || loading}>
      {!online && <p role="status">訂單查詢需要網路連線，請連線後再試。</p>}
      {online && loading && <p role="status">正在載入訂單…</p>}
      {order && <>
        <div className="order-detail-heading"><h2>{order.item.name}</h2>
          <span className="order-status" data-status={order.status} role="status">{orderStatusLabels[order.status]}</span></div>
        {order.environment === 'stage' && <span className="payment-badge">綠界測試環境 · 測試訂單</span>}
        <div className={preview ? 'order-product-summary' : undefined}>
          {preview && <div className="order-product-preview" role="img" aria-label={`${preview.name}範本預覽`}><TemplateThumbnail template={preview} /></div>}
          <dl className="payment-details">
            <div><dt>商品</dt><dd>{order.item.name}</dd></div>
            <div><dt>數量</dt><dd>{order.item.quantity}</dd></div>
            <div><dt>訂單金額</dt><dd>{orderMoney(order.totalAmount, order.currency)}</dd></div>
            {template && <><div><dt>授權方式</dt><dd>個人帳號授權</dd></div><div><dt>使用期限</dt><dd>一次購買，永久使用</dd></div></>}
          </dl>
        </div>
        <dl className="payment-details">
          <div><dt>訂單編號</dt><dd className="order-full-id">{order.id}<CopyOrderButton key={order.id} id={order.id} /></dd></div>
          <div><dt>建立時間</dt><dd>{orderDate(order.createdAt)}</dd></div>
          <div><dt>付款完成時間</dt><dd>{orderDate(order.paidAt)}</dd></div>
          <div><dt>付款交易編號</dt><dd>{order.payment?.merchantTradeNo ?? '尚未建立付款交易'}</dd></div>
          {template && <div><dt>範本開通狀態</dt><dd>{unlocked ? '已解鎖' : access.status === 'error' ? '暫時無法確認開通，請重新查詢'
            : access.status === 'loading' || order.status === 'paid' ? '正在確認開通' : '尚未解鎖'}</dd></div>}
        </dl>
        {order.status === 'payment_confirming' && <p className="payment-hint">已收到付款通知，正在核對結果。確認期間請勿重複付款；此頁會自動更新。</p>}
        {order.status === 'paid' && <p>{template ? unlocked ? '範本已解鎖，可以返回白板使用。' : '付款已確認，請重新確認範本開通狀態。'
          : '測試付款已確認，本筆測試商品不開通範本。'}</p>}
        {order.status === 'payment_failed' && <p>此次付款未完成。失敗代碼：{order.payment?.rtnCode ?? '未完成付款'}。重新付款時會再次確認是否可重試。</p>}
        {order.status === 'pending_payment' && <p className="payment-hint">若已付款，請稍候確認結果。返回商店不代表付款已完成。</p>}
        {unlocked && order.status !== 'paid' && <p className="payment-hint">你的帳號已解鎖此範本，無須再次付款。</p>}
        {order.checkoutEnabled === false && ['pending_payment', 'payment_failed'].includes(order.status) && <p className="payment-hint">付款服務暫未開放，仍可查看既有訂單。</p>}
      </>}
      {online && error && <p role="alert" className="payment-error">{error}</p>}
      <div className="payment-actions">
        {order && ['pending_payment', 'payment_failed'].includes(order.status) && !unlocked && order.checkoutEnabled !== false &&
          <button type="button" className="payment-primary" disabled={busy || !online || loading} onClick={() => void pay()}>
            {busy ? '準備付款中…' : order.status === 'payment_failed' ? '重新付款' : '繼續付款'}</button>}
        {!missing && !needsLogin && <button type="button" className="payment-secondary" disabled={busy || !online || loading} onClick={() => setAttempt(value => value + 1)}>重新查詢</button>}
        {needsLogin && <Link className="payment-primary" to={orderLoginUrl(ROUTES.order(id))}>登入後查看訂單</Link>}
        {template && order?.status === 'paid' && !unlocked && <button type="button" className="payment-secondary" disabled={!online || access.status === 'loading'} onClick={() => void access.refresh()}>重新確認開通</button>}
        {order && <Link className={unlocked ? 'payment-primary' : 'payment-secondary'} to={returnTo}>{unlocked ? '返回白板使用' : '返回白板'}</Link>}
      </div>
      {order?.status === 'paid' && <aside className="order-support"><h3>訂單協助</h3><p>退款條件與期限尚未定案，目前未開放線上退款申請。</p></aside>}
    </section>
  </div>;
}
