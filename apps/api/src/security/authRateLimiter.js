import { createHmac, randomBytes } from 'node:crypto';

function setting(env, key, fallback, max = 86400000) {
  if (env[key] === undefined || env[key] === '') return fallback;
  const value = Number(env[key]);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error(`Invalid ${key} configuration`);
  return value;
}

export function readAuthRateConfig(env = process.env) {
  return {
    login: { windowMs: setting(env, 'AUTH_LOGIN_WINDOW_MS', 900000), account: setting(env, 'AUTH_LOGIN_ACCOUNT_LIMIT', 10), ip: setting(env, 'AUTH_LOGIN_IP_LIMIT', 100) },
    register: { windowMs: setting(env, 'AUTH_REGISTER_WINDOW_MS', 3600000), account: setting(env, 'AUTH_REGISTER_ACCOUNT_LIMIT', 5), ip: setting(env, 'AUTH_REGISTER_IP_LIMIT', 20) },
    maxEntries: setting(env, 'AUTH_RATE_MAX_ENTRIES', 50000, 1000000),
    cooldownMs: setting(env, 'AUTH_COOLDOWN_BASE_MS', 1000),
    maxCooldownMs: setting(env, 'AUTH_COOLDOWN_MAX_MS', 30000),
  };
}

export function createAuthRateLimiter({ config = readAuthRateConfig(), now = Date.now } = {}) {
  const entries = new Map();
  const secret = randomBytes(32);
  let nextSweep = 0;
  let nextCapacitySweep = 0;
  function reserve(operation, dimension, value) {
    const time = now();
    if (time >= nextSweep || (entries.size >= config.maxEntries && time >= nextCapacitySweep)) {
      for (const [key, entry] of entries) if (time >= entry.expiresAt) entries.delete(key);
      nextSweep = time + 60000;
      nextCapacitySweep = time + 1000;
    }
    const policy = config[operation];
    const digest = createHmac('sha256', secret).update(String(value)).digest('hex');
    const key = `${operation}:${dimension}:${digest}`;
    let entry = entries.get(key);
    if (entry && time >= entry.expiresAt) { entries.delete(key); entry = null; }
    if (!entry) {
      // Never evict active keys: eviction would let an attacker reset a limit.
      if (entries.size >= config.maxEntries) return { allowed: false, reason: 'capacity', retryAfter: 60 };
      entry = { count: 0, failures: 0, blockedUntil: 0, expiresAt: time + policy.windowMs };
      entries.set(key, entry);
    }
    const until = entry.count >= policy[dimension] ? entry.expiresAt : entry.blockedUntil;
    if (until > time) return { allowed: false, reason: dimension, retryAfter: Math.max(1, Math.ceil((until - time) / 1000)) };
    entry.count++;
    return { allowed: true, entry, dimension, limit: policy[dimension] };
  }
  function retryAfter(ticket) {
    if (!ticket?.allowed) return ticket?.retryAfter ?? 0;
    const until = ticket.entry.count >= ticket.limit ? ticket.entry.expiresAt : ticket.entry.blockedUntil;
    return Math.max(0, Math.ceil((until - now()) / 1000));
  }
  function finish(ticket, status) {
    if (!ticket?.allowed || ticket.dimension !== 'account' || now() >= ticket.entry.expiresAt) return;
    const entry = ticket.entry;
    if (status >= 200 && status < 300) {
      // Keep request counts; successful requests must not replenish an IP budget.
      entry.failures = 0;
      entry.blockedUntil = 0;
    } else if ([400, 401, 409].includes(status)) {
      entry.failures++;
      if (entry.failures >= 3) entry.blockedUntil = Math.min(entry.expiresAt,
        Math.max(entry.blockedUntil, now() + Math.min(config.maxCooldownMs, config.cooldownMs * 2 ** Math.min(20, entry.failures - 3))));
    }
  }
  return { reserve, finish, retryAfter, get size() { return entries.size; } };
}
