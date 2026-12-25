import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';
import { createGunzip, createInflate, createBrotliDecompress } from 'node:zlib';

const blocked = new BlockList();
for (const [ip, bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]]) blocked.addSubnet(ip,bits,'ipv4');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::',3,'ipv6');
for (const [ip,bits] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]]) blocked.addSubnet(ip,bits,'ipv6');
export function isPublicAddress(ip) {
  const family = isIP(ip);
  return family === 4 ? !blocked.check(ip,'ipv4') : family === 6 && globalV6.check(ip,'ipv6') && !blocked.check(ip,'ipv6');
}
export function validatePublicUrl(url) {
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password) throw Error('HTTP node requires HTTP(S) URL without embedded credentials');
  const host = url.hostname.replace(/^\[|\]$/g,'').toLowerCase().replace(/\.$/,'');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || (isIP(host) && !isPublicAddress(host))) throw Error('Blocked non-public HTTP destination');
}
// Resolve at connection time and return only checked addresses: no second DNS lookup.
function publicLookup(host, options, callback) {
  lookup(host, { all: true, family: options.family || 0 }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.length || addresses.some(a => !isPublicAddress(a.address))) return callback(Error('Blocked non-public HTTP destination'));
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
}
export function publicHttpFetch(url, init = {}) {
  validatePublicUrl(url);
  return new Promise((resolve, reject) => {
    const headers = new Headers(init.headers);
    // Do not allow virtual-host overrides or hop-by-hop headers.
    for (const name of ['host','connection','transfer-encoding','upgrade','proxy-authorization','proxy-connection','content-length','expect','trailer','te']) headers.delete(name);
    if (!headers.has('accept-encoding')) headers.set('accept-encoding','identity');
    const request = (url.protocol === 'https:' ? https : http).request(url, { method: init.method, headers: Object.fromEntries(headers), signal: init.signal, lookup: publicLookup, agent: false }, response => {
      const bodyless = init.method === 'HEAD' || [204,205,304].includes(response.statusCode);
      const encoding = bodyless ? undefined : response.headers['content-encoding'];
      const decoder = encoding === 'gzip' ? createGunzip() : encoding === 'deflate' ? createInflate() : encoding === 'br' ? createBrotliDecompress() : null;
      if (decoder) { response.on('error', e => decoder.destroy(e)); response.pipe(decoder); decoder.on('close', () => response.destroy()); }
      const stream = decoder || response;
      if (bodyless) response.resume();
      resolve({ status: response.statusCode, statusText: response.statusMessage, ok: response.statusCode >= 200 && response.statusCode < 300, headers: new Headers(response.headers), body: bodyless ? null : Readable.toWeb(stream), text: async () => '' });
    });
    request.on('error', reject);
    request.end(init.body);
  });
}
