import { setTimeout as wait } from 'node:timers/promises';
import { digest, rejectTrigger } from './webhookInput.js';

const retention = 24 * 60 * 60 * 1000;
const limit = 256;

// Object key order, receipt time and transport headers may differ on retries.
// Preserve array order (including repeated query parameters).
function sorted(_key, value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
}

export function deliveryKey(headers, { method, query, body }) {
  const key = headers['idempotency-key'] ?? headers['x-event-id'];
  if (key === undefined) return;
  if (typeof key !== 'string' || !/^[!-~]{1,128}$/.test(key) || key.includes(','))
    rejectTrigger(400, 'WEBHOOK_INVALID_EVENT_ID');
  return { key: digest(key), content: digest(JSON.stringify({ method, query, body }, sorted)) };
}

// Read and write receipts under the same board row lock as admission. Do not
// consume an ID when capacity/ACL checks fail. Unkeyed calls remain independent.
export function previousRun(state, identity, time) {
  if (!identity) return;
  state.receipts = (state.receipts ?? []).filter(r => time - r.time < retention);
  const receipt = state.receipts.find(r => r.key === identity.key);
  if (!receipt) return;
  if (receipt.content !== identity.content) rejectTrigger(409, 'WEBHOOK_EVENT_CONFLICT');
  return receipt.runId;
}

export function rememberRun(state, identity, time, runId) {
  if (!identity) return;
  state.receipts = [{ ...identity, time, runId }, ...(state.receipts ?? [])].slice(0, limit);
}

// Only retry before any workflow can have started. Never retry an ambiguous
// transaction commit or replay an entire graph after a downstream error.
export async function admitWithRetry(attempt, retry, sleep = wait) {
  for (let i = 0; ; i++) {
    try {
      return await attempt(i);
    } catch (error) {
      if (i >= 2 || !['RUN_BUSY', 'ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) throw error;
      retry(error.code, i + 1);
      await sleep(100 * (2 ** i));
    }
  }
}
