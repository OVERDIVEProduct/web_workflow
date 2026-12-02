import { apiBaseUrl } from './apiBase';

export const accountNameKey = 'overdrive:registered-display-name';
const accountDetailsKey = 'overdrive:registered-account-details';
const accountIdKey = 'overdrive:registered-account-id';

export function getRegisteredAccountDetails(): { displayName: string; email: string | null } | null {
  const displayName = localStorage.getItem(accountNameKey)?.trim();
  if (!displayName) return null;

  try {
    const details = JSON.parse(sessionStorage.getItem(accountDetailsKey) ?? 'null');
    if (typeof details?.id === 'string' && details.id === localStorage.getItem(accountIdKey) &&
        details.displayName === displayName && typeof details.email === 'string') {
      return { displayName, email: details.email };
    }
  } catch {
    // The cached nickname remains available for sessions created before email was stored.
  }
  return { displayName, email: null };
}

type Credentials = { email: string; password: string };

async function submitAccount(path: string, account: Credentials & { displayName?: string }) {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(account),
  });
  const payload = await response.json().catch(() => null) as { id?: string; displayName?: string; email?: string; error?: string } | null;
  if (!response.ok || typeof payload?.displayName !== 'string') {
    throw new Error(payload?.error ?? '目前無法使用帳號服務，請稍後再試。');
  }
  saveAccountDetails({ id: payload.id, email: payload.email, displayName: payload.displayName });
}

function saveAccountDetails(payload: { id?: string; email?: string; displayName: string }) {
  sessionStorage.removeItem(accountDetailsKey);
  localStorage.removeItem(accountIdKey);
  if (typeof payload.id === 'string' && typeof payload.email === 'string') {
    localStorage.setItem(accountIdKey, payload.id);
    sessionStorage.setItem(accountDetailsKey, JSON.stringify({
      id: payload.id,
      displayName: payload.displayName,
      email: payload.email,
    }));
  }
  localStorage.setItem(accountNameKey, payload.displayName);
}

export function createAccount(account: Credentials & { displayName: string }) {
  return submitAccount('/api/register', account);
}

export function verifyRegisteredAccount(account: Credentials) {
  return submitAccount('/api/account/verify', account);
}

export async function completeGoogleSignIn() {
  const response = await fetch(`${apiBaseUrl}/api/auth/google/session`, { credentials: 'include' });
  const payload = await response.json().catch(() => null) as { id?: string; displayName?: string; email?: string; error?: string } | null;
  if (!response.ok || typeof payload?.id !== 'string' || typeof payload.displayName !== 'string' || typeof payload.email !== 'string') {
    throw new Error(payload?.error ?? 'Google 登入未完成，請再試一次。');
  }
  saveAccountDetails(payload as { id: string; displayName: string; email: string });
}
