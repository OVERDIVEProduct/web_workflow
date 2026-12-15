import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import PageTitle from '../components/ui/PageTitle';
import { ROUTES } from '../app/routes';
import { goToPayment, loadOrder, PaymentApiError, type PaymentOrder } from '../features/payments/api/paymentApi';
import '../features/payments/payments.css';
import { useTemplateAccess } from '../features/payments/useTemplateAccess';
import { paidTemplates } from '../../../../packages/shared/src/templateAccess.js';

const labels = { pending_payment: '等待付款', payment_confirming: '付款結果確認中', paid: '測試付款成功', payment_failed: '付款失敗' };
export default function OrderPage() {
  const { id = '' } = useParams();
  const [order, setOrder] = useState<PaymentOrder | null>(null);
  const [error, setError] = useState('');
  const [needsLogin, setNeedsLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const access = useTemplateAccess();
  const template = paidTemplates.find(item => item.productId === order?.item.productId);
  const storedReturn = sessionStorage.getItem(`overdrive:order-return:${id}`);
  const returnTo = storedReturn && /^\/workflows(?:\/[^/?#]+)?$/.test(storedReturn) ? storedReturn : ROUTES.workflows;
  useEffect(() => {
    if (order?.status === 'paid' && template) {
      void access.refresh();
      sessionStorage.removeItem(`overdrive:template-order:${access.account}:${template.id}`);
      sessionStorage.removeItem(`overdrive:template-order:${access.account}:${template.id}:request`);
    }
  }, [order?.status, template?.id, access.account, access.refresh]);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await loadOrder(id);
        if (!active) return;
        setOrder(next); setError(''); setNeedsLogin(false);
        if (next.status !== 'paid' && next.status !== 'payment_failed') timer = setTimeout(refresh, 5000);
      } catch (reason) {
        if (!active) return;
        setError(reason instanceof Error ? reason.message : '無法載入訂單。');
        const status = reason instanceof PaymentApiError ? reason.status : 0;
        setNeedsLogin(status === 401);
        if (![401, 403, 404].includes(status)) timer = setTimeout(refresh, 10000);
      }
    }
    setOrder(null); setError('');
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [id]);
  async function pay() {
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setError('');
    try { await goToPayment(id); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '無法開啟付款頁面。'); }
    finally { submitting.current = false; setBusy(false); }
  }
  return <div className="page-container payment-page">
    <PageTitle title="訂單狀態" />
    <section className="payment-card" aria-busy={busy}>
      <span className="payment-badge">綠界測試環境</span>
      <h2>{template ? `${template.name}解鎖訂單` : '測試訂單'}</h2>
      {!order && !error && <p role="status">正在載入訂單…</p>}
      {order && <>
        <p role="status" aria-live="polite">{labels[order.status]}</p>
        <dl className="payment-details">
          <div><dt>訂單編號</dt><dd>{order.id}</dd></div>
          <div><dt>商品</dt><dd>{order.item.name} × {order.item.quantity}</dd></div>
          <div><dt>金額</dt><dd>NT${order.totalAmount.toLocaleString()}</dd></div>
          {order.payment && <div><dt>付款交易編號</dt><dd>{order.payment.merchantTradeNo}</dd></div>}
        </dl>
        {order.status === 'payment_confirming' && <p className="payment-hint">已收到通知，正在核對付款結果。確認期間請勿重複付款；此頁會自動更新。</p>}
        {order.status === 'paid' && <p>{template ? access.unlocked.includes(template.id)
          ? '已成功解鎖測試範本，返回白板後即可使用。' : '付款已確認，正在確認範本開通狀態。'
          : '測試付款已確認，本筆訂單不會開通正式方案。'}</p>}
        {order.status === 'payment_failed' && <p>此次付款未完成，可重新嘗試。失敗代碼：{order.payment?.rtnCode ?? '未完成付款'}</p>}
        {order.status === 'pending_payment' && <p className="payment-hint">若已付款，請稍候確認結果。返回商店不代表付款已完成。</p>}
      </>}
      {error && <p role="alert" className="payment-error">{error}</p>}
      <div className="payment-actions">
        {order && ['pending_payment', 'payment_failed'].includes(order.status) && <button type="button" className="payment-primary" disabled={busy} onClick={pay}>{busy ? '準備付款中…' : '前往綠界付款'}</button>}
        <button type="button" className="payment-secondary" disabled={busy} onClick={() => window.location.reload()}>重新查詢</button>
        {needsLogin && <Link to={ROUTES.login}>前往登入</Link>}
        <Link to={ROUTES.paymentTest}>返回測試入口</Link>
        {template && <Link to={returnTo}>返回白板</Link>}
        {template && order?.status === 'paid' && !access.unlocked.includes(template.id) &&
          <button type="button" className="payment-secondary" disabled={access.status === 'loading'} onClick={() => void access.refresh()}>重新確認開通</button>}
      </div>
    </section>
  </div>;
}
