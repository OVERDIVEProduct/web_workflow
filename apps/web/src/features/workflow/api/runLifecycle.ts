export const isTerminalRun = (status: unknown) => status === 'success' || status === 'failed' || status === 'cancelled';
export const isRunStatus = (status: unknown) => isTerminalRun(status) || status === 'queued' || status === 'running';
export const pollFailure = (status: number) => [400, 401, 403, 404, 405, 410].includes(status) ? 'stop' : 'retry';
export const pollRetryDelay = (failures: number) => Math.min(8000, 500 * 2 ** Math.max(0, failures - 1));
export const MAX_POLL_FAILURES = 5;
export function executionSessionFor(workflowId: string, storage: Pick<Storage, 'getItem' | 'setItem'>, makeId: () => string) {
  const key = `overdrive:execution-session:${workflowId}`;
  try {
    const old = storage.getItem(key);
    if (old && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(old)) return old;
    const id = makeId(); storage.setItem(key, id); return id;
  } catch { return makeId(); }
}
export function mergeRunHistory<T extends { id: string; finishedAt?: string }>(history: readonly T[], incoming: readonly T[]) {
  const values = new Map(history.map(entry => [entry.id, entry]));
  for (const entry of incoming) values.set(entry.id, entry);
  return [...values.values()].sort((a,b) => (a.finishedAt ?? '').localeCompare(b.finishedAt ?? '')).slice(-10);
}

export type PendingRun = { id: string; targetNodeId?: string };
const activeKey = (workflowId: string) => `overdrive:active-run:${workflowId}`;
export function readPendingRun(workflowId: string, storage: Pick<Storage, 'getItem'>): PendingRun | null {
  try {
    const value = JSON.parse(storage.getItem(activeKey(workflowId)) ?? 'null');
    return value && typeof value.id === 'string' && /^[a-f0-9-]{36}$/i.test(value.id) && (value.targetNodeId === undefined || typeof value.targetNodeId === 'string') ? value : null;
  } catch { return null; }
}
export function savePendingRun(workflowId: string, storage: Pick<Storage, 'setItem' | 'removeItem'>, value: PendingRun | null) {
  try { if (value) storage.setItem(activeKey(workflowId), JSON.stringify(value)); else storage.removeItem(activeKey(workflowId)); } catch { /* unavailable browser storage must not block execution */ }
}
