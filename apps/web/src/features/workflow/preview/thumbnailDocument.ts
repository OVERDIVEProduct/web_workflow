import { fetchWorkflowDocument } from '../api/workflowApi';
import { readLocalDocument } from '../localBoardStore';
import type { Board } from '../boardState';
import type { WorkflowDocument } from '../types/workflow';

// Bound concurrent reads without retaining private graph data between pages/accounts.
let active = 0;
const pending: Array<() => void> = [];

export function loadThumbnailDocument(board: Board, signal: AbortSignal): Promise<WorkflowDocument | null> {
  return new Promise((resolve, reject) => {
    const run = () => {
      if (signal.aborted) { reject(signal.reason); return; }
      active++;
      const read = board.storage === 'server'
        ? fetchWorkflowDocument(board.id, signal).then(result => result?.document ?? null)
        : board.storage === 'local' ? readLocalDocument(board.id).then(result => result ?? null)
          : Promise.resolve(null);
      void read.then(resolve, reject).finally(() => {
        active--;
        while (active < 4 && pending.length) pending.shift()?.();
      });
    };
    if (active < 4) run(); else pending.push(run);
  });
}
