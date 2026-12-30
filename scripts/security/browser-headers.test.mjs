import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { readFile } from 'node:fs/promises';
import { browserAuthority, browserOrigin, browserSecurityHeaders, contentSecurityPolicy, validateBrowserSecuritySettings } from '../../packages/shared/src/browserSecurity.js';
import { browserSecurityMiddleware, applyBrowserProxyHeaders } from '../../apps/web/browserSecurityPlugin.ts';
import { nginxBrowserHeaders } from './generate-browser-headers.mjs';
import { checkPublicHeaders } from './check-public-headers.mjs';

test('default policy enforces framing immediately and observes other directives', () => {
  const headers = browserSecurityHeaders({ authority: 'app.example.test' });
  assert.equal(headers['Content-Security-Policy'], "frame-ancestors 'none';");
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  const candidate = headers['Content-Security-Policy-Report-Only'];
  assert.match(candidate, /script-src 'self';/); assert.doesNotMatch(candidate, /unsafe-eval|script-src 'self' 'unsafe-inline'/);
  assert.match(candidate, /style-src 'self' 'unsafe-inline'/);
  assert.match(candidate, /wss:\/\/app\.example\.test/); assert.match(candidate, /ws:\/\/app\.example\.test/);
  assert.match(candidate, /img-src 'self' data: blob:/);
  assert.match(candidate, /form-action 'self' https:\/\/payment-stage\.ecpay\.com\.tw;/);
  assert.doesNotMatch(candidate, /accounts\.google\.com|connect-src[^;]*\*/);
});

test('enforcement is explicit and the Vite development allowance does not leak into production', () => {
  const headers = browserSecurityHeaders({ mode: 'enforce' });
  assert.match(headers['Content-Security-Policy'], /default-src 'self'/);
  assert.equal(headers['Content-Security-Policy-Report-Only'], undefined);
  assert.match(contentSecurityPolicy({ development: true }), /script-src 'self' 'unsafe-inline'/);
  assert.doesNotMatch(contentSecurityPolicy(), /script-src 'self' 'unsafe-inline'/);
  assert.throws(() => browserSecurityHeaders({ mode: 'disabled' }));
});

test('authorities and explicit origins cannot inject policy directives', () => {
  for (const value of ["evil.test'; script-src *", 'app.test/path', 'app.test@evil.test', 'app.test\r\nX-Test: yes', 'app.test:65536', '']) assert.throws(() => browserAuthority(value));
  assert.equal(browserAuthority('[::1]:5173'), '[::1]:5173');
  assert.equal(browserOrigin('https://app.test/'), 'https://app.test');
  for (const value of ['https://u:p@app.test', 'https://app.test/path', 'https://app.test/?token=x', 'data:text/plain,x', 'https://app.test/#x', "https://evil';script-src.test"]) assert.throws(() => browserOrigin(value));
  assert.throws(() => validateBrowserSecuritySettings({ publicOrigins: ['http://app.test'] }));
  assert.throws(() => validateBrowserSecuritySettings({ hstsMaxAge: 300 }));
  assert.throws(() => validateBrowserSecuritySettings({ hstsMaxAge: -1 }));
});

test('generated Nginx file is current, uses 1.28-compatible inheritance and gates HSTS by trusted port', async () => {
  const settings = JSON.parse(await readFile(new URL('../../infra/nginx/browser-security.settings.json', import.meta.url), 'utf8'));
  const output = await readFile(new URL('../../infra/nginx/00-browser-security.conf', import.meta.url), 'utf8');
  assert.equal(output.replace(/\r\n/g, '\n'), nginxBrowserHeaders(settings));
  assert.match(output, /"8081:https" "max-age=300"/);
  assert.match(output, /"8081:http" "https:\/\/overdrive\.dpdns\.org"/);
  assert.doesNotMatch(output, /includeSubDomains|preload|add_header_inherit/);
  for (const line of output.split(/\r?\n/).filter(line => line.startsWith('add_header '))) assert.match(line, / always;$/);
  const main = await readFile(new URL('../../infra/nginx/default.conf', import.meta.url), 'utf8');
  assert.doesNotMatch(main, /^\s*add_header\s/m, 'server/location must not shadow the HTTP-level headers');
  assert.match(main, /return 308 \$browser_security_https_redirect\$request_uri/);
  for (const prefix of ['assets', 'images', 'fonts']) assert.match(main, new RegExp(`location /${prefix}/ \\{\\s*try_files \\$uri =404;`));
});

test('HSTS can be rolled back independently of CSP', () => {
  const configuration = nginxBrowserHeaders({ mode: 'enforce', hstsMaxAge: null });
  assert.doesNotMatch(configuration, /add_header Strict-Transport-Security/);
  assert.doesNotMatch(configuration, /add_header Content-Security-Policy-Report-Only/);
  assert.match(configuration, /proxy_hide_header Content-Security-Policy-Report-Only/);
  assert.match(nginxBrowserHeaders({ publicOrigins: ['https://app.test'], hstsMaxAge: 0 }), /"max-age=0"/);
});

async function fixture(t, options = {}) {
  const middleware = browserSecurityMiddleware(options);
  const server = createServer((request, response) => middleware(request, response, () => {
    const status = Number(new URL(request.url, 'http://localhost').searchParams.get('status') ?? 200);
    const upstream = { headers: { 'content-type': 'application/json', 'content-security-policy': 'default-src *', 'x-frame-options': 'SAMEORIGIN', 'set-cookie': ['a=1', 'b=2'] } };
    applyBrowserProxyHeaders(upstream, request, options);
    response.writeHead(status, upstream.headers);
    response.end('{}');
  }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('middleware keeps policy on success, redirects and error statuses while preserving cookies', async t => {
  const origin = await fixture(t);
  for (const status of [200, 302, 403, 404, 413, 502]) {
    const response = await fetch(`${origin}/?status=${status}`, { redirect: 'manual' });
    assert.equal(response.status, status);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('content-security-policy'), "frame-ancestors 'none';");
    assert(response.headers.get('content-security-policy-report-only'));
    assert.deepEqual(response.headers.getSetCookie(), ['a=1', 'b=2']);
    assert.equal(response.headers.get('strict-transport-security'), null, 'local HTTP must not enable HSTS');
    await response.arrayBuffer();
  }
});

test('Quick Tunnel HTTP redirect requires explicit mode, a trusted peer and the correct hostname', async t => {
  const origin = await fixture(t, { cloudflareIngress: true, hstsMaxAge: 300 });
  const request = (path, headers) => new Promise((resolve, reject) => get(origin + path, { headers }, response => { response.resume(); resolve({ status: response.statusCode, headers: response.headers }); }).on('error', reject));
  const response = await request('/boards?view=grid', { host: 'one.trycloudflare.com', 'x-forwarded-proto': 'http' });
  assert.equal(response.status, 308); assert.equal(response.headers.location, 'https://one.trycloudflare.com/boards?view=grid');
  assert.equal(response.headers['x-frame-options'], 'DENY');
  for (const headers of [{ host: 'localhost', 'x-forwarded-proto': 'http' }, { host: 'one.trycloudflare.com', 'x-forwarded-proto': 'https' }]) {
    const local = await request('/', headers); assert.equal(local.status, 200);
    assert.equal(local.headers['strict-transport-security'], headers.host === 'localhost' ? undefined : 'max-age=300');
  }
  const off = await fixture(t);
  const disabled = await new Promise((resolve, reject) => get(off, { headers: { host: 'one.trycloudflare.com', 'x-forwarded-proto': 'https' } }, response => { response.resume(); resolve(response.headers); }).on('error', reject));
  assert.equal(disabled['strict-transport-security'], undefined);
  const outside = { headers: { host: 'one.trycloudflare.com', 'x-forwarded-proto': 'https' }, socket: { remoteAddress: '192.0.2.1' }, url: '/' };
  const sent = new Map(); const untrustedResponse = { writeHead() {}, setHeader: (name, value) => sent.set(name, value), removeHeader: name => sent.delete(name) };
  let called = false; browserSecurityMiddleware({ cloudflareIngress: true, hstsMaxAge: 300 })(outside, untrustedResponse, () => { called = true; });
  assert(called); assert.equal(sent.get('Strict-Transport-Security'), undefined);
});

test('public checker does not follow auth redirects or expose cookies, query strings or response bodies', async () => {
  const headers = browserSecurityHeaders(); headers['Strict-Transport-Security'] = 'max-age=300'; headers['Set-Cookie'] = 'secret=value';
  const calls = [];
  const result = await checkPublicHeaders('https://app.example.test', async (url, options) => {
    calls.push([url, options]);
    const http = url.startsWith('http:'), error = url.endsWith('__security_headers_probe__');
    return new Response('sensitive body', { status: http ? 308 : error ? 404 : 200, headers: { ...headers, ...(http ? { location: 'https://app.example.test/?token=secret' } : {}) } });
  });
  assert.equal(result.passed, true); assert.equal(calls.length, 3);
  assert(calls.every(([, options]) => options.redirect === 'manual' && options.credentials === 'omit'));
  assert.doesNotMatch(JSON.stringify(result), /secret|sensitive|set-cookie/i);
});
