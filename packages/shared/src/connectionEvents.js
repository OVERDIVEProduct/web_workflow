import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const events = new Set(['service.start', 'service.spawn', 'service.exit', 'service.stop', 'service.source_change', 'service.watch_error', 'ws.request', 'ws.upgrade', 'ws.http_rejected', 'ws.socket_close', 'ws.socket_error', 'ws.request_error', 'summary.dropped']);
const words = new Set(['vite', 'main-api', 'execution', 'metadata', 'board', 'run', 'demo', 'startup', 'other', 'client', 'upstream', 'stable', 'watch', 'content', 'metadata-only', 'SIGINT', 'SIGTERM', 'SIGHUP', 'ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'EPIPE', 'ETIMEDOUT', 'OTHER']);
const numeric = new Set(['connectionId', 'status', 'code', 'durationMs', 'pid', 'parentPid', 'count']);
const textual = new Set(['kind', 'side', 'mode', 'signal', 'code', 'change']);

export function safeConnectionEvent(service, event, input = {}) {
  if (!['vite', 'main-api', 'execution'].includes(service) || !events.has(event)) return null;
  const result = { time: new Date().toISOString(), service, event };
  for (const [key, value] of Object.entries(input)) {
    if (numeric.has(key) && Number.isFinite(value) && value >= 0) result[key] = value;
    else if (textual.has(key) && words.has(value)) result[key] = value;
    else if (key === 'file' && typeof value === 'string' && /^(?:apps\/(?:api|worker)\/src|packages\/shared\/src)\/[a-z0-9_./-]{1,160}$/i.test(value) && !value.includes('..')) result.file = value;
  }
  return result;
}

export function createConnectionEventLog(directory, service, { maxBytes = 128 * 1024, maxPerWindow = 100, now = Date.now } = {}) {
  if (!['vite', 'main-api', 'execution'].includes(service) || !Number.isSafeInteger(maxBytes) || maxBytes < 1024 || !Number.isSafeInteger(maxPerWindow) || maxPerWindow < 1) throw new Error('Invalid connection log settings');
  const file = resolve(directory, `${service}.connection.jsonl`), previous = file + '.1';
  let windowStart = now(), count = 0, dropped = 0;
  function append(record) {
    try {
      mkdirSync(directory, { recursive: true });
      const line = JSON.stringify(record) + '\n';
      if (existsSync(file) && statSync(file).size + Buffer.byteLength(line) > maxBytes) {
        rmSync(previous, { force: true }); renameSync(file, previous);
      }
      appendFileSync(file, line, { encoding: 'utf8', mode: 0o600 });
    } catch { /* diagnostics must not break requests or service cleanup */ }
  }
  function flushDropped() {
    if (dropped) { append(safeConnectionEvent(service, 'summary.dropped', { count: dropped })); dropped = 0; }
  }
  return {
    write(event, input = {}) {
      const record = safeConnectionEvent(service, event, input); if (!record) return;
      if (now() - windowStart >= 5000) { flushDropped(); windowStart = now(); count = 0; }
      if (++count > maxPerWindow) { dropped++; return; }
      append(record);
    },
    close: flushDropped,
  };
}
