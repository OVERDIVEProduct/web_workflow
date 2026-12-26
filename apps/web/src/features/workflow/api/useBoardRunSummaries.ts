import { useEffect, useEffectEvent, useState } from 'react';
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
type SummaryScope = { base: string; boardId: string; recoveryKey: number };

// Execution API owns this short-lived state. Never put run data into the Yjs board.
export function useBoardRunSummaries(
  base: string, boardId: string, enabled: boolean, recoveryKey = 0, onAccessLost?: () => void,
) {
  const [snapshot, setSnapshot] = useState<SummaryScope & { status: SummaryState; signature?: string; runs: BoardRunSummary[] }>();
  const notifyAccessLost = useEffectEvent((scope: SummaryScope) => {
    if (enabled && scope.base === base && scope.boardId === boardId && scope.recoveryKey === recoveryKey) onAccessLost?.();
  });
  useEffect(() => {
    setSnapshot(undefined);
    if (!enabled) return;
    const controller = new AbortController();
    const scope = { base, boardId, recoveryKey };
    const clear = (status: SummaryState) => setSnapshot({ ...scope, status, runs: EMPTY_RUNS });
    const onDenied = () => {
      if (controller.signal.aborted) return;
      controller.abort();
      clear('denied');
      notifyAccessLost(scope);
    };
    const poll = async () => {
      let delay = document.visibilityState === 'visible' ? 1200 : 5000;
      try {
        const response = await fetchExecution(base, `/boards/${encodeURIComponent(boardId)}/runs/live`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        }, onAccessLost ? onDenied : undefined);
        if (controller.signal.aborted) return null;
        if (response.status === 401 || response.status === 403) {
          onDenied();
          return null;
        }
        if (response.status === 404) {
          clear('unavailable');
          return null;
        }
        if (!response.ok) throw Error(`HTTP ${response.status}`);
        const value = await readExecutionJson(response);
        if (!Array.isArray(value.runs)) throw Error('Invalid run summary');
        if (!controller.signal.aborted) {
          const signature = JSON.stringify(value.runs);
          setSnapshot(previous => previous?.base === base && previous.boardId === boardId
            && previous.recoveryKey === recoveryKey && previous.signature === signature
            ? previous : { ...scope, status: 'ready', signature, runs: value.runs });
        }
      } catch (error) {
        if (controller.signal.aborted) return null;
        if (error instanceof Error && 'status' in error && (error.status === 401 || error.status === 403)) {
          onDenied();
          return null;
        }
        clear('retrying');
        delay = -5000;
      }
      return delay;
    };
    const stop = watchRunEvents({ base, boardId, poll, onDenied });
    return () => { controller.abort(); stop(); };
  }, [base, boardId, enabled, recoveryKey]);
  return enabled && snapshot?.base === base && snapshot.boardId === boardId && snapshot.recoveryKey === recoveryKey
    ? snapshot : { status: 'loading' as const, runs: EMPTY_RUNS };
}

const EMPTY_RUNS: BoardRunSummary[] = [];
