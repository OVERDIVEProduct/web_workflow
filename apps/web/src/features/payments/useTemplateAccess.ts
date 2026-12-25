import { useCallback, useEffect, useRef, useState } from 'react';
import { accountChanged, getRegisteredAccountId } from '../profile/api/registrationApi';
import { loadTemplateEntitlements, PaymentApiError, type TemplateEntitlements } from './api/paymentApi';
import { paidTemplate } from '../../../../../packages/shared/src/templateAccess.js';

const emptyUnlocks: string[] = [];
Object.freeze(emptyUnlocks);

const cacheKey = (account: string) => `overdrive:template-entitlements:stage:${account}`;
function cached(account: string | null): TemplateEntitlements | null {
  if (!account) return null;
  try {
    const value = JSON.parse(localStorage.getItem(cacheKey(account)) ?? 'null');
    if (value?.accountId === account && value.environment === 'stage' && Array.isArray(value.unlocked) &&
      value.unlocked.every((id: unknown) => typeof id === 'string' && paidTemplate(id))) return value;
  } catch { /* no usable offline grant */ }
  return null;
}

export function useTemplateAccess(enabled = true) {
  const [account, setAccount] = useState(getRegisteredAccountId);
  const [online, setOnline] = useState(navigator.onLine);
  const [grant, setGrant] = useState(() => cached(account));
  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'anonymous'>(account ? 'loading' : 'anonymous');
  const [error, setError] = useState('');
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++generation.current;
    if (!enabled) { setGrant(null); setStatus('anonymous'); setError(''); return; }
    const id = getRegisteredAccountId();
    setAccount(id);
    if (!id) { setGrant(null); setStatus('anonymous'); setError(''); return; }
    if (!navigator.onLine) { setGrant(cached(id)); setStatus('ready'); return; }
    setStatus('loading'); setError('');
    try {
      const result = await loadTemplateEntitlements();
      if (version !== generation.current || getRegisteredAccountId() !== id) return;
      if (result.accountId !== id || !Array.isArray(result.unlocked) ||
        result.unlocked.some(value => !paidTemplate(value))) throw Error('帳號授權資料不一致，請重新登入。');
      setGrant(result); setStatus('ready');
      try {
        if (result.environment === 'stage') localStorage.setItem(cacheKey(id), JSON.stringify(result));
        else localStorage.removeItem(cacheKey(id));
      } catch { /* current online grant remains valid */ }
    } catch (reason) {
      if (version !== generation.current || getRegisteredAccountId() !== id) return;
      setGrant(null);
      if (reason instanceof PaymentApiError && reason.status === 401) {
        try { localStorage.removeItem(cacheKey(id)); } catch { /* storage unavailable */ }
        setStatus('anonymous');
      } else setStatus('error');
      setError(reason instanceof Error ? reason.message : '無法確認範本權限，請重試。');
    }
  }, [enabled]);
  useEffect(() => {
    void refresh();
    const change = () => { setOnline(navigator.onLine); void refresh(); };
    const storage = (event: StorageEvent) => {
      if (!event.key || event.key === 'overdrive:registered-account-id' || event.key.startsWith('overdrive:template-entitlements:')) change();
    };
    const focus = () => { if (navigator.onLine) void refresh(); };
    window.addEventListener('online', change); window.addEventListener('offline', change);
    window.addEventListener(accountChanged, change); window.addEventListener('storage', storage);
    window.addEventListener('focus', focus);
    return () => {
      generation.current++;
      window.removeEventListener('online', change); window.removeEventListener('offline', change);
      window.removeEventListener(accountChanged, change); window.removeEventListener('storage', storage);
      window.removeEventListener('focus', focus);
    };
  }, [refresh]);
  const unlocked = grant?.accountId === account && getRegisteredAccountId() === account &&
    (status === 'ready' || (!online && status !== 'anonymous')) ? grant?.unlocked ?? emptyUnlocks : emptyUnlocks;
  return { account, online, status, error, unlocked, checkoutEnabled: grant?.checkoutEnabled === true,
    environment: grant?.environment, refresh };
}
export type TemplateAccessState = ReturnType<typeof useTemplateAccess>;
