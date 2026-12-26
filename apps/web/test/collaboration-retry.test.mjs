import test from 'node:test';
import assert from 'node:assert/strict';
import { createCollaborationRetry } from '../src/features/workflow/collaboration/collaborationRetry.ts';

test('overload retries back off to a cap and only storage confirmation resets attempts', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const provider = { shouldConnect: true, connect: t.mock.fn() }, retry = createCollaborationRetry(provider, () => 0);
  for (const delay of [1000, 2000, 4000, 8000, 15000, 15000]) {
    const before = provider.connect.mock.callCount(); retry.schedule(1013);
    assert.equal(provider.shouldConnect, false);
    t.mock.timers.tick(delay - 1); assert.equal(provider.connect.mock.callCount(), before);
    t.mock.timers.tick(1); assert.equal(provider.connect.mock.callCount(), before + 1);
  }
  retry.confirmed(); retry.schedule(1006);
  t.mock.timers.tick(1000); assert.equal(provider.connect.mock.callCount(), 7);
  retry.dispose();
});

test('terminal access errors cancel an older pending retry and dispose stops future retries', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const provider = { shouldConnect: true, connect: t.mock.fn() }, retry = createCollaborationRetry(provider, () => 0);
  retry.schedule(1013); retry.schedule(4403);
  t.mock.timers.tick(20_000); assert.equal(provider.connect.mock.callCount(), 0);
  retry.schedule(1006); retry.dispose(); retry.schedule(1013);
  t.mock.timers.tick(20_000); assert.equal(provider.connect.mock.callCount(), 0);
});

test('retry jitter spreads connections and confirmation cancels obsolete timers', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const provider = { shouldConnect: true, connect: t.mock.fn() }, retry = createCollaborationRetry(provider, () => 0.5);
  retry.schedule(1013); t.mock.timers.tick(1249); assert.equal(provider.connect.mock.callCount(), 0);
  t.mock.timers.tick(1); assert.equal(provider.connect.mock.callCount(), 1);
  retry.schedule(1013); retry.confirmed(); t.mock.timers.tick(20_000);
  assert.equal(provider.connect.mock.callCount(), 1); retry.dispose();
});
