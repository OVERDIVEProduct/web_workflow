import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSecurityEvents } from '../src/security/securityEvents.js';

test('security events use an allowlist and keyed identifiers, never request secrets', () => {
  const lines = [];
  const record = createSecurityEvents({ write: line => lines.push(line), secret: Buffer.alloc(32, 1), now: () => 1000 });
  record({ operation: 'login', outcome: 'failure', account: 'private@example.com', ip: '192.0.2.1', status: 401,
    password: 'secret-password', cookie: 'secret-cookie', token: 'secret-session', reason: 'secret-body' });
  assert.equal(lines.length, 1);
  for (const secret of ['private@example.com', '192.0.2.1', 'secret-']) assert.equal(lines[0].includes(secret), false);
  const event = JSON.parse(lines[0]);
  assert.equal(event.accountId.length, 24); assert.equal(event.sourceId.length, 24);
  assert.equal(event.reason, undefined); assert.equal(event.status, 401);
  record({ operation: 'arbitrary', outcome: 'failure' }); assert.equal(lines.length, 1);
});

test('floods have bounded log volume and report suppression next minute', () => {
  let time = 1;
  const lines = [], record = createSecurityEvents({ now: () => time, write: line => lines.push(JSON.parse(line)) });
  for (let n = 0; n < 500; n++) record({ operation: 'register', outcome: 'limited', ip: '1' });
  assert.equal(lines.length, 300);
  time = 60001; record({ operation: 'login', outcome: 'success', ip: '2' });
  assert.equal(lines[300].event, 'auth.events_suppressed'); assert.equal(lines[300].count, 200);
});
