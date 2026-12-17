import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ShoppingBag, Search } from 'lucide-react';
import PageTitle from '../components/ui/PageTitle';
import { ROUTES } from '../app/routes';
import { loadOrders, PaymentApiError, type OrderList } from '../features/payments/api/paymentApi';
import { orderStatusLabels, orderMoney, orderDate, orderLoginUrl } from '../features/payments/orderPresentation';
import { useOnlineStatus } from '../features/payments/useOnlineStatus';
import CopyOrderButton from '../features/payments/CopyOrderButton';
import '../features/payments/payments.css';

export default function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const search = (params.get('q') ?? '').trim().slice(0, 120);
  const rawStatus = params.get('status') ?? '';
  const status = Object.hasOwn(orderStatusLabels, rawStatus) ? rawStatus : '';
  const rawPage = params.get('page') ?? '1';
  const page = /^[1-9]\d{0,5}$/.test(rawPage) ? Number(rawPage) : 1;
  const [draft, setDraft] = useState(search);
  const [result, setResult] = useState<OrderList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [needsLogin, setNeedsLogin] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const online = useOnlineStatus();
  useEffect(() => setDraft(search), [search]);
  useEffect(() => {
    let active = true;
    setResult(null); setError(''); setNeedsLogin(false);
    if (!online) { setLoading(false); return; }
    setLoading(true);
    void loadOrders({ search, status, page }).then(data => {
      if (active) setResult(data);
    }).catch(reason => {
      if (!active) return;
      const login = reason instanceof PaymentApiError && reason.status === 401;
      setNeedsLogin(login);
      setError(login ? '登入後即可查看你的購買紀錄。' : reason instanceof TypeError ? '無法連線到訂單服務，請稍後重試。'
        : reason instanceof Error ? reason.message : '無法載入訂單，請稍後重試。');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [search, status, page, attempt, online]);

  function update(next: { search?: string; status?: string; page?: number }) {
    const query = new URLSearchParams();
    const q = next.search ?? search, s = next.status ?? status, p = next.page ?? 1;
    if (q) query.set('q', q); if (s) query.set('status', s); if (p > 1) query.set('page', String(p));
    setParams(query);
  }
  function submit(event: FormEvent) { event.preventDefault(); update({ search: draft.trim() }); }
  const filtered = Boolean(search || status);
  const loginReturn = ROUTES.orders + (params.size ? `?${params}` : '');

  return <div className="page-container orders-page">
    <Link className="orders-back" to={ROUTES.settings}>返回設定</Link>
    <PageTitle title="我的訂單" />
    <p className="orders-intro">查看範本購買紀錄、付款進度與解鎖狀態。</p>
    <section className="payment-card orders-card" aria-label="訂單清單" aria-busy={loading}>
      <form className="orders-filters" onSubmit={submit}>
        <div className="orders-search-field">
          <label htmlFor="order-search">搜尋訂單</label>
          <div className="orders-search-control"><input id="order-search" type="search" className="field-control" maxLength={120}
            placeholder="訂單編號或商品名稱" value={draft} onChange={event => setDraft(event.target.value)} />
            <button className="payment-secondary" type="submit" aria-label="搜尋訂單" disabled={!online}><Search size={18} aria-hidden="true" /></button></div>
        </div>
        <div className="orders-status-filter"><label htmlFor="order-status">付款狀態</label><select id="order-status" className="field-control" value={status}
          onChange={event => update({ status: event.target.value })} disabled={!online}>
          <option value="">全部狀態</option>
          {Object.entries(orderStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></div>
        {filtered && <button className="payment-secondary" type="button" onClick={() => { setDraft(''); setParams({}); }}>清除篩選</button>}
      </form>
      {!online && <div className="orders-empty" role="status"><p>訂單查詢需要網路連線，請連線後再試。</p></div>}
      {online && loading && <p className="orders-loading" role="status">正在載入訂單…</p>}
      {online && error && <div className="orders-empty">
        <p className={needsLogin ? undefined : 'payment-error'} role="alert">{error}</p>
        {needsLogin ? <Link className="payment-primary" to={orderLoginUrl(loginReturn)}>登入後查看訂單</Link>
          : <button type="button" className="payment-secondary" onClick={() => setAttempt(value => value + 1)}>重新載入</button>}
      </div>}
      {online && result && <>
        <div className="orders-summary"><p role="status">共 {result.total} 筆訂單</p>
          {result.environment === 'stage' && <span className="payment-badge">測試訂單</span>}</div>
        {!result.orders.length ? <div className="orders-empty">
          <ShoppingBag size={32} aria-hidden="true" />
          <h2>{filtered ? '找不到符合條件的訂單' : '目前沒有購買紀錄'}</h2>
          <p>{filtered ? '試試其他關鍵字，或清除篩選條件。' : '購買範本後，可在這裡查看訂單與付款進度。'}</p>
          {filtered ? <button type="button" className="payment-secondary" onClick={() => setParams({})}>清除篩選</button>
            : <Link className="payment-primary" to={ROUTES.workflows}>前往白板</Link>}
        </div> : <>
          <table className="orders-table" aria-label="我的訂單" role="table">
            <thead><tr><th scope="col">商品名稱</th><th scope="col">訂單編號</th><th scope="col">金額</th><th scope="col">建立時間</th><th scope="col">付款狀態</th><th scope="col">操作</th></tr></thead>
            <tbody>{result.orders.map(order => <tr key={order.id}>
              <td data-label="商品名稱" className="order-product-name">{order.item.name}</td>
              <td data-label="訂單編號"><div className="order-id-cell"><Link to={ROUTES.order(order.id)} title={order.id}>{order.id.slice(0, 8)}…</Link><CopyOrderButton id={order.id} /></div></td>
              <td data-label="金額">{orderMoney(order.totalAmount, order.currency)}</td>
              <td data-label="建立時間">{orderDate(order.createdAt)}</td>
              <td data-label="付款狀態"><span className="order-status" data-status={order.status}>{orderStatusLabels[order.status]}</span></td>
              <td data-label="操作"><Link className="order-detail-link" to={ROUTES.order(order.id)}>查看明細</Link></td>
            </tr>)}</tbody>
          </table>
          <nav className="orders-pagination" aria-label="訂單分頁">
            <button type="button" className="payment-secondary" disabled={result.page <= 1} onClick={() => update({ page: result.page - 1 })}>上一頁</button>
            <span aria-live="polite">第 {result.page} / {result.totalPages} 頁</span>
            <button type="button" className="payment-secondary" disabled={result.page >= result.totalPages} onClick={() => update({ page: result.page + 1 })}>下一頁</button>
          </nav>
        </>}
      </>}
    </section>
  </div>;
}
