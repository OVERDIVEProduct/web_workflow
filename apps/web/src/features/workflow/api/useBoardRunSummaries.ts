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
  const [runs, setRuns] = useState<BoardRunSummary[]>([]);
  useEffect(() => {
    if (!enabled) { setRuns([]); return; }
    const controller = new AbortController();
    const poll = async () => {
      let delay = document.visibilityState === 'visible' ? 1200 : 5000;
      try {
        const response = await fetchExecution(base, `/boards/${encodeURIComponent(boardId)}/runs/live`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403 || response.status === 404) {
          setRuns([]);
          return null;
        }
        if (!response.ok) throw Error(`HTTP ${response.status}`);
        const value = await readExecutionJson(response);
        if (!controller.signal.aborted && Array.isArray(value.runs)) setRuns(value.runs);
      } catch {
        if (controller.signal.aborted) return;
        setRuns([]);
        delay = -5000;
      }
      return delay;
    };
    const stop = watchRunEvents({base, boardId, poll, onDenied: () => {controller.abort(); setRuns([]);}});
    return () => { controller.abort(); stop(); };
  }, [base, boardId, enabled]);
  return runs;
}
