// Test-only fixture. It never creates orders, submits payments, or changes account storage.
import { apiBaseUrl } from '../../src/features/profile/api/apiBase';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import PaymentTestPage from '../../src/pages/PaymentTestPage';
import { ResumedTemplatePurchase } from '../../src/features/payments/TemplateUnlockDialog';
import OrdersPage from '../../src/pages/OrdersPage';
import OrderPage from '../../src/pages/OrderPage';
import SettingsPage from '../../src/pages/SettingsPage';
import type { PaymentOrder } from '../../src/features/payments/api/paymentApi';
import '../../src/styles/global.css';
import '../../src/styles/workspacePages.css';

const statuses: PaymentOrder['status'][] = ['pending_payment', 'paid', 'payment_confirming', 'payment_failed'];
const products = [{ productId: 'template-mind-map', name: '心智圖' }, { productId: 'template-learning-map', name: '學習地圖' }, { productId: 'template-journey-map', name: '使用者旅程圖' }];
const orders: PaymentOrder[] = Array.from({ length: 13 }, (_, index) => ({
  id: `2418a7db-fb5d-4b84-9b17-${String(index).padStart(12, '0')}`,
  totalAmount: 500, currency: 'TWD', environment: 'stage', checkoutEnabled: false,
  createdAt: new Date(Date.UTC(2026, 11, 16, 12, 30 - index)).toISOString(),
  paidAt: index % 4 === 1 ? new Date(Date.UTC(2026, 11, 16, 12, 35 - index)).toISOString() : null,
  status: statuses[index % 4], item: { ...products[index % 3], quantity: 1, unitPrice: 500 },
  payment: { merchantTradeNo: `ODfixture${index}`, status: 'pending', rtnCode: null },
}));
const scenario = new URLSearchParams(location.search).get('scenario');
const start = scenario === 'test' ? '/payment-test' : scenario === 'unlock' ? '/unlock' : '/orders';
const calls: string[] = [];
Object.assign(window, { calls });
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
  const prefix = new URL(apiBaseUrl, location.origin).pathname;
  if (url.pathname.startsWith(prefix + '/api/')) url.pathname = url.pathname.slice(prefix.length);
  const json = (data: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }));
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
  calls.push(method);
  if (method !== 'GET') {
    throw new Error('Unexpected write in order fixture');
  }
  if (url.pathname === '/api/payments/catalog') return json({ enabled: true, environment: 'stage',
    product: { id: 'test-product-001', name: '綠界串接測試商品', unitPrice: 100, currency: 'TWD' } });
  if (url.pathname === '/api/orders') {
    if (scenario === 'login') return json({ error: '請先登入後查看訂單。' }, 401);
    if (scenario === 'empty') return json({ orders: [], total: 0, page: 1, totalPages: 1 });
    const q = url.searchParams.get('q') ?? '', status = url.searchParams.get('status') ?? '';
    const filtered = orders.filter(order => (!q || order.item.name.includes(q) || order.id.includes(q)) && (!status || order.status === status));
    const totalPages = Math.max(1, Math.ceil(filtered.length / 10));
    const page = Math.min(Number(url.searchParams.get('page') ?? 1), totalPages);
    return json({ orders: filtered.slice((page - 1) * 10, page * 10), total: filtered.length, page, pageSize: 10, totalPages, environment: 'stage', checkoutEnabled: false });
  }
  if (url.pathname.startsWith('/api/orders/')) {
    if (scenario === 'denied') return json({ error: '禁止存取' }, 403);
    if (scenario === 'missing') return json({}, 404);
    const order = orders.find(item => item.id === url.pathname.split('/').at(-1));
    return order ? json(order) : json({ error: '找不到此訂單。' }, 404);
  }
  if (url.pathname === '/api/templates/entitlements') return json({ error: '測試頁不建立帳號授權。' }, 401);
  if (url.pathname === '/api/account/session') return json({}, 401);
  return originalFetch(input, init);
};
createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={[start]}>
  <main style={{ maxWidth: 1240, margin: '24px auto', padding: '0 16px' }}>
    <Routes>
      <Route path="/payment-test" element={<PaymentTestPage />} />
      <Route path="/unlock" element={<ResumedTemplatePurchase templateId="mind-map" onClose={() => {}} />} />
      <Route path="/orders" element={<OrdersPage />} /><Route path="/orders/:id" element={<OrderPage />} />
      <Route path="/settings" element={<SettingsPage />} /><Route path="*" element={<p>測試頁不執行登入或付款。</p>} /></Routes>
  </main>
</MemoryRouter>);
