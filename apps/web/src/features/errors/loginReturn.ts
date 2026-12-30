import { matchPath } from 'react-router';
import { PAGE_ROUTE_PATTERNS, ROUTES } from '../../app/routes.ts';

/** Accept only existing same-site pages; never redirect to an external origin. */
export function safePageReturn(value: string | null): string | null {
  if (!value || value.length > 2000 || !/^\/(?!\/)/.test(value) || /[\\#\u0000-\u0020\u007f]/.test(value)) return null;
  try {
    const url = new URL(value, 'https://overdrive.invalid');
    if (url.origin !== 'https://overdrive.invalid' || url.pathname !== value.split('?')[0]) return null;
    const pathname = decodeURI(url.pathname);
    if ([ROUTES.login, ROUTES.register, ROUTES.forgotPassword, ROUTES.resetPassword].some(path => matchPath(path, pathname))) return null;
    return PAGE_ROUTE_PATTERNS.some(path => matchPath(path, pathname)) ? value : null;
  } catch { return null; }
}

export function pageLoginUrl(returnTo: string) {
  const safe = safePageReturn(returnTo);
  return safe ? `${ROUTES.login}?${new URLSearchParams({ returnTo: safe })}` : ROUTES.login;
}
