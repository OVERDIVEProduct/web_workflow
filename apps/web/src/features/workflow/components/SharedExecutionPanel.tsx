import { useEffect, useRef, useState } from 'react';
import ExecutionPanel, { type WorkflowRun } from './ExecutionPanel';
import { watchRunEvents } from '../api/runEventWatch';
import { fetchExecution, readExecutionJson } from '../api/executionApi';
import { hasRunResult } from './executionResults';

// A separate read-only result viewer: never feed another user's results into
// local execution history, reusable upstream cache, Pin Data or the Yjs document.
export default function SharedExecutionPanel({ base, boardId, runId, canCancel, onClose }: {
  base: string; boardId: string; runId: string; canCancel: boolean; onClose: () => void;
}) {
  const [run, setRun] = useState<WorkflowRun | null>(null);
  const [followRunId, setFollowRunId] = useState<string>();
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const refreshRun = useRef<(() => Promise<void>) | undefined>(undefined);
  const path = `/boards/${encodeURIComponent(boardId)}/runs/${encodeURIComponent(runId)}`;
  useEffect(() => {
    const controller = new AbortController();
    let revision: number | undefined;
    let terminal = false;
    const poll = async () => {
      let delay = !terminal && document.visibilityState === 'visible' ? 1200 : 5000;
      try {
        const response = await fetchExecution(base, revision === undefined ? path : `${path}?revision=${revision}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) });
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          setRun(null); setError('執行紀錄已過期或沒有存取權限。'); return null;
        }
        if (!response.ok) throw Error('無法查詢執行結果。');
        const value = await readExecutionJson(response);
        if (controller.signal.aborted) return;
        if (value.id !== runId) throw Error('執行結果格式錯誤。');
        if (!value.unchanged) {
          if (!hasRunResult(value, runId)) throw Error('執行結果格式錯誤。');
          revision = typeof value.revision === 'number' ? value.revision : undefined;
          setRun(value);
          terminal = ['success', 'failed', 'cancelled'].includes(value.status);
          if (!terminal) setFollowRunId(runId);
          if (terminal) setCancelling(false);
        }
        setError('');
      } catch {
        if (controller.signal.aborted) return;
        revision = undefined; setRun(null); setCancelling(false); setError('無法查詢執行結果，稍後重試。'); delay = -5000;
      }
      return delay;
    };
    const stop = watchRunEvents({base, boardId, runId, poll, onDenied: () => {controller.abort(); setRun(null); setCancelling(false); setError("執行紀錄已過期或沒有存取權限。");}});
    refreshRun.current = stop.refresh;
    return () => { refreshRun.current = undefined; controller.abort(); stop(); };
  }, [base, boardId, path, runId, attempt]);
  const active = Boolean(run && ['queued', 'running'].includes(run.status));
  async function cancel() {
    if (!canCancel || !active || cancelling || !window.confirm('確定取消這次執行？已完成的外部操作不會復原。')) return;
    const refresh = refreshRun.current;
    setCancelling(true);
    try {
      const response = await fetchExecution(base, `${path}/cancel`, { method: 'POST', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw Error('無法取消執行。');
      const result = await readExecutionJson(response);
      if (refreshRun.current !== refresh) return;
      if (!result.cancelling) setCancelling(false);
      void refresh?.();
    } catch {
      if (refreshRun.current !== refresh) return;
      setCancelling(false); setError('無法取消執行，請確認權限及連線。');
    }
  }
  return <ExecutionPanel run={run} followRunId={followRunId} previousRuns={[]} error={error} onClose={onClose}
    onCancel={() => void cancel()} active={active && canCancel && !cancelling}
    staleNodeIds={new Set()} onRetry={error ? () => setAttempt(value => value + 1) : undefined} />;
}
