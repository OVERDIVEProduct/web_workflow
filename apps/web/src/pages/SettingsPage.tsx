import { useState } from 'react';
import PageTitle from '../components/ui/PageTitle';
import { Link } from 'react-router';
import { ROUTES } from '../app/routes';
import '../features/payments/payments.css';
import { getRegisteredAccountId } from '../features/profile/api/registrationApi';
import { orderLoginUrl } from '../features/payments/orderPresentation';
import { paymentTestPageEnabled } from '../features/payments/paymentFeatures';

export default function SettingsPage() {
  const [theme, setTheme] = useState(() => localStorage.getItem('overdrive:theme') ?? 'system');
  const hasAccount = Boolean(getRegisteredAccountId());
  function updateTheme(value: string) { setTheme(value); localStorage.setItem('overdrive:theme', value); }
  return <div className="page-container">
    <PageTitle title="設定" />
    <div className="panel form-panel"><label htmlFor="theme">主題偏好</label><select className="field-control" id="theme" value={theme} onChange={e => updateTheme(e.target.value)}>
      <option value="system">依系統設定</option><option value="light">淺色</option><option value="dark">深色</option>
    </select><p className="notice">目前只保存偏好，尚未套用整站換色；後續可接入 Theme Provider。</p></div>
    <section className="panel form-panel orders-settings"><h2>購買與訂單</h2><h3>我的訂單</h3><p>查看範本購買紀錄與付款狀態，登入後即可查詢。</p><Link className="payment-primary" to={hasAccount ? ROUTES.orders : orderLoginUrl(ROUTES.orders)}>{hasAccount ? '查看訂單' : '登入後查看訂單'}</Link></section>
    {paymentTestPageEnabled && <div className="panel form-panel"><h2>測試付款</h2><p>使用綠界測試環境驗證付款流程。</p><Link to={ROUTES.paymentTest}>開啟測試付款入口</Link></div>}
  </div>;
}
