import { useEffect, useState } from 'react';
import { watchRunEvents } from './runEventWatch';
import { fetchExecution, readExecutionJson } from './executionApi';

export type BoardRunSummary = {
  id: string;
  status: 'queued' | 'running' | 'success' | 'failed' | 'cancelled';
  executorName: string;
  cancelledByName?: string;
  createdAt?: string;
  startedAt?: string;
  finishedAt?: string;
  targetNodeId?: string;
  snapshotVersion?: { boardRevision: number; workflowRevision: number };
  nodes: { nodeId: string; status: string; executions: number; outputCounts: Record<string, number> }[];
  edges: { id: string; source: string; target: string; sourceHandle?: string }[];
};

// Execution API owns this short-lived state. Never put run data into the Yjs board.
export function useBoardRunSummaries(base: string, boardId: string, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<{ base: string; boardId: string; signature: string; runs: BoardRunSummary[] }>();
  useEffect(() => {
    setSnapshot(undefined);
    if (!enabled) return;
    const controller = new AbortController();
    const poll = async () => {
      let delay = document.visibilityState === 'visible' ? 1200 : 5000;
      try {
        const response = await fetchExecution(base, `/boards/${encodeURIComponent(boardId)}/runs/live`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403 || response.status === 404) {
          setSnapshot(undefined);
          return null;
        }
        if (!response.ok) throw Error(`HTTP ${response.status}`);
        const value = await readExecutionJson(response);
        if (!controller.signal.aborted && Array.isArray(value.runs)) {
          const signature = JSON.stringify(value.runs);
          setSnapshot(previous => previous?.base === base && previous.boardId === boardId && previous.signature === signature
            ? previous : { base, boardId, signature, runs: value.runs });
        }
      } catch {
        if (controller.signal.aborted) return;
        setSnapshot(undefined);
        delay = -5000;
      }
      return delay;
    };
    const stop = watchRunEvents({base, boardId, poll, onDenied: () => {controller.abort(); setSnapshot(undefined);}});
    return () => { controller.abort(); stop(); };
  }, [base, boardId, enabled]);
  return enabled && snapshot?.base === base && snapshot.boardId === boardId ? snapshot.runs : EMPTY_RUNS;
}

const EMPTY_RUNS: BoardRunSummary[] = [];
