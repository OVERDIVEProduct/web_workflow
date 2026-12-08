import { apiBaseUrl } from './apiBase';

export const accountNameKey = 'overdrive:registered-display-name';
export const accountAvatarVersionKey = 'overdrive:registered-avatar-version';
const accountDetailsKey = 'overdrive:registered-account-details';
const accountIdKey = 'overdrive:registered-account-id';

export type AccountProfile = {
  id: string;
  email: string;
  displayName: string;
  hasPassword: boolean;
  hasAvatar: boolean;
};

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

export async function loadAccountProfile() {
  const profile = await accountRequest<AccountProfile>('/api/account/profile');
  saveAccountDetails(profile);
  if (profile.hasAvatar && !localStorage.getItem(accountAvatarVersionKey)) {
    localStorage.setItem(accountAvatarVersionKey, String(Date.now()));
  } else if (!profile.hasAvatar) {
    localStorage.removeItem(accountAvatarVersionKey);
  }
  return profile;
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
  return result;
}
