import test from 'node:test';
import assert from 'node:assert/strict';
import { getBoardFrame } from '../src/components/landing/heroTimeline.ts';

test('resize pointer stays on the actual handle, anchor stays fixed and port stays centered', () => {
  for (let t = 6.35; t <= 7.5; t += .01) {
    const frame = getBoardFrame(t, true);
    assert.deepEqual(frame.cursor, frame.handle);
    assert.equal(frame.second.x, 370);
    assert.equal(frame.second.y, 88);
    assert.equal(frame.target.y, 88 + frame.second.height / 2);
    assert.equal(frame.target.x, frame.second.x);
  }
});

test('drag keeps the original grab offset and connection finishes only on release', () => {
  for (let t = 4.8; t <= 5.6; t += .01) {
    const frame = getBoardFrame(t, false);
    assert.ok(Math.abs(frame.cursor.x - frame.second.x - 80) < 1e-9);
    assert.ok(Math.abs(frame.cursor.y - frame.second.y - 80) < 1e-9);
  }
  assert.deepEqual(getBoardFrame(6.4, false).cursor, { x: 260, y: 168 });
  assert.equal(getBoardFrame(7.4, false).connected, false);
  assert.equal(getBoardFrame(7.4, false).snap, true);
  const released = getBoardFrame(7.45, false);
  assert.deepEqual(released.cursor, released.target);
  assert.equal(released.connected, true);
});

test('pointer movement stays continuous at all phase boundaries', () => {
  for (const shapes of [true, false]) {
    let previous = getBoardFrame(0, shapes).cursor;
    for (let i = 1; i <= 10500; i++) {
      const next = getBoardFrame(i / 1000, shapes).cursor;
      assert.ok(Math.hypot(next.x - previous.x, next.y - previous.y) < 1, `jump at ${i / 1000}, shapes=${shapes}`);
      previous = next;
    }
  }
});
