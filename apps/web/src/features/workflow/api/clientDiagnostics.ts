const events = new Set(['provider.created', 'provider.destroyed', 'provider.status', 'provider.sync', 'provider.error', 'provider.close', 'provider.reconnected', 'browser.network', 'browser.visibility', 'run.stream_ready', 'run.stream_fallback', 'run.stream_denied']);
const statuses = new Set(['connected', 'disconnected', 'connecting', 'online', 'offline', 'hidden', 'visible']);
export type ClientDiagnosticData = { connectionId?: string; boardId?: string; runId?: string; status?: string; code?: number };

// One instance per page, shared by collaboration and execution streams. No queue.
export function createClientDiagnostics({ enabled = false, base = '/backend', send = globalThis.fetch?.bind(globalThis), now = Date.now, timeoutMs = 5000 }: {
  enabled?: boolean; base?: string; send?: typeof fetch; now?: () => number; timeoutMs?: number;
} = {}) {
  let stopped = false, pending = false, windowStart = now(), attempts = 0, cooldownUntil = 0, failures = 0;
  return async (event: string, data: ClientDiagnosticData = {}): Promise<void> => {
    if (!enabled || stopped || pending || !send || !events.has(event)) return;
    const time = now();
    if (time < cooldownUntil) return;
    if (time - windowStart >= 60_000) { windowStart = time; attempts = 0; }
    if (attempts >= 30) return;
    const record: Record<string, string | number> = { event };
    for (const key of ['connectionId', 'boardId', 'runId'] as const) {
      const value = data[key];
      if (typeof value === 'string') record[key] = value.slice(0, key === 'connectionId' ? 64 : 128);
    }
    if (typeof data.status === 'string' && statuses.has(data.status)) record.status = data.status;
    if (typeof data.code === 'number' && Number.isFinite(data.code)) record.code = data.code;
    const body = JSON.stringify(record);
    if (new TextEncoder().encode(body).byteLength > 2048) return;
    pending = true; attempts++;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const backoff = () => { cooldownUntil = now() + Math.min(30_000, 5000 * 2 ** Math.min(failures++, 3)); };
    try {
      const deadline = new Promise<undefined>(resolve => {
        timer = setTimeout(() => { controller.abort(); resolve(undefined); }, timeoutMs);
      });
      const response = await Promise.race([send(base.replace(/\/$/, '') + '/diagnostics/client', {
        method: 'POST', credentials: 'include', redirect: 'error', headers: { 'Content-Type': 'application/json' }, body, signal: controller.signal,
      }), deadline]);
      if (!response) { backoff(); return; }
      if ([401, 403, 404].includes(response.status)) stopped = true;
      else if (response.status === 429) {
        const value = response.headers.get('Retry-After')?.trim();
        const delay = value && /^\d+$/.test(value) ? Number(value) * 1000 : value ? Date.parse(value) - now() : NaN;
        cooldownUntil = now() + (Number.isFinite(delay) && delay >= 0 ? delay : 60_000);
      } else if (response.status >= 500) backoff();
      else if (response.ok) failures = 0;
      // No response content is retained, including unexpected error payloads.
      if (response.body) void response.body.cancel().catch(() => {});
    } catch { backoff(); }
    finally { clearTimeout(timer); pending = false; }
  };
}

export const reportClientDiagnostic = createClientDiagnostics({
  enabled: import.meta.env?.VITE_COLLAB_DIAGNOSTICS === '1',
  base: import.meta.env?.VITE_API_BASE_URL || '/backend',
});
