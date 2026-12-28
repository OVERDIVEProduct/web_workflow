export const browserSecurityModes = ['report-only', 'enforce'];
export const browserDemoConnectOrigins = Object.freeze([
  'https://tcgbusfs.blob.core.windows.net',
  'https://jsonplaceholder.typicode.com',
  'https://httpbin.org',
]);
export const browserPaymentOrigin = 'https://payment-stage.ecpay.com.tw';
export const managedBrowserHeaders = Object.freeze(['Referrer-Policy', 'X-Content-Type-Options', 'X-Frame-Options', 'Content-Security-Policy', 'Content-Security-Policy-Report-Only']);

export function browserAuthority(value) {
  if (typeof value !== 'string' || value.length > 300 ||
      !/^(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?|\[[0-9a-f:]+\])(?::[0-9]{1,5})?$/i.test(value)) {
    throw new Error('Invalid browser security authority');
  }
  new URL(`http://${value}`);
  // Preserve explicit :80: it may be a WSS port behind an HTTP upstream.
  return value.toLowerCase();
}

export function browserOrigin(value) {
  if (typeof value !== 'string') throw new Error('Invalid browser security origin');
  const url = new URL(value);
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) throw new Error('Invalid browser security origin');
  browserAuthority(url.host);
  return url.origin;
}

export function validateBrowserSecuritySettings(input = {}) {
  const mode = input.mode ?? 'report-only';
  if (!browserSecurityModes.includes(mode)) throw new Error('Invalid browser security mode');
  const publicOrigins = (input.publicOrigins ?? []).map(browserOrigin);
  if (publicOrigins.some(origin => !origin.startsWith('https://'))) throw new Error('Public browser origins must use HTTPS');
  const connectOrigins = (input.connectOrigins ?? []).map(browserOrigin);
  const hstsMaxAge = input.hstsMaxAge ?? null;
  if (hstsMaxAge !== null && (!Number.isSafeInteger(hstsMaxAge) || hstsMaxAge < 0 || hstsMaxAge > 31536000 || !publicOrigins.length)) {
    throw new Error('Invalid browser HSTS settings');
  }
  return { mode, publicOrigins, connectOrigins, hstsMaxAge };
}

export function contentSecurityPolicy({ authority, development = false, publicOrigins = [], connectOrigins = [] } = {}) {
  const connect = ["'self'"];
  if (authority) {
    const safe = browserAuthority(authority);
    connect.push(`ws://${safe}`, `wss://${safe}`);
  }
  for (const value of publicOrigins) {
    const origin = browserOrigin(value);
    connect.push(origin, origin.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:'));
  }
  connect.push(...browserDemoConnectOrigins, ...connectOrigins.map(browserOrigin));
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    `script-src 'self'${development ? " 'unsafe-inline'" : ''}`,
    "script-src-attr 'none'",
    // React Flow positions objects with inline styles; this does not relax script-src.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${[...new Set(connect)].join(' ')}`,
    `form-action 'self' ${browserPaymentOrigin}`,
    "frame-src 'none'",
    "worker-src 'self'",
    "manifest-src 'self'",
  ].join('; ') + ';';
}

export function browserSecurityHeaders(options = {}) {
  const mode = options.mode ?? 'report-only';
  if (!browserSecurityModes.includes(mode)) throw new Error('Invalid browser security mode');
  const policy = contentSecurityPolicy(options);
  return {
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': mode === 'enforce' ? policy : "frame-ancestors 'none';",
    ...(mode === 'report-only' ? { 'Content-Security-Policy-Report-Only': policy } : {}),
  };
}
