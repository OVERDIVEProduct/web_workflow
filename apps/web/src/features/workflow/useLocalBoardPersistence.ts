import type {DemoConfirmation} from './demo/useDemoConfirmation';
import {createConfirmedNavigation} from './confirmLinkNavigation';
import {getPreferences} from '../preferences/preferences';
import {t} from '../preferences/translations';
import { useCallback, useEffect, useRef, useState } from 'react';
import { cleanLocalDocument, writeLocalDocument } from './localBoardStore';
import type { WorkflowDocument } from './types/workflow';

export function useLocalBoardPersistence(enabled: boolean, document: WorkflowDocument, confirmNavigation: DemoConfirmation) {
  const [status, setStatus] = useState<'pending' | 'saved' | 'error'>('pending');
  const desired = useRef<WorkflowDocument | null>(null);
  const last = useRef('');
  const committed = useRef('');
  const inFlight = useRef(0);
  const scheduled = useRef<{ signature: string; result: Promise<boolean> } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alive = useRef(true);
  const flush = useCallback(async (current?: WorkflowDocument): Promise<boolean> => {
    clearTimeout(timer.current);
    if (current) {
      const clean = cleanLocalDocument(current);
      desired.current = clean;
      last.current = JSON.stringify(clean);
    }
    const next = desired.current;
    if (!next) return true;
    const signature = JSON.stringify(next);
    if (!inFlight.current && signature === committed.current) { if(alive.current) setStatus('saved'); return true; }
    if (scheduled.current?.signature === signature) return scheduled.current.result;
    if (alive.current) setStatus('pending');
    inFlight.current++;
    const result = (async () => {
      try {
        await writeLocalDocument(next);
        committed.current = signature;
        try { localStorage.setItem(`overdrive:board-updated:${next.id}`,String(Date.now())); } catch { /* document is already committed */ }
        if (alive.current && last.current === signature) setStatus('saved');
        return true;
      } catch {
        if (alive.current && last.current === signature) setStatus('error');
        return false;
      } finally { inFlight.current--; }
    })();
    const entry = { signature, result };
    scheduled.current = entry;
    try { return await result; }
    finally { if (scheduled.current === entry) scheduled.current = null; }
  }, []);
  useEffect(() => {
    alive.current = true;
    const warn = (event: BeforeUnloadEvent) => {
      if (inFlight.current || last.current !== committed.current) { event.preventDefault(); event.returnValue = ''; }
    };
    const navigation = new AbortController();
    const confirmLink = createConfirmedNavigation(signal => confirmNavigation(t(getPreferences().language, 'localBoardLeaveConfirm'), signal), navigation.signal);
    const guard = (event: MouseEvent) => {
      if ((!inFlight.current && last.current === committed.current) || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey) return;
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!anchor || anchor.hasAttribute('download') || (anchor.target && anchor.target !== '_self')) return;
      confirmLink(event, anchor);
    };
    if (enabled) { window.addEventListener('beforeunload', warn); window.document.addEventListener('click',guard,true); }
    return () => { navigation.abort(); alive.current = false; window.removeEventListener('beforeunload', warn); window.document.removeEventListener('click',guard,true); void flush(); };
  }, [enabled, flush, confirmNavigation]);
  useEffect(() => {
    if (!enabled) return;
    const clean = cleanLocalDocument(document);
    const signature = JSON.stringify(clean);
    if (signature === last.current) return;
    desired.current = clean; last.current = signature;
    setStatus('pending'); clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 500);
  }, [enabled, document, flush]);
  return { status, flush };
}
