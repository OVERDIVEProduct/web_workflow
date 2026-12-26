import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserOrigin } from '../../packages/shared/src/browserSecurity.js';

const names = ['content-security-policy', 'content-security-policy-report-only', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'strict-transport-security'];
export async function checkPublicHeaders(value, fetchImpl = fetch) {
  const origin = browserOrigin(value);
  if (!origin.startsWith('https://')) throw new Error('The public origin must use HTTPS.');
  async function probe(url) {
    const response = await fetchImpl(url, { method: 'GET', redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(8000) });
    const result = { status: response.status, headers: Object.fromEntries(names.map(name => [name, response.headers.get(name)])), location: response.headers.get('location') };
    await response.body?.cancel();
    return result;
  }
  const [http, https, errorResponse] = await Promise.all([
    probe(origin.replace(/^https:/, 'http:') + '/'), probe(origin + '/'), probe(origin + '/api/__security_headers_probe__'),
  ]);
  let redirectsToHttps = false;
  try { redirectsToHttps = Boolean(http.location) && [301, 302, 303, 307, 308].includes(http.status) && new URL(http.location, origin).origin === origin; } catch { /* missing/invalid redirect */ }
  const hsts = https.headers['strict-transport-security'];
  const checks = {
    httpRedirectsToHttps: redirectsToHttps,
    httpsResponds: https.status >= 200 && https.status < 400,
    hsts: Boolean(hsts && /(?:^|;)\s*max-age\s*=\s*[1-9][0-9]*(?:\s*;|\s*$)/i.test(hsts)),
    errorHsts: Boolean(errorResponse.headers['strict-transport-security'] && /(?:^|;)\s*max-age\s*=\s*[1-9][0-9]*(?:\s*;|\s*$)/i.test(errorResponse.headers['strict-transport-security'])),
    errorStatus: errorResponse.status >= 400 && errorResponse.status < 600,
    normalHeaders: secureHeaders(https.headers),
    errorHeaders: secureHeaders(errorResponse.headers),
  };
  // Never print cookies, response bodies, raw redirect URLs, query strings or credentials.
  return { origin, tlsVerified: true, http: { status: http.status }, https: { status: https.status, headers: https.headers }, errorResponse: { status: errorResponse.status, headers: errorResponse.headers }, checks, passed: Object.values(checks).every(Boolean) };
}

function secureHeaders(headers) {
  const policy = headers['content-security-policy-report-only'] ?? headers['content-security-policy'] ?? '';
  return headers['x-content-type-options']?.toLowerCase() === 'nosniff' &&
    headers['x-frame-options']?.toUpperCase() === 'DENY' &&
    /frame-ancestors\s+'none'(?:;|$)/i.test(headers['content-security-policy'] ?? '') &&
    headers['referrer-policy'] === 'no-referrer' &&
    ['default-src', 'script-src', 'connect-src', 'form-action'].every(directive => policy.includes(directive + ' '));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const origin = process.argv[2];
  if (!origin || process.argv.length !== 3) { console.error('Usage: node scripts/security/check-public-headers.mjs https://your-public-host'); process.exitCode = 1; }
  else {
    checkPublicHeaders(origin).then(result => { console.log(JSON.stringify(result, null, 2)); if (!result.passed) process.exitCode = 1; })
      .catch(() => { console.error('Public endpoint inspection failed: check connectivity, origin and the TLS certificate.'); process.exitCode = 1; });
  }
}
