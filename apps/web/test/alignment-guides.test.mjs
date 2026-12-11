import test from 'node:test';
import assert from 'node:assert/strict';
import { alignmentBounds, findAlignmentGuides, snapDraggedAnnotations } from '../src/features/workflow/alignmentGuides.ts';
const node = (id, kind, x, y, width, height, extra = {}) => ({ id, type: 'stickyNote', position: { x, y },
  measured: { width, height }, data: { label: '', config: { kind } }, ...extra });

test('mixed annotation sizes use actual bounds and preview centers without mutation', () => {
  const shape = node('shape', 'shape', 0, 0, 160, 160), text = node('text', 'text', 300, 60, 200, 40);
  const before = JSON.stringify([shape, text]);
  assert.equal(alignmentBounds(text).height, 40);
  assert.deepEqual(findAlignmentGuides([shape], [text], 1, true), [{ x1: 0, x2: 500, y1: 80, y2: 80 }]);
  assert.equal(JSON.stringify([shape, text]), before);
});

test('preview and drag lines cover horizontal/vertical centers and drag edges', () => {
  const a = node('a', 'sticky', 0, 0, 160, 160), b = node('b', 'shape', 300, 0, 160, 160);
  assert.equal(findAlignmentGuides([a], [b], 1, true).length, 1);
  const drag = findAlignmentGuides([a], [b]);
  assert.ok([0, 80, 160].every(y => drag.some(line => line.y1 === y && line.y2 === y)));
  b.position = { x: 0, y: 300 };
  assert.deepEqual(findAlignmentGuides([a], [b], 1, true), [{ x1: 80, x2: 80, y1: 0, y2: 460 }]);
});

test('near alignment uses a constant screen tolerance and never snaps positions', () => {
  const a = node('a', 'shape', 0, 0, 160, 160), b = node('b', 'shape', 300, 4, 160, 160);
  assert.equal(findAlignmentGuides([a], [b], 1, true).length, 0);
  assert.equal(findAlignmentGuides([a], [b], 0.5, true).length, 1);
  assert.deepEqual(b.position, { x: 300, y: 4 });
});

test('hidden, workflow, self and distant unaligned objects do not produce guides', () => {
  const a = node('a', 'shape', 0, 0, 160, 160);
  assert.deepEqual(findAlignmentGuides([a], [a, node('b', 'shape', 300, 0, 160, 160, { hidden: true }),
    node('c', 'shape', 300, 0, 160, 160, { type: 'httpRequest' }), node('d', 'text', 333, 333, 200, 40)]), []);
});

test('snap within six screen pixels, release outside threshold, preserve originals', () => {
  const a = node('a', 'shape', 0, 5, 160, 160), b = node('b', 'text', 300, 60, 160, 40);
  const nodes = [a, b];
  assert.equal(snapDraggedAnnotations(nodes, new Set(['a']))[0].position.y, 0);
  assert.equal(a.position.y, 5);
  assert.equal(snapDraggedAnnotations(nodes, new Set(['a']), 2), nodes);
  a.position.y = 12;
  assert.equal(snapDraggedAnnotations(nodes, new Set(['a'])), nodes);
});

test('multi-selection snaps as one block and leaves neighbors, resize and workflow drags untouched', () => {
  const a = node('a', 'sticky', 0, 4, 160, 160), b = node('b', 'shape', 200, 4, 160, 160),
    c = node('c', 'text', 700, 60, 160, 40);
  const nodes = [a, b, c];
  const snapped = snapDraggedAnnotations(nodes, new Set(['a', 'b']));
  assert.deepEqual(snapped.slice(0, 2).map(n => n.position), [{ x: 0, y: 0 }, { x: 200, y: 0 }]);
  assert.equal(snapped[2], c);
  assert.equal(snapDraggedAnnotations([{ ...a, resizing: true }, b, c], new Set(['a']))[0].position.y, 4);
  assert.equal(snapDraggedAnnotations([{ ...a, type: 'httpRequest' }, b, c], new Set(['a', 'b']))[1].position.y, 4);
});
