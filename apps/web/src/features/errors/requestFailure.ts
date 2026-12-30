import type { TranslationKey } from '../preferences/translations.ts';

export type RequestFailure = { status?: number; retryAt?: number; name?: string };

export function retryAt(header: string | null, now = Date.now()): number | undefined {
  if (!header?.trim()) return;
  const value = header.trim();
  const deadline = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  if (!Number.isFinite(deadline)) return;
  return Math.max(now, Math.min(now + 86_400_000, deadline));
}

export function requestFailureKey(issue: unknown, invitation = false): TranslationKey {
  const { status, name } = (issue ?? {}) as RequestFailure;
  if (invitation && (status === 404 || status === 410)) return 'requestInvitationGone';
  if (status === 401) return 'requestSignIn';
  if (status === 403) return 'requestForbidden';
  if (status === 404) return 'pageNotFound';
  if (status === 409) return 'requestConflict';
  if (status === 410) return 'requestGone';
  if (status === 429) return 'requestRateLimited';
  if (status === 500) return 'requestServerError';
  if (status === 502) return 'requestGatewayError';
  if (status === 503) return 'requestUnavailable';
  if (status === 504) return 'requestGatewayTimeout';
  if (status && status >= 500) return 'requestUnavailable';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'requestOffline';
  if (name === 'TimeoutError' || name === 'AbortError') return 'requestTimeout';
  if (issue instanceof TypeError || name === 'TypeError') return 'requestNetwork';
  return 'requestUnavailable';
}

export class HttpRequestError extends Error implements RequestFailure {
  readonly status: number;
  readonly retryAt?: number;
  constructor(response: Response) {
    super('HTTP request failed');
    this.status = response.status;
    this.retryAt = retryAt(response.headers.get('Retry-After'));
  }
}
