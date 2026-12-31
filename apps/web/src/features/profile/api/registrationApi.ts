import { apiBaseUrl } from './apiBase.ts';
import { csrfAwareFetch as fetch } from '../../security/csrf.ts';
import { accountSessionRevision, advanceAccountSessionRevision, confirmAccountSession, invalidateAccountSession, markAccountSessionUnavailable } from '../accountSessionStore.ts';
import { getPreferences } from '../../preferences/preferences.ts';
import { t } from '../../preferences/translations.ts';
import { AvatarUploadError } from '../avatarErrors.ts';

export const accountNameKey = 'overdrive:registered-display-name';
export const accountAvatarVersionKey = 'overdrive:registered-avatar-version';
const accountDetailsKey = 'overdrive:registered-account-details';
const accountIdKey = 'overdrive:registered-account-id';
export const accountChanged = 'overdrive:account-changed';

function assertAccountSessionRevision(revision: number) {
  if (revision !== accountSessionRevision()) throw new DOMException(t(getPreferences().language, 'accountSessionChanged'), 'AbortError');
}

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

export class AuthRequestError extends Error {
  code: 'AUTH_RATE_LIMITED' | 'AUTH_BUSY' | 'AUTH_INVALID_REQUEST';
  retryAfter: number;

  constructor(code: AuthRequestError['code'], retryAfter = 0) {
    super(code);
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

async function submitAccount(path: string, account: Credentials & { displayName?: string }) {
  const revision = advanceAccountSessionRevision();
  const response = await fetch(`${apiBaseUrl}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(account),
  });
  const payload = await response.json().catch(() => null) as { id?: string; displayName?: string; email?: string; error?: string; code?: string; retryAfter?: number } | null;
  if (response.status === 429) {
    const header = response.headers.get('Retry-After');
    const headerSeconds = header ? (/^\d+$/.test(header) ? Number(header) : (Date.parse(header) - Date.now()) / 1000) : NaN;
    const seconds = Number.isFinite(headerSeconds) ? headerSeconds : payload?.retryAfter;
    throw new AuthRequestError(payload?.code === 'AUTH_BUSY' ? 'AUTH_BUSY' : 'AUTH_RATE_LIMITED',
      typeof seconds === 'number' && Number.isFinite(seconds) ? Math.max(1, Math.min(86400, Math.ceil(seconds))) : 60);
  }
  if (payload?.code === 'AUTH_INVALID_REQUEST') throw new AuthRequestError('AUTH_INVALID_REQUEST');
  if (!response.ok || typeof payload?.displayName !== 'string') {
    throw new Error(payload?.error ?? '目前無法使用帳號服務，請稍後再試。');
  }
  assertAccountSessionRevision(revision);
  if (getRegisteredAccountId() !== payload.id) localStorage.removeItem(accountAvatarVersionKey);
  saveAccountDetails({ id: payload.id, email: payload.email, displayName: payload.displayName });
  if (payload.id && payload.email) confirmAccountSession({ id: payload.id, email: payload.email, displayName: payload.displayName });
  else await loadCurrentAccount();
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
  advanceAccountSessionRevision();
  confirmAccountSession(null);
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

export class PasswordResetRequestError extends Error {
  code: 'limited' | 'invalid' | 'unavailable';
  retryAfter: number;

  constructor(code: PasswordResetRequestError['code'], retryAfter = 0) {
    super(code);
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export async function requestPasswordReset(email: string) {
  const response = await fetch(`${apiBaseUrl}/api/account/password-reset/request`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }),
  });
  const payload = await response.json().catch(() => null) as { ok?: boolean; retryAfter?: number } | null;
  if (response.status === 429) {
    const header = response.headers.get('Retry-After');
    const seconds = header && /^\d+$/.test(header) ? Number(header) : payload?.retryAfter;
    throw new PasswordResetRequestError('limited', typeof seconds === 'number' && Number.isFinite(seconds) ? Math.max(1, Math.min(86400, Math.ceil(seconds))) : 60);
  }
  if (response.status === 400) throw new PasswordResetRequestError('invalid');
  if (!response.ok || payload?.ok !== true) throw new PasswordResetRequestError('unavailable');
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
  const revision = advanceAccountSessionRevision();
  const payload = await accountRequest<{ id: string; email: string; displayName: string }>(
    '/api/auth/google/verification', 'POST', { code },
  );
  assertAccountSessionRevision(revision);
  if (getRegisteredAccountId() !== payload.id) localStorage.removeItem(accountAvatarVersionKey);
  saveAccountDetails(payload);
  confirmAccountSession(payload);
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
  const revision = accountSessionRevision();
  const profile = await accountRequest<AccountProfile>('/api/account/profile');
  assertAccountSessionRevision(revision);
  cacheAvatarState(profile);
  saveAccountDetails(profile);
  confirmAccountSession(profile);
  return profile;
}

let pendingSession: { revision: number; promise: Promise<AccountProfile | null> } | undefined;
export function loadCurrentAccount(): Promise<AccountProfile | null> {
  const revision = accountSessionRevision();
  if (pendingSession?.revision === revision) return pendingSession.promise;
  const promise = requestCurrentAccount(revision).catch(error => {
    markAccountSessionUnavailable(revision);
    throw error;
  }).finally(() => {
    if (pendingSession?.promise === promise) pendingSession = undefined;
  });
  pendingSession = { revision, promise };
  return promise;
}

async function requestCurrentAccount(revision: number): Promise<AccountProfile | null> {
  const response = await fetch(`${apiBaseUrl}/api/account/session`, {
    credentials: 'include',
    cache: 'no-store',
  });
  assertAccountSessionRevision(revision);
  if (response.status === 401) {
    clearRegisteredAccountDetails();
    return null;
  }
  const payload = await response.json().catch(() => null) as (AccountProfile & { error?: string }) | null;
  assertAccountSessionRevision(revision);
  if (!response.ok || !payload?.id || !payload.displayName || !payload.email) {
    throw new Error(payload?.error ?? '無法確認登入狀態。');
  }
  cacheAvatarState(payload);
  saveAccountDetails(payload);
  confirmAccountSession(payload);
  return payload;
}

export async function signOutAccount() {
  const response = await fetch(`${apiBaseUrl}/api/account/logout`, { method: 'POST', credentials: 'include' });
  if (!response.ok) throw new Error(t(getPreferences().language, 'logoutFailed'));
  clearRegisteredAccountDetails();
}

function isCompleteAccountProfile(value: unknown): value is AccountProfile {
  if (!value || typeof value !== 'object') return false;
  const profile = value as Partial<AccountProfile>;
  return typeof profile.id === 'string' && !!profile.id && typeof profile.email === 'string' && !!profile.email &&
    typeof profile.displayName === 'string' && !!profile.displayName &&
    typeof profile.hasAvatar === 'boolean' && typeof profile.hasPassword === 'boolean';
}

export async function saveAccountProfile(displayName: string) {
  const expectedId = getRegisteredAccountId();
  const revision = advanceAccountSessionRevision();
  let profile: unknown = await accountRequest<unknown>('/api/account/profile', 'PUT', { displayName });
  assertAccountSessionRevision(revision);
  // Older API versions return only id/email/name. Never interpret omitted flags as false.
  if (!isCompleteAccountProfile(profile)) profile = await accountRequest<unknown>('/api/account/profile');
  assertAccountSessionRevision(revision);
  if (!isCompleteAccountProfile(profile)) throw new Error(t(getPreferences().language, 'profileSaveFailed'));
  if (expectedId && profile.id !== expectedId) throw new DOMException(t(getPreferences().language, 'accountSessionChanged'), 'AbortError');
  cacheAvatarState(profile);
  saveAccountDetails(profile);
  confirmAccountSession(profile);
  return profile;
}

export function changeAccountPassword(payload: { currentPassword?: string; newPassword: string; confirmPassword: string }) {
  return accountRequest<{ ok: true }>('/api/account/password', 'PUT', payload);
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new AvatarUploadError('AVATAR_READ_FAILED'));
    reader.onerror = () => reject(new AvatarUploadError('AVATAR_READ_FAILED'));
    reader.onabort = () => reject(new AvatarUploadError('AVATAR_READ_FAILED'));
    reader.readAsDataURL(file);
  });
}

export async function uploadAccountAvatar(file: File) {
  const revision = accountSessionRevision();
  const dataUrl = await readFileAsDataUrl(file);
  assertAccountSessionRevision(revision);
  const response = await fetch(`${apiBaseUrl}/api/account/avatar`, { method: 'PUT', credentials: 'include',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataUrl }) });
  const result = await response.json().catch(() => null) as { ok?: boolean; code?: string } | null;
  assertAccountSessionRevision(revision);
  if (!response.ok || result?.ok !== true) throw new AvatarUploadError(typeof result?.code === 'string' ? result.code : 'AVATAR_UPLOAD_FAILED');
  localStorage.setItem(accountAvatarVersionKey, String(Date.now()));
  window.dispatchEvent(new Event(accountChanged));
  return result;
}

export async function removeAccountAvatar() {
  const revision = accountSessionRevision();
  const response = await fetch(`${apiBaseUrl}/api/account/avatar`, { method: 'DELETE', credentials: 'include' });
  const result = await response.json().catch(() => null) as { ok?: boolean } | null;
  assertAccountSessionRevision(revision);
  if (response.status === 401) throw new Error('AVATAR_REMOVE_UNAUTHORIZED');
  if (response.status === 403) throw new Error('CSRF_ORIGIN_DENIED');
  if (!response.ok || result?.ok !== true) throw new Error('AVATAR_REMOVE_FAILED');
  localStorage.removeItem(accountAvatarVersionKey);
  window.dispatchEvent(new Event(accountChanged));
}

// Invalidate even while the homepage is unmounted. Storage values never confirm identity.
if (typeof window !== 'undefined') {
  let storageRefresh: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener('storage', event => {
    if (event.key !== null && event.key !== accountIdKey && event.key !== accountNameKey) return;
    invalidateAccountSession();
    clearTimeout(storageRefresh);
    storageRefresh = setTimeout(() => { void loadCurrentAccount().catch(() => { /* The store exposes unavailable. */ }); }, 0);
  });
}
