import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClientIpResolver, normalizeIp } from '../src/security/clientIp.js';

const request = (remoteAddress, headers = {}) => ({ socket: { remoteAddress }, headers });
test('IP normalization rejects lists, ports, malformed values and unifies IPv6 forms', () => {
  assert.equal(normalizeIp('::ffff:192.0.2.1'), '192.0.2.1');
  assert.equal(normalizeIp('::ffff:c000:201'), '192.0.2.1');
  assert.equal(normalizeIp('2001:0DB8:0:0::1'), '2001:db8::1');
  for (const value of ['1.2.3.4, 5.6.7.8', '1.2.3.4:80', 'garbage', ['1.2.3.4'], 'fe80::1%eth0']) assert.equal(normalizeIp(value), null);
});
test('direct and untrusted peers cannot choose a source through any header', async () => {
  const headers = { forwarded: 'for=192.0.2.2', 'x-forwarded-for': '192.0.2.2', 'cf-connecting-ip': '192.0.2.2', 'x-overdrive-client-ip': '192.0.2.2' };
  assert.equal(await createClientIpResolver()(request('192.0.2.1', headers)), '192.0.2.1');
  assert.equal(await createClientIpResolver('127.0.0.1')(request('192.0.2.1', headers)), '192.0.2.1');
});
test('trusted peers may provide only one valid overwritten source; chains fail closed', async () => {
  const resolve = createClientIpResolver('127.0.0.1');
  assert.equal(await resolve(request('::ffff:127.0.0.1', { 'x-overdrive-client-ip': '192.0.2.2' })), '192.0.2.2');
  assert.equal(await resolve(request('127.0.0.1', { 'x-overdrive-client-ip': '1.2.3.4, 5.6.7.8' })), '127.0.0.1');
  assert.throws(() => createClientIpResolver('*'));
});
test('explicit private proxy host tracks DNS changes and lookup failure revokes trust', async () => {
  let time = 0, address = '192.0.2.10';
  const resolve = createClientIpResolver('', { trustedHosts: 'gateway', now: () => time, lookup: async () => {
    if (!address) throw new Error('DNS unavailable');
    return [{ address }];
  } });
  const headers = { 'x-overdrive-client-ip': '192.0.2.30' };
  assert.equal(await resolve(request(address, headers)), '192.0.2.30');
  time = 5001; address = '192.0.2.11';
  assert.equal(await resolve(request('192.0.2.10', headers)), '192.0.2.10');
  assert.equal(await resolve(request(address, headers)), '192.0.2.30');
  time = 10002; address = null;
  assert.equal(await resolve(request('192.0.2.11', headers)), '192.0.2.11');
});
