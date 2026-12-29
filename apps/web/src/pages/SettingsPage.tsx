
import PageTitle from '../components/ui/PageTitle';
import { Link } from 'react-router';
import { ROUTES } from '../app/routes';

import {
  updatePreferences,
  usePreferences,
} from '../features/preferences/preferences';

import { t } from '../features/preferences/translations';

import '../features/payments/payments.css';
import { getRegisteredAccountId } from '../features/profile/api/registrationApi';
import { orderLoginUrl } from '../features/payments/orderPresentation';
import { paymentTestPageEnabled } from '../features/payments/paymentFeatures';

export default function SettingsPage() {
  const preferences = usePreferences();

  const label = (key: Parameters<typeof t>[1]) =>
    t(preferences.language, key);

  const hasAccount = Boolean(getRegisteredAccountId());

  return (
    <div className="page-container">
      <PageTitle title={label('settings')} />

      {/* 語言設定 */}
      <div className="panel form-panel">
        <label htmlFor="language">{label('language')}</label>
        <select
          className="field-control"
          id="language"
          value={preferences.language}
          onChange={e =>
            updatePreferences({
              language: e.target.value === 'en' ? 'en' : 'zh-TW',
            })
          }
        >
          <option value="zh-TW">繁體中文</option>
          <option value="en">English</option>
        </select>
      </div>

      {/* 主題設定 */}
      <div className="panel form-panel">
        <label htmlFor="theme">{label('theme')}</label>
        <select
          className="field-control"
          id="theme"
          value={preferences.theme}
          onChange={e =>
            updatePreferences({
              theme: e.target.value === 'dark' ? 'dark' : 'light',
            })
          }
        >
          <option value="light">{label('light')}</option>
          <option value="dark">{label('dark')}</option>
        </select>
      </div>

      {/* 工具列位置 */}
      <div className="panel form-panel">
        <label htmlFor="toolbar-position">{label('toolbar')}</label>
        <select
          className="field-control"
          id="toolbar-position"
          value={preferences.toolbarPosition}
          onChange={e =>
            updatePreferences({
              toolbarPosition:
                e.target.value === 'bottom' ? 'bottom' : 'side',
            })
          }
        >
          <option value="side">{label('side')}</option>
          <option value="bottom">{label('bottom')}</option>
        </select>
      </div>

      {/* 訂單查詢 */}
      <section className="panel form-panel orders-settings">
        <h2>{label('orderPurchases')}</h2>
        <h3>{label('pageOrders')}</h3>
        <p>{label('orderSettingsHint')}</p>

        <Link
          className="payment-primary"
          to={
            hasAccount
              ? ROUTES.orders
              : orderLoginUrl(ROUTES.orders)
          }
        >
          {hasAccount ? label('orderView') : label('orderLogin')}
        </Link>
      </section>

      {/* 測試付款 */}
      {paymentTestPageEnabled && (
        <div className="panel form-panel">
          <h2>{label('pagePaymentTest')}</h2>
          <p>{label('paymentTestHint')}</p>
          <Link to={ROUTES.paymentTest}>
            {label('paymentOpenTest')}
          </Link>
        </div>
      )}
    </div>
  );
}
