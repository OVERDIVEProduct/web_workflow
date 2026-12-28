import { openSync, readSync, fstatSync, closeSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { safeConnectionEvent } from '../../packages/shared/src/connectionEvents.js';

const directory = fileURLToPath(new URL('../../.tmp/quick-tunnel/', import.meta.url));
const records = [];
for (const service of ['vite', 'main-api', 'execution']) {
  for (const suffix of ['.1', '']) {
    const file = resolve(directory, `${service}.connection.jsonl${suffix}`);
    if (!existsSync(file)) continue;
    const handle = openSync(file, 'r');
    try {
      const size = fstatSync(handle).size, length = Math.min(size, 256 * 1024), buffer = Buffer.alloc(length);
      readSync(handle, buffer, 0, length, size - length);
      for (const line of buffer.toString('utf8').split('\n')) {
        try {
          const input = JSON.parse(line), record = safeConnectionEvent(service, input.event, input);
          if (record && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(input.time)) records.push({ ...record, time: input.time });
        } catch { /* truncated records do not prevent reading other events */ }
      }
    } finally { closeSync(handle); }
  }
}
records.sort((a, b) => a.time.localeCompare(b.time));
for (const record of records.slice(-200)) console.log(JSON.stringify(record));
