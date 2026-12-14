import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import PageTitle from '../components/ui/PageTitle';
import { ROUTES } from '../app/routes';
import { createTestOrder, loadPaymentCatalog, PaymentApiError, type PaymentCatalog } from '../features/payments/api/paymentApi';
import '../features/payments/payments.css';

const draftKey = 'overdrive:payment-test-request';
export default function PaymentTestPage() {
  const [catalog, setCatalog] = useState<PaymentCatalog | null>(null);
  const [error, setError] = useState('');
  const [needsLogin, setNeedsLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const navigate = useNavigate();
  useEffect(() => {
    let active = true;
    loadPaymentCatalog().then(result => { if (active) setCatalog(result); }).catch(reason => {
      if (!active) return;
      setError(reason instanceof Error ? reason.message : '無法載入測試商品。');
      setNeedsLogin(reason instanceof PaymentApiError && reason.status === 401);
    });
    return () => { active = false; };
  }, []);
  async function create() {
    if (!catalog?.enabled || submitting.current) return;
    submitting.current = true; setBusy(true); setError('');
    try {
      const key = sessionStorage.getItem(draftKey) ?? crypto.randomUUID();
      sessionStorage.setItem(draftKey, key);
      const order = await createTestOrder(catalog.product.id, key);
      sessionStorage.removeItem(draftKey);
      navigate(ROUTES.order(order.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '無法建立訂單。');
      setNeedsLogin(reason instanceof PaymentApiError && reason.status === 401);
    } finally { submitting.current = false; setBusy(false); }
  }
  return <div className="page-container payment-page">
    <PageTitle title="測試付款" />
    <section className="payment-card" aria-busy={busy}>
      <span className="payment-badge">綠界測試環境</span>
      <h2>建立測試訂單</h2>
      <p>這是串接測試入口，請使用綠界測試卡。付款後只更新測試訂單，不會開通正式方案。</p>
      {!catalog && !error && <p role="status">正在載入測試商品…</p>}
      {catalog && !catalog.enabled && <p role="status">測試金流尚未啟用，請先完成後端環境設定。</p>}
      {catalog?.enabled && <>
        <dl className="payment-details">
          <div><dt>商品</dt><dd>{catalog.product.name}</dd></div>
          <div><dt>數量</dt><dd>1</dd></div>
          <div><dt>金額</dt><dd>NT${catalog.product.unitPrice.toLocaleString()}</dd></div>
        </dl>
        <p className="payment-hint">按下建立後，下一頁可查看訂單並前往綠界付款。</p>
      </>}
      {error && <p role="alert" className="payment-error">{error}</p>}
      <div className="payment-actions">
        <button type="button" className="payment-primary" disabled={!catalog?.enabled || busy} onClick={create}>{busy ? '建立中…' : '建立測試訂單'}</button>
        {needsLogin && <Link to={ROUTES.login}>前往登入</Link>}
        <Link to={ROUTES.settings}>返回設定</Link>
      </div>
    </section>
  </div>;
}
