import { useEffect, useRef, useState } from 'react';
import ExecutionPanel, { type WorkflowRun } from './ExecutionPanel';
import { watchRunEvents } from '../api/runEventWatch';
import { fetchExecution, readExecutionJson } from '../api/executionApi';
import { isTerminalRun } from '../api/runLifecycle';
import { usePreferences } from '../../preferences/preferences';
import { t, type TranslationKey } from '../../preferences/translations';
import { hasRunResult } from './executionResults';
import { useDemoConfirmation } from '../demo/useDemoConfirmation';

// A separate read-only result viewer: never feed another user's results into
// local execution history, reusable upstream cache, Pin Data or the Yjs document.
export default function SharedExecutionPanel({ base, boardId, runId, canCancel, onClose, follow, nodeId, paused, onAccessLost, recoveryKey }: {
  base: string; boardId: string; runId: string; canCancel: boolean; onClose: () => void;
  follow?: boolean; nodeId?: string; paused?: boolean; onAccessLost?: () => void; recoveryKey?: number;
}) {
  const {confirm, confirmation} = useDemoConfirmation();
  const [run, setRun] = useState<WorkflowRun | null>(null);
  const { language } = usePreferences();
  const [error, setError] = useState<TranslationKey>();
  const [cancelling, setCancelling] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const refreshRun = useRef<(() => Promise<void>) | undefined>(undefined);
  const path = `/boards/${encodeURIComponent(boardId)}/runs/${encodeURIComponent(runId)}`;
  useEffect(() => {
    if (paused) {
      setRun(null);
      setError(undefined);
      setCancelling(false);
      return;
    }
    const controller = new AbortController();
    const unavailable = (reason: TranslationKey) => {
      setRun(null);
      setCancelling(false);
      setError(reason);
      return null;
    };
    let revision: number | undefined;
    let terminal = false;
    const poll = async () => {
      try {
        const response = await fetchExecution(base, revision === undefined ? path : `${path}?revision=${revision}`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        }, onAccessLost);
        if (controller.signal.aborted) return;
        if ([401, 403].includes(response.status)) return unavailable('runAccessLost');
        if ([404, 410].includes(response.status)) return unavailable('runExpired');
        if (!response.ok) throw Error('Run request failed');
        const value = await readExecutionJson(response);
        if (controller.signal.aborted) return;
        if (value.id !== runId || (value.unchanged && revision === undefined)) return unavailable('invalidRunData');
        if (!value.unchanged) {
          if (!hasRunResult(value, runId)) return unavailable('invalidRunData');
          revision = typeof value.revision === 'number' ? value.revision : undefined;
          setRun(value);
          terminal = isTerminalRun(value.status);
          if (terminal) setCancelling(false);
        }
        setError(undefined);
        return !terminal && document.visibilityState === 'visible' ? 1200 : 5000;
      } catch {
        if (controller.signal.aborted) return;
        revision = undefined;
        unavailable('runRetrying');
        return -5000;
      }
    };
    const stop = watchRunEvents({base, boardId, runId, poll, onDenied: () => {
      if (controller.signal.aborted) return;
      controller.abort();
      unavailable('runAccessLost');
      onAccessLost?.();
    }});
    refreshRun.current = stop.refresh;
    return () => { refreshRun.current = undefined; controller.abort(); stop(); };
  }, [base, boardId, path, runId, attempt, paused, onAccessLost, recoveryKey]);
  const active = Boolean(run && run.id === runId && ['queued', 'running'].includes(run.status));
  const cancellationScope = useRef<AbortController | null>(null);
  const cancellationInFlight = useRef(false);
  useEffect(() => {
    const scope = new AbortController();
    cancellationScope.current = scope;
    if (!canCancel || !active || paused) scope.abort();
    return () => { scope.abort(); };
  }, [base, path, canCancel, active, paused, attempt, recoveryKey]);
  async function cancel() {
    const scope = cancellationScope.current;
    if (!canCancel || !active || paused || cancelling || cancellationInFlight.current || !scope || scope.signal.aborted) return;
    const refresh = refreshRun.current;
    if (!await confirm(t(language, 'runCancelConfirm'), scope.signal) || scope.signal.aborted ||
      cancellationScope.current !== scope || refreshRun.current !== refresh || cancellationInFlight.current) return;
    cancellationInFlight.current = true;
    setCancelling(true);
    try {
      const response = await fetchExecution(base, `${path}/cancel`, { method: 'POST', signal: AbortSignal.any([scope.signal, AbortSignal.timeout(10000)]) });
      if (!response.ok) throw Error('Cancellation rejected');
      const result = await readExecutionJson(response);
      if (scope.signal.aborted || refreshRun.current !== refresh) return;
      if (!result.cancelling) setCancelling(false);
      void refresh?.();
    } catch {
      if (scope.signal.aborted || refreshRun.current !== refresh) return;
      setCancelling(false); setError('cancelExecutionFailed');
    } finally { cancellationInFlight.current = false; }
  }
  const pendingMessage = paused ? t(language, 'runReconnecting')
    : error === 'runRetrying' ? t(language, error) : !run && !error ? t(language, 'runLoading') : undefined;
  return <>{confirmation}<ExecutionPanel key={nodeId} run={paused ? null : run} previousRuns={[]}
    requestedNodeId={nodeId} followRunId={follow ? runId : undefined} pendingMessage={pendingMessage}
    error={error && !pendingMessage ? t(language, error) : ''} onClose={onClose}
    onCancel={canCancel ? () => void cancel() : undefined} active={active && !cancelling && !paused}
    staleNodeIds={new Set()} onRetry={error === 'runRetrying' || error === 'cancelExecutionFailed'
      ? () => setAttempt(value => value + 1) : undefined} /></>;
}
