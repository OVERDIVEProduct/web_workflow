import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { request } from 'node:http';
import { nginxAvailable, startSecurityNginx, httpProbe } from './nginx-fixture.mjs';

test('Nginx 1.28 serves the production policy on static, proxied, redirect and error responses', { skip: !nginxAvailable }, async t => {
  const fixture = await startSecurityNginx(); t.after(fixture.close);
  const cases = [['/', 200], ['/assets/app.js', 200], ['/assets/missing.js', 404], ['/images/missing.svg', 404], ['/fonts/missing.woff2', 404], ['/workflows/deep-link', 200], ['/workspace/deep-link', 404],
    ['/backend/status/302', 302], ['/backend/status/403', 403], ['/backend/status/404', 404], ['/backend/status/413', 413], ['/backend/status/502', 502], ['/api/unknown', 404], ['/api/run-events/local', 403]];
  for (const [path, status] of cases) {
    const response = await httpProbe(fixture.origin, path);
    assert.equal(response.status, status, path);
    assert.equal(response.headers['x-content-type-options'], 'nosniff', path);
    assert.equal(response.headers['x-frame-options'], 'DENY', path);
    assert.equal(response.headers['referrer-policy'], 'no-referrer', path);
    assert.equal(response.headers['content-security-policy'], "frame-ancestors 'none';", path);
    assert.match(response.headers['content-security-policy-report-only'], /script-src 'self';/, path);
  }
  assert.match((await httpProbe(fixture.origin, '/assets/app.js')).headers['content-type'], /javascript/);
  assert.match((await httpProbe(fixture.origin, '/assets/app.css')).headers['content-type'], /text\/css/);
  assert.match((await httpProbe(fixture.origin, '/images/dot.svg')).headers['content-type'], /image\/svg\+xml/);
  const rejected = await httpProbe(fixture.origin, '/', { host: 'unrecognized.example.test' });
  assert.equal(rejected.status, 403); assert.equal(rejected.headers['x-frame-options'], 'DENY');
  assert.equal(rejected.headers['x-content-type-options'], 'nosniff');
  const tooLarge = await new Promise((resolve, reject) => {
    const upload = request(fixture.origin + '/backend/oversized', { method: 'POST', headers: { host: 'localhost', 'content-length': 9 * 1024 * 1024 } }, response => {
      response.resume(); resolve({ status: response.statusCode, headers: response.headers });
    });
    upload.on('error', reject); upload.end();
  });
  assert.equal(tooLarge.status, 413); assert.equal(tooLarge.headers['x-content-type-options'], 'nosniff');
  await fixture.stopBackend();
  const unavailable = await httpProbe(fixture.tunnelOrigin, '/backend/unavailable', { 'x-forwarded-proto': 'https' });
  assert.equal(unavailable.status, 502); assert.equal(unavailable.headers['x-frame-options'], 'DENY');
  assert.equal(unavailable.headers['strict-transport-security'], 'max-age=300');
});

test('only private tunnel traffic can request HTTP redirect or HSTS; localhost remains HTTP', { skip: !nginxAvailable }, async t => {
  const fixture = await startSecurityNginx(); t.after(fixture.close);
  const publicHttp = await httpProbe(fixture.tunnelOrigin, '/login?next=board', { 'x-forwarded-proto': 'http' });
  assert.equal(publicHttp.status, 308); assert.equal(publicHttp.headers.location, 'https://overdrive.dpdns.org/login?next=board');
  assert.equal(publicHttp.headers['strict-transport-security'], undefined);
  for (const path of ['/', '/api/unknown']) {
    const https = await httpProbe(fixture.tunnelOrigin, path, { 'x-forwarded-proto': 'https' });
    assert.equal(https.headers['strict-transport-security'], 'max-age=300');
  }
  for (const protocol of ['https', 'http', 'https,http', '']) {
    const local = await httpProbe(fixture.origin, '/', { 'x-forwarded-proto': protocol });
    assert.equal(local.status, 200); assert.equal(local.headers['strict-transport-security'], undefined);
  }
});

test('the enforcing policy is deployable and WebSocket proxy routes remain usable', { skip: !nginxAvailable }, async t => {
  const fixture = await startSecurityNginx({ mode: 'enforce' }); t.after(fixture.close);
  const response = await httpProbe(fixture.origin);
  assert.match(response.headers['content-security-policy'], /default-src 'self'/);
  assert.equal(response.headers['content-security-policy-report-only'], undefined);
  for (const path of ['/api/health/ws', '/collab/overdrive-fixture', '/collab/metadata', '/demo-collab/fixture', '/api/boards/fixture/run-events']) {
    const socket = new WebSocket(fixture.origin.replace('http:', 'ws:') + path, { headers: { host: 'localhost' } });
    await new Promise((resolve, reject) => { socket.on('error', reject); socket.on('open', () => socket.send('fixture')); socket.on('message', value => { assert.equal(String(value), 'fixture'); socket.terminate(); resolve(); }); });
  }
});
