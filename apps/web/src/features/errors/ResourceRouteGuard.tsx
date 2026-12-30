import { createContext, lazy, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { apiBaseUrl } from '../profile/api/apiBase';
import { accountChanged, getRegisteredAccountId } from '../profile/api/registrationApi';
import { metadataChanged } from '../workflow/api/metadataEvents';
import { usePreferences } from '../preferences/preferences';
import { t } from '../preferences/translations';
import RequestErrorPanel from './RequestErrorPanel';
import { HttpRequestError, type RequestFailure } from './requestFailure';
import { resourceRoute } from './resourceRoute';

const NotFoundPage = lazy(() => import('../../pages/NotFoundPage'));
const FailureContext = createContext<((issue: RequestFailure) => void) | undefined>(undefined);

/** For terminal failures confirmed by a page's own authoritative resource read. */
export function ResourcePageFailure({ status }: { status: 401 | 403 | 404 }) {
  const report = useContext(FailureContext);
  useEffect(() => { report?.({ status }); }, [report, status]);
  return status === 404 ? <NotFoundPage /> : <RequestErrorPanel issue={{ status }} />;
}

export default function ResourceRouteGuard({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  // Never display the previous resource while a different URL is being checked.
  const resource = resourceRoute(pathname);
  const key = resource ? `${resource.endpoint}:${resource.permission ?? ''}` : 'workspace';
  return <ResourceCheck key={key} pathname={pathname}>{children}</ResourceCheck>;
}

function ResourceCheck({ pathname, children }: { pathname: string; children: ReactNode }) {
  const { language } = usePreferences();
  const route = resourceRoute(pathname);
  const endpoint = route?.endpoint;
  const field = route?.field;
  const permission = route?.permission;
  const [loaded, setLoaded] = useState(!route);
  const [issue, setIssue] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  const latest = useRef<AbortController | undefined>(undefined);
  const account = useRef(getRegisteredAccountId());
  const cooldown = useRef(0);
  const report = useCallback((failure: RequestFailure) => {
    latest.current?.abort();
    setIssue(failure);
  }, []);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => {
    if (!endpoint) return;
    let active = true;
    const check = async (identityChanged = false) => {
      if (!identityChanged && Date.now() < cooldown.current) return;
      latest.current?.abort();
      const controller = new AbortController();
      latest.current = controller;
      if (identityChanged) { setLoaded(false); setIssue(undefined); }
      try {
        if (navigator.onLine === false) throw new TypeError('Offline');
        const response = await fetch(`${apiBaseUrl}${endpoint}`, { credentials: 'include', cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
        if (!response.ok) throw new HttpRequestError(response);
        const data = await response.json();
        if (!data || (field && !data[field])) throw new Error('Invalid resource response');
        if (permission && data[field!]?.[permission] !== true) throw Object.assign(new Error('Permission denied'), { status: 403 });
        if (!active || controller.signal.aborted) return;
        account.current = typeof data.accountId === 'string' ? data.accountId : getRegisteredAccountId();
        setIssue(undefined); setLoaded(true);
      } catch (failure) {
        if (active && !controller.signal.aborted) {
          cooldown.current = (failure as RequestFailure)?.retryAt ?? 0;
          setIssue(failure);
        }
      }
    };
    void check();
    const refresh = () => { if (!document.hidden) void check(); };
    const identity = () => {
      const next = getRegisteredAccountId();
      if (account.current === next) return;
      account.current = next;
      cooldown.current = 0;
      void check(true);
    };
    window.addEventListener(metadataChanged, refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    window.addEventListener(accountChanged, identity);
    window.addEventListener('storage', identity);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false; latest.current?.abort();
      window.removeEventListener(metadataChanged, refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
      window.removeEventListener(accountChanged, identity);
      window.removeEventListener('storage', identity);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [endpoint, field, permission, attempt]);
  const status = (issue as RequestFailure | undefined)?.status;
  if (status === 404) return <NotFoundPage />;
  if (issue && (!loaded || status === 401 || status === 403 || status === 410)) return <RequestErrorPanel issue={issue} retry={retry} />;
  if (!loaded) return <div className="page-container" role="status">{t(language, 'requestChecking')}</div>;
  return <FailureContext.Provider value={report}>
    {Boolean(issue) && <RequestErrorPanel issue={issue} retry={retry} compact />}
    {children}
  </FailureContext.Provider>;
}
