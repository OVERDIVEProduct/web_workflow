import { createAuthRateLimiter } from './authRateLimiter.js';
import { createClientIpResolver } from './clientIp.js';
import { createSecurityEvents } from './securityEvents.js';

export function setAuthRetryHeaders(res, result) {
  if (result.status === 429) res.setHeader('Retry-After', String(result.body.retryAfter ?? 1));
}

export function createAuthProtection({ limiter = createAuthRateLimiter(), resolveIp = createClientIpResolver(process.env.AUTH_TRUSTED_PROXIES, { trustedHosts: process.env.AUTH_TRUSTED_PROXY_HOSTS }), record = createSecurityEvents() } = {}) {
  return async (req, operation, readBody, action) => {
    const ip = await resolveIp(req);
    const source = limiter.reserve(operation, 'ip', ip);
    const limited = (ticket, account) => {
      const retryAfter = Math.max(ticket.retryAfter, limiter.retryAfter(source));
      record({ operation, ip, account, outcome: 'limited', reason: ticket.reason, status: 429, retryAfter });
      return { result: { status: 429, body: { code: 'AUTH_RATE_LIMITED', retryAfter } } };
    };
    if (!source.allowed) { req.resume?.(); return limited(source); }
    let body;
    try { body = await readBody(); }
    catch {
      record({ operation, ip, outcome: 'failure', status: 400 });
      return { result: { status: 400, body: { code: 'AUTH_INVALID_REQUEST' } } };
    }
    const account = typeof body?.email === 'string' ? body.email.trim().toLowerCase().slice(0, 255) : '';
    const ticket = limiter.reserve(operation, 'account', account);
    if (!ticket.allowed) return limited(ticket, account);
    let result;
    try { result = await action(body); }
    catch (error) { record({ operation, ip, account, outcome: 'failure', status: 500 }); throw error; }
    limiter.finish(ticket, result.status);
    if (result.status === 429) result.body.retryAfter = Math.max(result.body.retryAfter ?? 1, limiter.retryAfter(source), limiter.retryAfter(ticket));
    record({ operation, ip, account, outcome: result.status < 300 ? 'success' : 'failure', status: result.status,
      reason: result.status === 429 ? 'busy' : undefined, retryAfter: result.body.retryAfter });
    return { body, result };
  };
}
