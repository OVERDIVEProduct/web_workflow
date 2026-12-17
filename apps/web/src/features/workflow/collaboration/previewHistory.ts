import * as Y from 'yjs';
import { projectYjsGraph } from '../../../../../../packages/shared/src/yjsDurability.js';

/** Evaluate history in an isolated document before the real CRDT can emit writes. */
export function previewHistory(doc: Y.Doc, source: Y.UndoManager, direction: 'undo' | 'redo', groups: boolean) {
  const candidate = new Y.Doc({ gc: false });
  let manager: Y.UndoManager | undefined;
  try {
    const scopes = [candidate.getMap('nodes'), candidate.getMap('edges')];
    if (groups) scopes.push(candidate.getMap('templateGroups'));
    Y.applyUpdate(candidate, Y.encodeStateAsUpdate(doc));
    manager = new Y.UndoManager(scopes, { captureTimeout: 0 });
    // Stack items contain CRDT ID sets; copy metadata so the preview cannot mutate live history.
    manager.undoStack = source.undoStack.map(item => ({ ...item, meta: new Map(item.meta) }));
    manager.redoStack = source.redoStack.map(item => ({ ...item, meta: new Map(item.meta) }));
    manager[direction]();
    return projectYjsGraph(candidate, groups);
  } finally { manager?.destroy(); candidate.destroy(); }
}
