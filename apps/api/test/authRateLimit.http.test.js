import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createAuthProtection, setAuthRetryHeaders } from '../src/security/authProtection.js';
import { createAuthRateLimiter, readAuthRateConfig } from '../src/security/authRateLimiter.js';
import { createClientIpResolver } from '../src/security/clientIp.js';
import { readJsonBody } from '../src/readJsonBody.js';
import { registerAccount, verifyAccount } from '../src/registerAccount.js';

test('HTTP protection rejects before body/DB/password/session work; isolates operation and account; expires', async () => {
  let time = 0, calls = 0, reads = 0, sessions = 0;
  const events = [];
  const limiter = createAuthRateLimiter({ now: () => time, config: {
    ...readAuthRateConfig({}), login: { windowMs: 10000, account: 2, ip: 10 }, register: { windowMs: 10000, account: 1, ip: 3 },
  } });
  const protect = createAuthProtection({ limiter, resolveIp: createClientIpResolver(), record: event => events.push(event) });
  const pool = { execute() { calls++; throw new Error('Unexpected DB access'); } };
  const server = http.createServer(async (req, res) => {
    const operation = req.url === '/register' ? 'register' : 'login';
    const { result } = await protect(req, operation, () => { reads++; return readJsonBody(req, 4096); }, async body => {
      // Invalid credentials exercise the real handlers without a database or expensive scrypt.
      if (body.password === 'simulate-success') { calls++; return { status: 200, body: { id: 'test-id' } }; }
      return operation === 'login' ? verifyAccount(pool, body) : registerAccount(pool, body);
    });
    if (result.status < 300) { sessions++; res.setHeader('Set-Cookie', 'test-session=created'); }
    setAuthRetryHeaders(res, result);
    res.writeHead(result.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result.body));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const send = (path, email, password = '') => fetch(origin + path, { method: 'POST', headers: {
    'Content-Type': 'application/json', 'x-forwarded-for': `192.0.2.${reads}`, 'x-overdrive-client-ip': `192.0.2.${reads}`,
  }, body: JSON.stringify({ email, password }) });
  try {
    assert.equal((await send('/login', ' A@example.com ')).status, 401);
    assert.equal((await send('/login', 'a@EXAMPLE.com')).status, 401);
    const blocked = await send('/login', 'a@example.com', 'simulate-success');
    assert.equal(blocked.status, 429); assert.equal(blocked.headers.get('Retry-After'), '10');
    assert.equal(blocked.headers.get('Set-Cookie'), null);
    assert.equal((await blocked.json()).code, 'AUTH_RATE_LIMITED');
    assert.equal(calls, 0); assert.equal(sessions, 0);
    assert.equal((await send('/login', 'b@example.com', 'simulate-success')).status, 200);
    assert.equal((await send('/register', 'a@example.com')).status, 400);
    assert.equal((await send('/register', 'a@example.com')).status, 429);
    assert.equal((await send('/register', 'b@example.com')).status, 400);
    const before = reads;
    assert.equal((await send('/register', 'c@example.com')).status, 429);
    assert.equal(reads, before); // IP limit is checked before consuming JSON.
    time = 10000;
    assert.equal((await send('/login', 'a@example.com', 'simulate-success')).status, 200);
    assert.equal((await send('/register', 'c@example.com')).status, 400);
    assert.ok(events.some(event => event.reason === 'ip'));
    assert.ok(events.some(event => event.reason === 'account'));
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('malformed JSON counts against source and is recorded; action errors never leak to events', async () => {
  const events = [];
  const protect = createAuthProtection({ record: event => events.push(event), resolveIp: () => '192.0.2.1' });
  const invalid = await protect({}, 'login', () => { throw new Error('secret-body'); }, () => { throw new Error('should not run'); });
  assert.equal(invalid.result.body.code, 'AUTH_INVALID_REQUEST');
  await assert.rejects(protect({}, 'login', () => ({ email: 'a@example.com' }), () => { throw new Error('secret-token'); }));
  assert.equal(JSON.stringify(events).includes('secret'), false);
  assert.equal(events.at(-1).status, 500);
});
