import { performance } from 'node:perf_hooks';
import { diagnostic } from './diagnostics/log.js';

const MiB = 1024 * 1024;
export const DEFAULT_WS_LIMITS = Object.freeze({
  connections: 512, pending: 64, handshakeMs: 10_000, closeMs: 2_000,
  boardConnections: 256, metadataConnections: 128, runConnections: 128,
  boardPerAccount: 8, metadataPerAccount: 16, runPerAccount: 8,
  boardPerBoard: 32, runPerBoard: 32,
  messagesPerSecond: 60, messageBurst: 120, bytesPerSecond: MiB, byteBurst: 8 * MiB,
  accountMessagesPerSecond: 240, accountMessageBurst: 480,
  accountBytesPerSecond: 4 * MiB, accountByteBurst: 16 * MiB,
  controlPerSecond: 10, controlBurst: 20,
  rateAccounts: 4096, rateIdleMs: 60_000,
  socketJobs: 32, socketBytes: 8 * MiB, accountJobs: 64, accountBytes: 16 * MiB,
  boardJobs: 256, boardBytes: 32 * MiB, jobs: 2048, bytes: 128 * MiB,
});

export function loadWebSocketLimits(env = process.env) {
  return Object.fromEntries(Object.entries(DEFAULT_WS_LIMITS).map(([key, fallback]) => {
    const name = `WS_${key.replace(/[A-Z]/g, letter => `_${letter}`).toUpperCase()}`;
    const value = env[name] === undefined ? fallback : Number(env[name]);
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`Invalid ${name}`);
    return [key, value];
  }));
}

export class WebSocketQuotaError extends Error {
  constructor(scope, status = 429, metric = 'CONNECTIONS') {
    super('WebSocket capacity exceeded; retry after resynchronizing.');
    this.code = 'WS_QUOTA_EXCEEDED'; this.status = status; this.scope = scope;
    const category = typeof scope === 'string' ? scope.split(':')[0].toUpperCase() : 'SOCKET';
    diagnostic('ws.quota_rejected', { status, code: `WS_QUOTA_${category}_${metric}` }, 'warn');
  }
}

// Never use a caller-supplied display name, account ID or IP as an account key.
export function websocketPrincipal(actor) {
  if (actor?.anonymousGuest || actor?.anonymousDev) {
    const id = actor.anonymousSessionId ?? actor.userId ?? actor.id;
    if (!id) throw new Error('Missing anonymous WebSocket principal');
    return `guest:${id}`;
  }
  const id = actor?.userId ?? actor?.id;
  if (!id) throw new Error('Missing WebSocket principal');
  return `account:${id}`;
}

function once(callback) {
  let done = false;
  return () => { if (!done) { done = true; callback(); } };
}

export function websocketMessageBytes(message) {
  return typeof message === 'string' ? Buffer.byteLength(message) : message.byteLength;
}

export function rejectWebSocketUpgrade(socket, status = 503) {
  if (socket.destroyed) return;
  socket.once('error', () => socket.destroy());
  const reason = status === 429 ? 'Too Many Requests' : status === 503 ? 'Service Unavailable' : status === 401 ? 'Unauthorized' : status === 404 ? 'Not Found' : 'Forbidden';
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\nRetry-After: 5\r\n\r\n`);
  const timer = setTimeout(() => socket.destroy(), 1000); timer.unref?.();
  socket.once('close', () => clearTimeout(timer));
}

export function closeForQuota(ws, closeMs = DEFAULT_WS_LIMITS.closeMs) {
  if (ws.quotaStopped) return;
  // This flag is synchronous: queued durability barriers cannot confirm a rejected update.
  ws.quotaStopped = true;
  diagnostic('ws.quota_disconnected', { status: 1013 }, 'warn');
  if (ws.readyState === 1) ws.close(1013, 'Capacity exceeded; reconnect and resync');
  const timer = setTimeout(() => { if (ws.readyState !== 3) ws.terminate(); }, closeMs);
  timer.unref?.(); ws.once('close', () => clearTimeout(timer));
}

export class WebSocketQuotas {
  constructor(options = {}, clock = () => performance.now()) {
    this.limits = { ...DEFAULT_WS_LIMITS, ...options };
    for (const [key, value] of Object.entries(this.limits)) {
      if (!(key in DEFAULT_WS_LIMITS) || !Number.isSafeInteger(value) || value <= 0) throw new Error(`Invalid WebSocket limit: ${key}`);
    }
    this.clock = clock; this.connections = new Map(); this.work = new Map();
    this.pending = 0; this.accounts = new Map(); this.socketRates = new WeakMap();
    this.reservations = new WeakMap();
  }

  #reserve(map, entries, amount) {
    for (const [key, maximum] of entries) {
      if ((map.get(key) ?? 0) + amount > maximum) throw new WebSocketQuotaError(key,
        key === 'total' || (typeof key === 'string' && key.startsWith('channel:')) ? 503 : 429,
        map === this.work ? 'JOBS' : map === this.workBytes ? 'BYTES' : 'CONNECTIONS');
    }
    for (const [key] of entries) map.set(key, (map.get(key) ?? 0) + amount);
    return once(() => { for (const [key] of entries) { const value = map.get(key) - amount; if (value) map.set(key, value); else map.delete(key); } });
  }

  reserveConnection(channel, raw, { maxClients = this.limits[`${channel}Connections`], maxPerBoard = this.limits[`${channel}PerBoard`] } = {}) {
    const limits = this.limits;
    if (!['board', 'metadata', 'run'].includes(channel) || !Number.isSafeInteger(maxClients) || maxClients <= 0 ||
        (channel !== 'metadata' && (!Number.isSafeInteger(maxPerBoard) || maxPerBoard <= 0))) throw new Error('Invalid WebSocket channel limits');
    if (this.pending >= limits.pending) throw new WebSocketQuotaError('pending', 503);
    const releaseTotal = this.#reserve(this.connections, [['total', limits.connections], [`channel:${channel}`, maxClients]], 1);
    this.pending++;
    let active = true, bound = false, releaseIdentity = () => {}, principal;
    const finish = once(() => { this.pending--; clearTimeout(timer); });
    const release = once(() => { active = false; releaseIdentity(); releaseTotal(); raw.off('close', release); });
    raw.once('close', release); raw.once('error', release);
    const timer = setTimeout(() => { release(); raw.destroy(); }, limits.handshakeMs); timer.unref?.();
    const ticket = {
      get active() { return active && !raw.destroyed; },
      identify: (id, boardId) => {
        if (!ticket.active || principal) throw new Error('Inactive or identified WebSocket admission');
        const entries = [[`account:${channel}:${id}`, limits[`${channel}PerAccount`]]];
        if (boardId) entries.push([`board:${channel}:${boardId}`, maxPerBoard]);
        const now = this.clock();
        for (const [key, state] of this.accounts) {
          if (state.references === 0 && now - state.idleSince >= limits.rateIdleMs) this.accounts.delete(key);
        }
        if (!this.accounts.has(id) && this.accounts.size >= limits.rateAccounts) throw new WebSocketQuotaError('rate_accounts', 503);
        releaseIdentity = this.#reserve(this.connections, entries, 1);
        principal = id;
        const state = this.accounts.get(id) ?? { references: 0, rates: {}, idleSince: now };
        state.references++; this.accounts.set(id, state);
        const releaseCounts = releaseIdentity;
        releaseIdentity = once(() => { releaseCounts(); if (--state.references === 0) state.idleSince = this.clock(); });
      },
      bind: ws => {
        if (!ticket.active) { ws.terminate(); return false; }
        bound = true;
        ws.once('close', () => { release(); finish(); });
        ws.on('error', () => ws.terminate());
        const control = () => { if (!this.consume(ws, principal, 0, true)) closeForQuota(ws, limits.closeMs); };
        ws.on('ping', control); ws.on('pong', control);
        if (principal) finish();
        return true;
      },
      finish: () => { finish(); if (!bound) release(); },
      cancel: () => { release(); raw.destroy(); if (bound) finish(); },
    };
    return ticket;
  }

  #bucket(rates, key, amount, capacity, rate) {
    const now = this.clock(), bucket = rates[key] ?? { tokens: capacity, time: now };
    bucket.tokens = Math.min(capacity, bucket.tokens + Math.max(0, now - bucket.time) * rate / 1000);
    bucket.time = now; rates[key] = bucket;
    if (amount > bucket.tokens) return false;
    bucket.tokens -= amount; return true;
  }

  consume(ws, principal, bytes, control = false) {
    if (ws.quotaStopped || ws.readyState !== 1 || !Number.isSafeInteger(bytes) || bytes < 0) return false;
    const l = this.limits, rates = this.socketRates.get(ws) ?? {};
    this.socketRates.set(ws, rates);
    if (control) return this.#bucket(rates, 'control', 1, l.controlBurst, l.controlPerSecond);
    if (!this.#bucket(rates, 'messages', 1, l.messageBurst, l.messagesPerSecond) ||
        !this.#bucket(rates, 'bytes', bytes, l.byteBurst, l.bytesPerSecond)) return false;
    const account = this.accounts.get(principal);
    return !account || (this.#bucket(account.rates, 'messages', 1, l.accountMessageBurst, l.accountMessagesPerSecond) &&
      this.#bucket(account.rates, 'bytes', bytes, l.accountByteBurst, l.accountBytesPerSecond));
  }

  reserveWork({ boardId, actor, socket, bytes = 0 }) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new TypeError('Invalid queued byte count');
    const l = this.limits, principal = websocketPrincipal(actor);
    const scopes = [['total', l.jobs, l.bytes], [`board:${boardId}`, l.boardJobs, l.boardBytes], [`account:${principal}`, l.accountJobs, l.accountBytes]];
    if (socket) scopes.push([socket, l.socketJobs, l.socketBytes]);
    const releases = [];
    try {
      for (const [scope, jobs, maximumBytes] of scopes) {
        releases.push(this.#reserve(this.work, [[scope, jobs]], 1));
        // Separate maps avoid retaining socket objects in string keys.
        this.workBytes ??= new Map();
        releases.push(this.#reserve(this.workBytes, [[scope, maximumBytes]], bytes));
      }
    } catch (error) { releases.reverse().forEach(release => release()); throw error; }
    const started = this.clock();
    const release = once(() => { this.reservations.delete(release); releases.reverse().forEach(release => release()); diagnostic('ws.work_completed', { durationMs: this.clock() - started }); });
    this.reservations.set(release, boardId);
    return release;
  }

  hasReservation(reservation, boardId) { return this.reservations.get(reservation) === boardId; }

  snapshot() {
    return { connections: this.connections.get('total') ?? 0, pending: this.pending, jobs: this.work.get('total') ?? 0, bytes: this.workBytes?.get('total') ?? 0 };
  }
}

// Shared by gateways in this Node process. Separate processes have separate budgets.
export const processWebSocketQuotas = new WebSocketQuotas(loadWebSocketLimits());
const metricsTimer = setInterval(() => {
  const { connections, pending, jobs, bytes } = processWebSocketQuotas.snapshot();
  diagnostic('ws.quota_usage', { connections, count: pending, updateCount: jobs, updateBytes: bytes });
}, 15_000);
metricsTimer.unref?.();
