import PageTitle from '../components/ui/PageTitle';
import { Link } from 'react-router';
import { ROUTES } from '../app/routes';
import { updatePreferences, usePreferences } from '../features/preferences/preferences';
import { t } from '../features/preferences/translations';

export default function SettingsPage() {
  const preferences = usePreferences();
  const label = (key: Parameters<typeof t>[1]) => t(preferences.language, key);
  return <div className="page-container">
    <PageTitle title={label('settings')} />
    <div className="panel form-panel"><label htmlFor="language">{label('language')}</label><select className="field-control" id="language" value={preferences.language} onChange={e => updatePreferences({ language: e.target.value === 'en' ? 'en' : 'zh-TW' })}>
      <option value="zh-TW">繁體中文</option><option value="en">English</option>
    </select></div>
    <div className="panel form-panel"><label htmlFor="theme">{label('theme')}</label><select className="field-control" id="theme" value={preferences.theme} onChange={e => updatePreferences({ theme: e.target.value === 'dark' ? 'dark' : 'light' })}>
      <option value="light">{label('light')}</option><option value="dark">{label('dark')}</option>
    </select></div>
    <div className="panel form-panel"><label htmlFor="toolbar-position">{label('toolbar')}</label><select className="field-control" id="toolbar-position" value={preferences.toolbarPosition} onChange={e => updatePreferences({ toolbarPosition: e.target.value === 'bottom' ? 'bottom' : 'side' })}>
      <option value="side">{label('side')}</option><option value="bottom">{label('bottom')}</option>
    </select></div>
    <div className="panel form-panel"><h2>測試付款</h2><p>使用綠界測試環境驗證付款流程。</p><Link to={ROUTES.paymentTest}>開啟測試付款入口</Link></div>
  </div>;
}
