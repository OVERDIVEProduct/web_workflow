import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

// WorkflowPage keys the editor by board id. No lock state belongs in the document.
export function useBoardLock(workflowId: string, readOnly: boolean, session = "") {
  const [lockedBoard, setLockedBoard] = useState<string>();
  const isBoardLocked = lockedBoard === workflowId;
  const canEditBoard = !readOnly && !isBoardLocked;
  // A delayed callback from before a lock must stay invalid even after unlocking.
  const generation = useMemo(() => ({}), [workflowId, isBoardLocked, readOnly, session]);
  const current = useRef<object | null>(null);
  useLayoutEffect(() => {
    current.current = generation;
    return () => { current.current = null; };
  }, [generation]);
  const mayWrite = useCallback(() => canEditBoard && current.current === generation,
    [canEditBoard, generation]);
  const toggle = () => {
    if (current.current !== generation) return;
    current.current = null;
    setLockedBoard(isBoardLocked ? undefined : workflowId);
  };
  return { isBoardLocked, canEditBoard, mayWrite, toggle };
}

export function selectionOnly<T extends { id: string; selected?: boolean }>(before: T[], changes: { id: string; selected: boolean }[]) {
  if (!changes.length) return before;
  const selected = new Map(changes.map(item => [item.id, item.selected]));
  let changed = false;
  const result = before.map(item => {
    const value = selected.get(item.id);
    if (!selected.has(item.id) || Boolean(value) === Boolean(item.selected)) return item;
    changed = true;
    return { ...item, selected: value };
  });
  return changed ? result : before;
}
