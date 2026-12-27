import { useCallback, useEffect, useRef, useState } from 'react';
import { accountChanged, getRegisteredAccountId } from '../../profile/api/registrationApi';
import {
  boardSessionChanged, boardSessionChecking, captureBoardSessionGeneration, currentBoardSession,
  isSameBoardMember, type BoardSession,
} from '../api/anonymousSession';
import { metadataChanged } from '../api/metadataEvents';
import { fetchBoardAccess, type BoardAccess } from '../api/workflowApi';
import { accessFailure, type AccessFailure } from './BoardAccessPanel';

type Pause = 'checking' | 'network' | 'server';
type Check = (interrupted?: boolean, confirmation?: Promise<BoardSession>) => Promise<boolean>;

export function useBoardRecovery(
  boardId: string,
  enabled: boolean,
  apply: (value: BoardAccess) => void,
  deny: (cause: AccessFailure) => void,
) {
  const [pause, setPause] = useState<Pause>();
  const [shield, setShield] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState(0);
  const check = useRef<Check | null>(null);
  const refreshRole = useCallback(() => check.current?.() ?? Promise.resolve(false), []);
  const recover = useCallback(() => { void check.current?.(true); }, []);

  // The execution API can reject requests even while the board API is healthy.
  // Count one failure per subscription, not every simultaneous HTTP/socket error.
  const lastRunDenial = useRef<{ key: number; at: number } | undefined>(undefined);
  const [runsPaused, setRunsPaused] = useState(false);
  const recoverRuns = useCallback(() => {
    const last = lastRunDenial.current;
    if (last?.key === recoveryKey) return;
    const at = Date.now();
    if (last && at - last.at < 10000) setRunsPaused(true);
    lastRunDenial.current = { key: recoveryKey, at };
    recover();
  }, [recover, recoveryKey]);
  const retryRuns = async () => {
    if (!await refreshRole()) return;
    lastRunDenial.current = undefined;
    setRunsPaused(false);
  };

  useEffect(() => {
    const accountId = getRegisteredAccountId();
    if (!enabled || !accountId) return;
    const member = accountId;
    const generation = captureBoardSessionGeneration();
    let active = true;
    let pending: { controller: AbortController; result: Promise<boolean> } | undefined;
    let interrupted = false;
    let lastResume = 0;
    let cooldown = 0;

    const sameMember = () => getRegisteredAccountId() === member &&
      captureBoardSessionGeneration() === generation &&
      currentBoardSession()?.kind === 'member' && currentBoardSession()?.principalId === member;
    const cancel = () => {
      pending?.controller.abort();
      pending = undefined;
    };
    const stop = (cause: AccessFailure) => {
      active = false;
      cancel();
      deny(cause);
    };
    const identity = () => { if (active && !sameMember()) stop('expired'); };
    const suspend = () => {
      interrupted = true;
      setShield(true);
      setPause('checking');
    };

    function delay(ms: number, signal: AbortSignal) {
      return new Promise<void>(resolve => {
        const timer = window.setTimeout(resolve, ms);
        signal.addEventListener('abort', () => {
          window.clearTimeout(timer);
          resolve();
        }, { once: true });
      });
    }

    async function verify(signal: AbortSignal, confirmation?: Promise<BoardSession>) {
      // Separate sockets can reject the old cookie a moment apart. Coalesce the
      // second check, backing off only if the new sockets also keep closing.
      if (interrupted && cooldown > 0) {
        await delay(cooldown, signal);
        if (signal.aborted) return false;
      }
      // Give a replaced login cookie one opportunity to settle. Never retry a write.
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const session = !attempt && confirmation ? await confirmation : undefined;
          const verified = session ? session.kind === 'member' && session.principalId === member
            : !interrupted || await isSameBoardMember(member, signal);
          if (!verified) {
            if (!signal.aborted) stop('expired');
            return false;
          }
          if (signal.aborted) return false;
          const value = await fetchBoardAccess(boardId, member, signal);
          if (signal.aborted) return false;
          if (!sameMember()) { stop('expired'); return false; }
          apply(value);
          if (interrupted) {
            interrupted = false;
            lastResume = Date.now();
            setRecoveryKey(key => key + 1);
          }
          setPause(undefined);
          setShield(false);
          return true;
        } catch (error) {
          if (signal.aborted) return false;
          const cause = accessFailure(error, true);
          if (cause === 'network' || cause === 'server') {
            setPause(cause);
            return false;
          }
          if (attempt || !sameMember()) {
            stop(sameMember() ? cause : 'expired');
            return false;
          }
          suspend();
          await delay(800, signal);
          if (signal.aborted) return false;
        }
      }
      return false;
    }

    const request: Check = (lost = false, confirmation) => {
      if (!active) return Promise.resolve(false);
      if (!sameMember()) { stop('expired'); return Promise.resolve(false); }
      // A request started before a socket was refused cannot release the lock.
      if (lost && !interrupted) {
        cancel();
        suspend();
        cooldown = Date.now() - lastResume < 2000 ? Math.min(10000, cooldown * 2 || 500) : 0;
      }
      if (pending) return pending.result;
      if (!navigator.onLine) { setPause('network'); return Promise.resolve(false); }
      const controller = new AbortController();
      const result = verify(controller.signal, confirmation).finally(() => {
        if (pending?.controller === controller) pending = undefined;
      });
      pending = { controller, result };
      return result;
    };
    check.current = request;
    const refresh = () => { void request(); };
    const checking = (event: Event) => {
      void request(true, (event as CustomEvent<Promise<BoardSession>>).detail);
    };
    const visible = () => { if (document.visibilityState === 'visible') refresh(); };
    const offline = () => { cancel(); setPause('network'); };
    const events = [metadataChanged, 'focus', 'online', 'pageshow'];
    const identityEvents = [accountChanged, boardSessionChanged, 'storage'];
    for (const event of events) window.addEventListener(event, refresh);
    for (const event of identityEvents) window.addEventListener(event, identity);
    window.addEventListener('offline', offline);
    window.addEventListener(boardSessionChecking, checking);
    document.addEventListener('visibilitychange', visible);
    refresh();
    return () => {
      active = false;
      cancel();
      check.current = null;
      for (const event of events) window.removeEventListener(event, refresh);
      for (const event of identityEvents) window.removeEventListener(event, identity);
      window.removeEventListener('offline', offline);
      window.removeEventListener(boardSessionChecking, checking);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [boardId, enabled, apply, deny]);

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => void refreshRole(), pause ? 10000 : 30000);
    return () => window.clearInterval(timer);
  }, [enabled, pause, refreshRole]);

  return { pause, shield, refreshRole, recover, recoveryKey, recoverRuns, runsPaused, retryRuns };
}
