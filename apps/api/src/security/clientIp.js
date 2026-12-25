import { lookup as dnsLookup } from 'node:dns/promises';
import { normalizeIp } from '../../../../packages/shared/src/clientIp.js';
export { normalizeIp };

export function createClientIpResolver(value = '', { trustedHosts = '', lookup = dnsLookup, now = Date.now } = {}) {
  const trusted = new Set(value.split(',').filter(Boolean).map(item => {
    const ip = normalizeIp(item);
    if (!ip) throw new Error('Invalid AUTH_TRUSTED_PROXIES configuration');
    return ip;
  }));
  const hosts = trustedHosts.split(',').map(item => item.trim()).filter(Boolean);
  if (hosts.some(host => !/^[a-z0-9][a-z0-9.-]{0,252}$/i.test(host))) throw new Error('Invalid AUTH_TRUSTED_PROXY_HOSTS configuration');
  let cached = new Set(), expiresAt = 0, pending;
  async function refresh() {
    if (!hosts.length || now() < expiresAt) return;
    pending ??= Promise.all(hosts.map(host => lookup(host, { all: true }).catch(() => [])))
      .then(results => { cached = new Set(results.flat().map(row => normalizeIp(row.address)).filter(Boolean)); expiresAt = now() + 5000; })
      .finally(() => { pending = null; });
    await pending;
  }
  return async req => {
    const peer = normalizeIp(req.socket?.remoteAddress);
    if (!peer) return 'unknown';
    await refresh();
    // This single-value header is overwritten by our ingress proxy. Never use
    // arbitrary X-Forwarded-For, Forwarded, or CF headers at the API boundary.
    return (trusted.has(peer) || cached.has(peer))
      ? normalizeIp(req.headers['x-overdrive-client-ip']) ?? peer
      : peer;
  };
}
