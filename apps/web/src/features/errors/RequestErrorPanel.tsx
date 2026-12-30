import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ROUTES } from '../../app/routes';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';
import { pageLoginUrl } from './loginReturn';
import { requestFailureKey, type RequestFailure } from './requestFailure';
import './requestErrors.css';

export default function RequestErrorPanel({ issue, retry, compact = false }: {
  issue: unknown; retry?: () => void; compact?: boolean;
}) {
  const { language } = usePreferences();
  const location = useLocation();
  const { status, retryAt } = (issue ?? {}) as RequestFailure;
  const [now, setNow] = useState(Date.now);
  const remaining = Math.max(0, Math.ceil(((retryAt ?? 0) - now) / 1000));
  useEffect(() => {
    setNow(Date.now());
    if (!retryAt || retryAt <= Date.now()) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);
  return <section className={`request-error${compact ? ' request-error-compact' : ''}`} data-status={status || undefined}>
    <p role="alert">{t(language, requestFailureKey(issue))}</p>
    {remaining > 0 && <p role="status">{t(language, 'requestRetryAfter', { seconds: remaining })}</p>}
    <div className="team-toolbar">
      {status === 401 && <Link className="primary-button" to={pageLoginUrl(location.pathname + location.search)}>{t(language, 'boardCheckLogin')}</Link>}
      {retry && <button type="button" className="team-secondary" disabled={remaining > 0} onClick={retry}>{t(language, 'retry')}</button>}
      {!compact && <Link className="team-secondary" to={ROUTES.home}>{t(language, 'requestBackHome')}</Link>}
    </div>
  </section>;
}
