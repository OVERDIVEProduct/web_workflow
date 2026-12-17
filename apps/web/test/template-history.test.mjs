import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { previewHistory } from '../src/features/workflow/collaboration/previewHistory.ts';
import { templateMutationIssue } from '../../../packages/shared/src/templateAccess.js';
import { projectYjsGraph } from '../../../packages/shared/src/yjsDurability.js';

test('復原與重做可先驗證，預覽不改變原 CRDT 或原操作堆疊', () => {
  const doc = new Y.Doc();
  const nodes = doc.getMap('nodes'); doc.getMap('edges'); doc.getMap('templateGroups');
  const manager = new Y.UndoManager(nodes, { captureTimeout: 0 });
  const entry = new Y.Map();
  entry.set('base', JSON.stringify({ type: 'stickyNote', data: { templateAccess: { templateId: 'mind-map', origin: 'created' } } }));
  entry.set('label', '舊內容'); entry.set('x', 0); entry.set('y', 0); nodes.set('node', entry);
  const before = Y.encodeStateAsUpdate(doc);
  const undo = previewHistory(doc, manager, 'undo', true);
  assert.equal(undo.nodes.length, 0);
  assert.deepEqual(Y.encodeStateAsUpdate(doc), before); assert.equal(manager.undoStack.length, 1);
  manager.undo();
  const redo = previewHistory(doc, manager, 'redo', true);
  assert.equal(redo.nodes.length, 1);
  assert.equal(templateMutationIssue(projectYjsGraph(doc, true), redo)?.reason, 'add');
  assert.equal(nodes.size, 0); assert.equal(manager.redoStack.length, 1);
  manager.destroy(); doc.destroy();
});
