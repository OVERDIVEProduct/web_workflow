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

type SummaryState = 'loading' | 'ready' | 'retrying' | 'denied' | 'unavailable';

// Execution API owns this short-lived state. Never put run data into the Yjs board.
export function useBoardRunSummaries(base: string, boardId: string, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<{ base: string; boardId: string; status: SummaryState; signature?: string; runs: BoardRunSummary[] }>();
  useEffect(() => {
    setSnapshot(undefined);
    if (!enabled) return;
    const controller = new AbortController();
    const clear = (status: SummaryState) => setSnapshot({ base, boardId, status, runs: EMPTY_RUNS });
    const poll = async () => {
      let delay = document.visibilityState === 'visible' ? 1200 : 5000;
      try {
        const response = await fetchExecution(base, `/boards/${encodeURIComponent(boardId)}/runs/live`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403 || response.status === 404) {
          clear(response.status === 404 ? 'unavailable' : 'denied');
          return null;
        }
        if (!response.ok) throw Error(`HTTP ${response.status}`);
        const value = await readExecutionJson(response);
        if (!Array.isArray(value.runs)) throw Error('Invalid run summary');
        if (!controller.signal.aborted) {
          const signature = JSON.stringify(value.runs);
          setSnapshot(previous => previous?.base === base && previous.boardId === boardId && previous.signature === signature
            ? previous : { base, boardId, status: 'ready', signature, runs: value.runs });
        }
      } catch {
        if (controller.signal.aborted) return;
        clear('retrying');
        delay = -5000;
      }
      return delay;
    };
    const stop = watchRunEvents({base, boardId, poll, onDenied: () => {controller.abort(); clear('denied');}});
    return () => { controller.abort(); stop(); };
  }, [base, boardId, enabled]);
  return enabled && snapshot?.base === base && snapshot.boardId === boardId
    ? snapshot : { status: 'loading' as const, runs: EMPTY_RUNS };
}

const EMPTY_RUNS: BoardRunSummary[] = [];
