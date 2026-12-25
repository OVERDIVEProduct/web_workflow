import test from 'node:test';
import assert from 'node:assert/strict';
import { readPasswordResetConfig, deliverPasswordReset } from '../src/security/passwordReset.js';

test('reset policy has explicit limits and validates settings', () => {
  const policy = readPasswordResetConfig({});
  assert.deepEqual([policy.emailRequests, policy.ipRequests, policy.emailMails, policy.ipMails, policy.cooldownMs], [10,60,3,20,60000]);
  for (const value of ['0', '-1', 'NaN', '1.2', '86400001']) assert.throws(() => readPasswordResetConfig({ PASSWORD_RESET_COOLDOWN_MS: value }));
});

test('delivery failure targets only its own token and unknown errors do not consume it', async () => {
  for (const definitelyNotSent of [true, false]) {
    const calls = [], events = [];
    const pool = { execute: async (sql, params) => { calls.push({sql,params}); return [{ affectedRows: 1 }]; } };
    await deliverPasswordReset(pool, {id:'this-token'}, async () => { throw Object.assign(new Error('private SMTP detail'), { definitelyNotSent }); }, event => events.push(event));
    assert.equal(calls[1].params[0], definitelyNotSent ? 'failed' : 'unknown');
    assert.equal(calls[1].params[2], 'this-token');
    assert.match(calls[1].sql, /WHERE id = \?/);
    assert.doesNotMatch(JSON.stringify(events), /private SMTP detail/);
  }
});

test('revoked or already claimed deliveries cannot be sent again', async () => {
  let sent = false;
  await deliverPasswordReset({execute:async()=>[{affectedRows:0}]}, {id:'revoked'}, async()=>{sent=true;});
  assert.equal(sent,false);
});
