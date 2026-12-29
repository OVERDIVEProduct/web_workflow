import { usePreferences } from '../features/preferences/preferences';
import { t, type TranslationKey } from '../features/preferences/translations';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ShoppingBag, Search } from 'lucide-react';
import PageTitle from '../components/ui/PageTitle';
import { ROUTES } from '../app/routes';
import { loadOrders, PaymentApiError, type OrderList } from '../features/payments/api/paymentApi';
import { productName, paymentErrorKey, orderStatusKeys, orderMoney, orderDate, orderLoginUrl } from '../features/payments/orderPresentation';
import { useOnlineStatus } from '../features/payments/useOnlineStatus';
import CopyOrderButton from '../features/payments/CopyOrderButton';
import '../features/payments/payments.css';

export default function OrdersPage() {
  const { language } = usePreferences();
  const [params, setParams] = useSearchParams();
  const search = (params.get('q') ?? '').trim().slice(0, 120);
  const rawStatus = params.get('status') ?? '';
  const status = Object.hasOwn(orderStatusKeys, rawStatus) ? rawStatus : '';
  const rawPage = params.get('page') ?? '1';
  const page = /^[1-9]\d{0,5}$/.test(rawPage) ? Number(rawPage) : 1;
  const [draft, setDraft] = useState(search);
  const [result, setResult] = useState<OrderList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const online = useOnlineStatus();
  useEffect(() => setDraft(search), [search]);
  useEffect(() => {
    let active = true;
    setResult(null); setError(null); setNeedsLogin(false);
    if (!online) { setLoading(false); return; }
    setLoading(true);
    void loadOrders({ search, status, page }).then(data => {
      if (active) setResult(data);
    }).catch(reason => {
      if (!active) return;
      const login = reason instanceof PaymentApiError && reason.status === 401;
      setNeedsLogin(login);
      setError(login ? 'ordersLoginHint' : paymentErrorKey(reason, reason instanceof PaymentApiError ? reason.status : 0, 'ordersLoadError'));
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
    <PageTitle title={t(language, 'pageOrders')} subtitle={t(language, 'ordersSubtitle')} back={<Link to={ROUTES.settings}>{t(language, 'orderBackSettings')}</Link>} />
    <section className="payment-card orders-card" aria-label={t(language, 'ordersList')} aria-busy={loading}>
      <form className="orders-filters" onSubmit={submit}>
        <div className="orders-search-field">
          <label htmlFor="order-search">{t(language, 'ordersSearch')}</label>
          <div className="orders-search-control"><input id="order-search" type="search" className="field-control" maxLength={120}
            placeholder={t(language, 'ordersPlaceholder')} value={draft} onChange={event => setDraft(event.target.value)} />
            <button className="payment-secondary" type="submit" aria-label={t(language, 'ordersSearch')} disabled={!online}><Search size={18} aria-hidden="true" /></button></div>
        </div>
        <div className="orders-status-filter"><label htmlFor="order-status">{t(language, 'orderStatus')}</label><select id="order-status" className="field-control" value={status}
          onChange={event => update({ status: event.target.value })} disabled={!online}>
          <option value="">{t(language, 'ordersAll')}</option>
          {Object.entries(orderStatusKeys).map(([value, label]) => <option key={value} value={value}>{t(language, label)}</option>)}
        </select></div>
        {filtered && <button className="payment-secondary" type="button" onClick={() => { setDraft(''); setParams({}); }}>{t(language, 'ordersClear')}</button>}
      </form>
      {!online && <div className="orders-empty" role="status"><p>{t(language, 'ordersOffline')}</p></div>}
      {online && loading && <p className="orders-loading" role="status">{t(language, 'ordersLoading')}</p>}
      {online && error && <div className="orders-empty">
        <p className={needsLogin ? undefined : 'payment-error'} role="alert">{t(language, error)}</p>
        {needsLogin ? <Link className="payment-primary" to={orderLoginUrl(loginReturn)}>{t(language, 'orderLogin')}</Link>
          : <button type="button" className="payment-secondary" onClick={() => setAttempt(value => value + 1)}>{t(language, 'ordersReload')}</button>}
      </div>}
      {online && result && <>
        <div className="orders-summary"><p role="status">{t(language, result.total === 1 ? 'ordersOne' : 'ordersMany', { count: result.total })}</p>
          {result.environment === 'stage' && <span className="payment-badge">{t(language, 'ordersStage')}</span>}</div>
        {!result.orders.length ? <div className="orders-empty">
          <ShoppingBag size={32} aria-hidden="true" />
          <h2>{filtered ? t(language, 'ordersNoMatch') : t(language, 'ordersEmpty')}</h2>
          <p>{filtered ? t(language, 'ordersTry') : t(language, 'ordersEmptyHint')}</p>
          {filtered ? <button type="button" className="payment-secondary" onClick={() => setParams({})}>{t(language, 'ordersClear')}</button>
            : <Link className="payment-primary" to={ROUTES.workflows}>{t(language, 'ordersBoards')}</Link>}
        </div> : <>
          <table className="orders-table" aria-label={t(language, 'pageOrders')} role="table">
            <thead><tr><th scope="col">{t(language, 'orderProductName')}</th><th scope="col">{t(language, 'shopOrderId')}</th><th scope="col">{t(language, 'orderAmount')}</th><th scope="col">{t(language, 'orderCreated')}</th><th scope="col">{t(language, 'orderStatus')}</th><th scope="col">{t(language, 'orderActions')}</th></tr></thead>
            <tbody>{result.orders.map(order => <tr key={order.id}>
              <td data-label={t(language, 'orderProductName')} className="order-product-name">{productName(language, order.item.productId, order.item.name)}</td>
              <td data-label={t(language, 'shopOrderId')}><div className="order-id-cell"><Link to={ROUTES.order(order.id)} title={order.id}>{order.id.slice(0, 8)}…</Link><CopyOrderButton id={order.id} /></div></td>
              <td data-label={t(language, 'orderAmount')}>{orderMoney(language, order.totalAmount, order.currency)}</td>
              <td data-label={t(language, 'orderCreated')}>{orderDate(language, order.createdAt)}</td>
              <td data-label={t(language, 'orderStatus')}><span className="order-status" data-status={order.status}>{t(language, orderStatusKeys[order.status])}</span></td>
              <td data-label={t(language, 'orderActions')}><Link className="order-detail-link" to={ROUTES.order(order.id)}>{t(language, 'orderViewDetails')}</Link></td>
            </tr>)}</tbody>
          </table>
          <nav className="orders-pagination" aria-label={t(language, 'ordersPages')}>
            <button type="button" className="payment-secondary" disabled={result.page <= 1} onClick={() => update({ page: result.page - 1 })}>{t(language, 'previousPage')}</button>
            <span aria-live="polite">{t(language, 'ordersPage', { page: result.page, total: result.totalPages })}</span>
            <button type="button" className="payment-secondary" disabled={result.page >= result.totalPages} onClick={() => update({ page: result.page + 1 })}>{t(language, 'nextPage')}</button>
          </nav>
        </>}
      </>}
    </section>
  </div>;
}
