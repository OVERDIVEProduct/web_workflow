import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuthRateLimiter, readAuthRateConfig } from '../src/security/authRateLimiter.js';

function fixture(overrides = {}) {
  let time = 0;
  const config = { ...readAuthRateConfig({}), login: { windowMs: 10000, account: 3, ip: 8 }, ...overrides };
  return { limiter: createAuthRateLimiter({ config, now: () => time }), tick: ms => { time += ms; } };
}

test('account, source, and operation budgets are independent and expire', () => {
  const { limiter: l, tick } = fixture();
  for (let n = 0; n < 3; n++) assert.equal(l.reserve('login', 'account', 'a').allowed, true);
  assert.equal(l.reserve('login', 'account', 'a').retryAfter, 10);
  assert.equal(l.reserve('login', 'account', 'b').allowed, true);
  assert.equal(l.reserve('register', 'account', 'a').allowed, true);
  for (let n = 0; n < 8; n++) assert.equal(l.reserve('login', 'ip', '1').allowed, true);
  assert.equal(l.reserve('login', 'ip', '1').allowed, false);
  assert.equal(l.reserve('login', 'ip', '2').allowed, true);
  tick(10000);
  assert.equal(l.reserve('login', 'account', 'a').allowed, true);
  assert.equal(l.reserve('login', 'ip', '1').allowed, true);
});

test('failure cooldown grows, is capped, and success clears failure streak without restoring budget', () => {
  const { limiter: l, tick } = fixture({ login: { windowMs: 100000, account: 30, ip: 100 }, maxCooldownMs: 2000 });
  for (let n = 0; n < 3; n++) l.finish(l.reserve('login', 'account', 'a'), 401);
  assert.equal(l.reserve('login', 'account', 'a').retryAfter, 1);
  tick(1000);
  l.finish(l.reserve('login', 'account', 'a'), 401);
  assert.equal(l.reserve('login', 'account', 'a').retryAfter, 2);
  tick(2000);
  l.finish(l.reserve('login', 'account', 'a'), 401);
  assert.equal(l.reserve('login', 'account', 'a').retryAfter, 2);
  tick(2000);
  l.finish(l.reserve('login', 'account', 'a'), 200);
  l.finish(l.reserve('login', 'account', 'a'), 401);
  assert.equal(l.reserve('login', 'account', 'a').allowed, true);
  const short = fixture();
  for (let n = 0; n < 3; n++) short.limiter.finish(short.limiter.reserve('login', 'account', 'a'), 200);
  assert.equal(short.limiter.reserve('login', 'account', 'a').allowed, false);
});

test('reservations cannot oversubscribe a budget under concurrent callers', async () => {
  const { limiter: l } = fixture();
  const results = await Promise.all(Array.from({ length: 40 }, async () => l.reserve('login', 'account', 'a')));
  assert.equal(results.filter(r => r.allowed).length, 3);
});

test('capacity is bounded, active entries survive, expired entries are reclaimed', () => {
  const { limiter: l, tick } = fixture({ maxEntries: 2 });
  l.reserve('login', 'account', 'a'); l.reserve('login', 'account', 'b');
  assert.equal(l.reserve('login', 'account', 'c').reason, 'capacity');
  assert.equal(l.size, 2);
  tick(10000);
  assert.equal(l.reserve('login', 'account', 'c').allowed, true);
  assert.equal(l.size, 1);
});

test('invalid configuration fails closed', () => {
  for (const value of ['0', '-1', 'NaN', '1.1', 'Infinity']) {
    assert.throws(() => readAuthRateConfig({ AUTH_LOGIN_ACCOUNT_LIMIT: value }));
  }
});

test('retry suggestion covers concurrent exhaustion of both budgets', () => {
  const { limiter: l } = fixture({ login: { windowMs: 10000, account: 1, ip: 1 } });
  const source = l.reserve('login', 'ip', '1');
  const account = l.reserve('login', 'account', 'a');
  assert.equal(l.retryAfter(source), 10);
  assert.equal(l.retryAfter(account), 10);
});
