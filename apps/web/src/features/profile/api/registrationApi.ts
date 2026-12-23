import { apiBaseUrl } from './apiBase.ts';

export const accountNameKey = 'overdrive:registered-display-name';
export const accountAvatarVersionKey = 'overdrive:registered-avatar-version';
const accountDetailsKey = 'overdrive:registered-account-details';
const accountIdKey = 'overdrive:registered-account-id';
export const accountChanged = 'overdrive:account-changed';

export type AccountProfile = {
  id: string;
  email: string;
  displayName: string;
  hasPassword: boolean;
  hasAvatar: boolean;
};

export function getRegisteredAccountId(): string | null {
  const id = localStorage.getItem(accountIdKey)?.trim();
  return id || null;
}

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

type Credentials = { email: string; password: string; rememberMe?: boolean };

async function submitAccount(path: string, account: Credentials & { displayName?: string }) {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    method: 'POST',
    credentials: 'include',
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
  if (typeof payload.id === 'string' && typeof payload.email === 'string') {
    // An unchanged ID must not broadcast a temporary sign-out to other tabs.
    localStorage.setItem(accountIdKey, payload.id);
    sessionStorage.setItem(accountDetailsKey, JSON.stringify({
      id: payload.id,
      displayName: payload.displayName,
      email: payload.email,
    }));
  } else {
    localStorage.removeItem(accountIdKey);
  }
  localStorage.setItem(accountNameKey, payload.displayName);
  window.dispatchEvent(new Event(accountChanged));
}

export function clearRegisteredAccountDetails() {
  localStorage.removeItem(accountNameKey);
  localStorage.removeItem(accountIdKey);
  localStorage.removeItem(accountAvatarVersionKey);
  sessionStorage.removeItem(accountDetailsKey);
  window.dispatchEvent(new Event(accountChanged));
}

export function createAccount(account: Credentials & { displayName: string }) {
  return submitAccount('/api/register', account);
}

export function verifyRegisteredAccount(account: Credentials) {
  return submitAccount('/api/account/verify', account);
}

export function requestPasswordReset(email: string) {
  return accountRequest<{ ok: true }>('/api/account/password-reset/request', 'POST', { email });
}

export function completePasswordReset(token: string, newPassword: string) {
  return accountRequest<{ ok: true }>('/api/account/password-reset/complete', 'POST', { token, newPassword });
}

export async function completeGoogleSignIn() {
  const payload = await loadCurrentAccount();
  if (!payload) throw new Error('Google 登入未完成，請再試一次。');
  return payload;
}

export async function getGoogleVerification() {
  return accountRequest<{ email: string; expiresAt: string }>('/api/auth/google/verification');
}

export async function verifyGoogleCode(code: string) {
  const payload = await accountRequest<{ id: string; email: string; displayName: string }>(
    '/api/auth/google/verification', 'POST', { code },
  );
  saveAccountDetails(payload);
  return payload;
}

async function accountRequest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    method,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !payload) throw new Error(payload?.error ?? '帳號服務暫時無法使用，請稍後再試。');
  return payload;
}

function cacheAvatarState(profile: AccountProfile) {
  if (profile.hasAvatar && (getRegisteredAccountId() !== profile.id || !localStorage.getItem(accountAvatarVersionKey))) {
    localStorage.setItem(accountAvatarVersionKey, String(Date.now()));
  } else if (!profile.hasAvatar) {
    localStorage.removeItem(accountAvatarVersionKey);
  }
}

export async function loadAccountProfile() {
  const profile = await accountRequest<AccountProfile>('/api/account/profile');
  cacheAvatarState(profile);
  saveAccountDetails(profile);
  return profile;
}

export async function loadCurrentAccount(): Promise<AccountProfile | null> {
  const response = await fetch(`${apiBaseUrl}/api/account/session`, {
    credentials: 'include',
    cache: 'no-store',
  });
  if (response.status === 401) {
    clearRegisteredAccountDetails();
    return null;
  }
  const payload = await response.json().catch(() => null) as (AccountProfile & { error?: string }) | null;
  if (!response.ok || !payload?.id || !payload.displayName || !payload.email) {
    throw new Error(payload?.error ?? '無法確認登入狀態。');
  }
  cacheAvatarState(payload);
  saveAccountDetails(payload);
  return payload;
}

export async function signOutAccount() {
  try {
    await fetch(`${apiBaseUrl}/api/account/logout`, { method: 'POST', credentials: 'include' });
  } finally {
    clearRegisteredAccountDetails();
  }
}

export async function saveAccountProfile(displayName: string) {
  const profile = await accountRequest<AccountProfile>('/api/account/profile', 'PUT', { displayName });
  saveAccountDetails(profile);
  return profile;
}

export function changeAccountPassword(payload: { currentPassword?: string; newPassword: string; confirmPassword: string }) {
  return accountRequest<{ ok: true }>('/api/account/password', 'PUT', payload);
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('無法讀取圖片。'));
    reader.onerror = () => reject(new Error('無法讀取圖片。'));
    reader.readAsDataURL(file);
  });
}

export async function uploadAccountAvatar(file: File) {
  const dataUrl = await readFileAsDataUrl(file);
  const result = await accountRequest<{ ok: true }>('/api/account/avatar', 'PUT', { dataUrl });
  localStorage.setItem(accountAvatarVersionKey, String(Date.now()));
  window.dispatchEvent(new Event(accountChanged));
  return result;
}
