import { useEffect, useMemo, useRef, useState } from 'react';
import { csrfAwareFetch as fetch } from '../security/csrf';
import { createPortal } from 'react-dom';
import { apiBaseUrl } from '../profile/api/apiBase';
import { Spotlight } from './Spotlight';
import { stepsFor, type Stage } from './steps';

type Props = { account: string; stage: Stage; editable?: boolean; n8n?: boolean };

async function request(account: string, action?: string) {
  const response = await fetch(apiBaseUrl + '/api/account/onboarding?account=' + encodeURIComponent(account), {
    credentials: 'include', signal: AbortSignal.timeout(6000),
    ...(action && { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }), keepalive: true }),
  });
  if (!response.ok) throw Error('Onboarding unavailable');
  return (await response.json()).stage;
}

export function Onboarding({ account, stage, editable = false, n8n = false }: Props) {
  const steps = useMemo(() => stepsFor(stage, editable, n8n), [stage, editable, n8n]);
  const [active, setActive] = useState(false);
  const [paused, setPaused] = useState(false);
  const saving = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    if (paused) return;
    let current = true, sequence = 0;
    const refresh = async () => {
      const id = ++sequence;
      try {
        const saved = await request(account);
        if (current && id === sequence && !saving.current) setActive(saved === stage || (stage === 'editor' && saved === 'skip_editor'));
      } catch {
        if (current && id === sequence) setActive(false);
      }
    };
    void refresh();
    window.addEventListener('focus', refresh);
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel('onboarding:' + account);
      channel.current.onmessage = refresh;
    }
    return () => {
      current = false;
      channel.current?.close();
      window.removeEventListener('focus', refresh);
    };
  }, [account, stage, paused]);

  async function finish(skip: boolean) {
    if (saving.current) return;
    saving.current = true;
    if (skip) setActive(false);
    try {
      await request(account, skip ? (stage === 'editor' ? 'skip_editor' : 'skip_home') : stage);
      channel.current?.postMessage('refresh');
    } catch {
      window.alert('無法確認導覽進度已儲存，重新進入時可能再次顯示。');
    } finally {
      setPaused(true);
    }
  }

  return active && !paused ? createPortal(
    <Spotlight stage={stage} steps={steps} finish={finish} pause={() => setPaused(true)} />, document.body,
  ) : null;
}
