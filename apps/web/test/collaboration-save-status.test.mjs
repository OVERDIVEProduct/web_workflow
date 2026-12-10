import test from 'node:test';
import assert from 'node:assert/strict';
import { DurabilityTracker } from '../../../packages/shared/src/yjsDurability.js';
const receipt = (id, revision = 1) => ({ id, updateSeq: revision, boardRevision: revision, moduleRevisions: { canvas: revision, workflow: revision } });

test('S4: sync alone is not a saved state; ACK cannot confirm a newer edit', () => {
  const tracker = new DurabilityTracker(); tracker.synced(); assert.equal(tracker.saved, false);
  tracker.change(); const first = tracker.begin(); tracker.change();
  assert.equal(tracker.begin(), null); assert.equal(tracker.acknowledge(receipt(first.id)), true);
  assert.equal(tracker.dirty, true); assert.equal(tracker.saved, false);
  const second = tracker.begin(); assert.equal(tracker.acknowledge(receipt(first.id)), false);
  assert.equal(tracker.acknowledge(receipt(second.id, 2)), true); assert.equal(tracker.saved, true);
});
test('S4: reconnect retains unconfirmed generation and rejects stale/malformed acknowledgements', () => {
  const tracker = new DurabilityTracker(); tracker.synced(); tracker.change(); const old = tracker.begin();
  tracker.reconnect(); assert.equal(tracker.dirty, true); assert.equal(tracker.saved, false); assert.equal(tracker.begin(), null);
  tracker.synced(); const current = tracker.begin(); assert.equal(tracker.acknowledge(receipt(old.id)), false); assert.equal(tracker.acknowledge({ id: current.id }), false);
  assert.equal(tracker.acknowledge(receipt(current.id)), true); assert.equal(tracker.saved, true);
  tracker.reconnect(); assert.equal(tracker.saved, false); assert.equal(tracker.dirty, false);
});
