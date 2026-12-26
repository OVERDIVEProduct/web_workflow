import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { WebSocketQuotas, WebSocketQuotaError, DEFAULT_WS_LIMITS, loadWebSocketLimits, closeForQuota, websocketMessageBytes } from '../src/webSocketQuotas.js';

class Socket extends EventEmitter {
  readyState = 1; destroyed = false;
  destroy() { this.destroyed = true; this.emit('close'); }
  terminate() { this.readyState = 3; this.destroy(); }
  close(code) { this.code = code; this.readyState = 2; }
}
const actor = { userId: 'a' };
function admit(quotas, id = 'account:a', channel = 'board', boardId = 'A') {
  const raw = new Socket(), ws = new Socket();
  const ticket = quotas.reserveConnection(channel, raw);
  try { ticket.identify(id, boardId); ticket.bind(ws); ticket.finish(); }
  catch (error) { ticket.finish(); throw error; }
  return { raw, ws, ticket, close() { ws.terminate(); raw.destroy(); } };
}

test('limits validate configuration and retain the agreed Metadata limit', () => {
  assert.equal(DEFAULT_WS_LIMITS.metadataPerAccount, 16);
  assert.equal(loadWebSocketLimits({ WS_METADATA_PER_ACCOUNT: '20' }).metadataPerAccount, 20);
  for (const value of ['0', '-1', 'NaN', '1.5', '']) assert.throws(() => loadWebSocketLimits({ WS_CONNECTIONS: value }));
  assert.throws(() => new WebSocketQuotas({ connections: Infinity }));
});

test('text subscriptions count UTF-8 bytes and invalid lengths cannot poison a rate bucket', () => {
  assert.equal(websocketMessageBytes('中文'), 6);
  assert.equal(websocketMessageBytes(Buffer.from('中文')), 6);
  const q = new WebSocketQuotas({ byteBurst: 6 }, () => 0), client = admit(q);
  assert.equal(q.consume(client.ws, 'account:a', undefined), false);
  assert(q.consume(client.ws, 'account:a', websocketMessageBytes('中文')));
  assert.equal(q.consume(client.ws, 'account:a', 1), false);
  client.close();
});

test('account and board admission is atomic, isolated and released exactly once', () => {
  const q = new WebSocketQuotas({ boardPerAccount: 1, boardPerBoard: 2 });
  const a = admit(q), b = admit(q, 'account:b');
  assert.throws(() => admit(q), error => error.status === 429);
  assert.throws(() => admit(q, 'account:c'), error => error.status === 429);
  assert.equal(q.snapshot().connections, 2);
  a.close(); a.close();
  const replacement = admit(q); replacement.close(); b.close();
  assert.deepEqual(q.snapshot(), { connections: 0, pending: 0, jobs: 0, bytes: 0 });
});

test('Metadata accepts 16 connections and rejects the 17th without affecting another account', () => {
  const q = new WebSocketQuotas();
  const clients = Array.from({ length: 16 }, () => admit(q, 'account:a', 'metadata', undefined));
  assert.throws(() => admit(q, 'account:a', 'metadata', undefined), WebSocketQuotaError);
  const b = admit(q, 'account:b', 'metadata', undefined);
  clients.pop().close(); const replacement = admit(q, 'account:a', 'metadata', undefined);
  [...clients, replacement, b].forEach(client => client.close());
  assert.equal(q.snapshot().connections, 0);
});

test('channels share a service cap, including pending handshakes', () => {
  const q = new WebSocketQuotas({ connections: 2 });
  const a = admit(q), raw = new Socket(), pending = q.reserveConnection('metadata', raw);
  assert.throws(() => q.reserveConnection('run', new Socket()), error => error.status === 503);
  pending.finish(); a.close();
  assert.equal(q.snapshot().connections, 0);
});

test('abandoned verification keeps its pending slot until the underlying check settles', async () => {
  const q = new WebSocketQuotas({ pending: 1, handshakeMs: 10 });
  const raw = new Socket(), ticket = q.reserveConnection('board', raw);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(ticket.active, false); assert.equal(raw.destroyed, true);
  assert.equal(q.snapshot().connections, 0); assert.equal(q.snapshot().pending, 1);
  assert.throws(() => q.reserveConnection('board', new Socket()), error => error.status === 503);
  ticket.finish(); assert.equal(q.snapshot().pending, 0);
});

test('message, byte and control buckets refill and account limits span sockets', () => {
  let time = 0;
  const q = new WebSocketQuotas({ messageBurst: 3, messagesPerSecond: 1, byteBurst: 10, bytesPerSecond: 10,
    accountMessageBurst: 4, accountMessagesPerSecond: 1, controlBurst: 1 }, () => time);
  const a = admit(q), second = admit(q);
  assert(q.consume(a.ws, 'account:a', 5)); assert(q.consume(a.ws, 'account:a', 5));
  assert.equal(q.consume(a.ws, 'account:a', 1), false, 'bytes exhausted');
  assert(q.consume(second.ws, 'account:a', 1)); assert(q.consume(second.ws, 'account:a', 1));
  assert.equal(q.consume(second.ws, 'account:a', 1), false, 'account budget spans sockets');
  assert(q.consume(a.ws, 'account:a', 0, true)); assert.equal(q.consume(a.ws, 'account:a', 0, true), false);
  time += 1000; assert(q.consume(a.ws, 'account:a', 10));
  a.close(); second.close();
});

test('account rate budget survives reconnects and idle-account retention has a bound', () => {
  let time = 0;
  const q = new WebSocketQuotas({ accountMessageBurst: 1, accountMessagesPerSecond: 1, rateAccounts: 1, rateIdleMs: 1000 }, () => time);
  const a = admit(q); assert(q.consume(a.ws, 'account:a', 1)); a.close();
  const replacement = admit(q); assert.equal(q.consume(replacement.ws, 'account:a', 1), false);
  replacement.close(); assert.throws(() => admit(q, 'account:b'), error => error.status === 503);
  time = 1001; const b = admit(q, 'account:b'); assert(q.consume(b.ws, 'account:b', 1)); b.close();
  assert.equal(q.accounts.size, 1);
});

for (const [name, settings, first, denied] of [
  ['socket count', { socketJobs: 1 }, { socket: new Socket(), bytes: 1 }, null],
  ['socket bytes', { socketBytes: 2 }, { socket: new Socket(), bytes: 2 }, { bytes: 1 }],
  ['account count', { accountJobs: 1 }, { bytes: 1 }, { boardId: 'B' }],
  ['account bytes', { accountBytes: 2 }, { bytes: 2 }, { boardId: 'B', bytes: 1 }],
  ['board count', { boardJobs: 1 }, { bytes: 1 }, { actor: { userId: 'b' } }],
  ['board bytes', { boardBytes: 2 }, { bytes: 2 }, { actor: { userId: 'b' }, bytes: 1 }],
  ['service count', { jobs: 1 }, { bytes: 1 }, { actor: { userId: 'b' }, boardId: 'B' }],
  ['service bytes', { bytes: 2 }, { bytes: 2 }, { actor: { userId: 'b' }, boardId: 'B', bytes: 1 }],
]) {
  test(`queued work bounds ${name} and rolls back partial reservations`, () => {
    const q = new WebSocketQuotas(settings), input = { boardId: 'A', actor, ...first };
    const release = q.reserveWork(input), snapshot = q.snapshot();
    assert(q.hasReservation(release, 'A')); assert.equal(q.hasReservation(release, 'B'), false);
    assert.throws(() => q.reserveWork({ ...input, ...denied }), WebSocketQuotaError);
    assert.deepEqual(q.snapshot(), snapshot);
    release(); release(); assert.equal(q.hasReservation(release, 'A'), false);
    assert.equal(q.snapshot().jobs, 0); assert.equal(q.snapshot().bytes, 0);
    assert.equal(q.work.size, 0); assert.equal(q.workBytes.size, 0);
  });
}

test('quota disconnect stops accepting immediately and terminates a peer that never closes', async () => {
  const ws = new Socket(); closeForQuota(ws, 10); closeForQuota(ws, 10);
  assert(ws.quotaStopped); assert.equal(ws.code, 1013);
  await new Promise(resolve => setTimeout(resolve, 25)); assert.equal(ws.readyState, 3);
});
