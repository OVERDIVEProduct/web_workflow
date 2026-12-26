import { getPreferences } from '../preferences/preferences.ts';
import { t } from '../preferences/translations.ts';

export class CsrfOriginError extends Error {
  readonly status = 403;
  readonly code = 'CSRF_ORIGIN_DENIED';
  constructor() { super(t(getPreferences().language, 'csrfOriginDenied')); }
}

// Preserve all other HTTP errors for each API's existing permission handling.
export async function csrfAwareFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await globalThis.fetch(input, init);
  if (response.status === 403) {
    const payload = await response.clone().json().catch(() => null) as { code?: string } | null;
    if (payload?.code === 'CSRF_ORIGIN_DENIED') throw new CsrfOriginError();
  }
  return response;
}
