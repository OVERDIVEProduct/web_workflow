export const cookieNames = Object.freeze({
  session: 'overdrive_account_session',
  oauthState: 'google_oauth_state',
  verification: 'google_verification_handoff',
});

const loopback = hostname => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
const originKeys = ['API_CORS_ORIGIN', 'OVERDRIVE_BOARD_ALLOWED_ORIGINS', 'GOOGLE_OAUTH_FRONTEND_URL', 'APP_PUBLIC_URL'];
const urlKeys = ['GOOGLE_OAUTH_REDIRECT_URI', 'PASSWORD_RESET_FRONTEND_URL'];
const fail = (zh, en) => { throw new Error(`[Cookie] ${zh} ${en}`); };

export function createCookiePolicy(env = process.env) {
  const raw = env.GOOGLE_COOKIE_SECURE;
  if (raw !== 'true' && raw !== 'false') {
    fail('請明確設定 GOOGLE_COOKIE_SECURE=true；本機 HTTP 開發請使用 NODE_ENV=development 與 false。',
      'Set GOOGLE_COOKIE_SECURE=true; local HTTP requires NODE_ENV=development and false.');
  }
  const secure = raw === 'true';
  if (env.NODE_ENV === 'production' && !secure) {
    fail('正式環境必須設定 GOOGLE_COOKIE_SECURE=true，已停止啟動。', 'Production requires GOOGLE_COOKIE_SECURE=true; startup stopped.');
  }
  const urls = [];
  for (const key of [...originKeys, ...urlKeys]) {
    for (const value of (env[key] || '').split(',').map(item => item.trim()).filter(Boolean)) {
      let url;
      try { url = new URL(value); } catch {
        fail(`${key} 網址設定無效。`, `${key} must be a valid public URL.`);
      }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
          (originKeys.includes(key) && (url.pathname !== '/' || url.search || url.hash))) {
        fail(`${key} 網址設定無效。`, `${key} must use HTTP(S) without credentials; origins cannot contain paths.`);
      }
      urls.push(url);
    }
  }
  if (!secure) {
    if (env.NODE_ENV !== 'development' || env.OVERDRIVE_CLOUDFLARE_INGRESS === '1' ||
        !urls.length || urls.some(url => url.protocol !== 'http:' || !loopback(url.hostname))) {
      fail('Secure=false 僅允許明確的本機 HTTP 開發及 loopback 網址；公開 HTTPS 請設為 true。',
        'Secure=false is restricted to explicit local HTTP development with loopback URLs; use true for public HTTPS.');
    }
  } else if (urls.some(url => url.protocol !== 'https:')) {
    fail('安全 Cookie 模式的對外網址必須使用 HTTPS；本機 HTTP 請使用開發設定。',
      'Secure-cookie public URLs must use HTTPS; use the development configuration for local HTTP.');
  }
  const attributes = `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  const names = new Set(Object.values(cookieNames));
  function serialize(name, value, maxAge) {
    if (!names.has(name)) throw new Error('Unknown authentication cookie');
    if (maxAge !== null && (!Number.isSafeInteger(maxAge) || maxAge < 0)) throw new Error('Invalid cookie lifetime');
    return `${name}=${encodeURIComponent(value)}; ${attributes}${maxAge === null ? '' : `; Max-Age=${maxAge}`}${maxAge === 0 ? '; Expires=Thu, 01 Jan 1970 00:00:00 GMT' : ''}`;
  }
  return Object.freeze({ secure, localHttp: !secure, serialize,
    clear: name => serialize(name, '', 0) });
}
