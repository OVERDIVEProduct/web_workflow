import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, stat, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnectionEventLog, safeConnectionEvent } from '../../packages/shared/src/connectionEvents.js';
import { launchDevelopmentService } from '../run-development-service.mjs';
import { browserSecurityMiddleware } from '../../apps/web/browserSecurityPlugin.ts';
import { createServer } from 'node:http';
const root = fileURLToPath(new URL('../../', import.meta.url));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function directory() { await mkdir(resolve(root, '.tmp'), { recursive: true }); return mkdtemp(resolve(root, '.tmp/connection-test-')); }

test('diagnostics whitelist rejects secrets, URLs and arbitrary error text', () => {
  const value = safeConnectionEvent('vite', 'ws.request_error', { connectionId: 1, kind: 'metadata', code: 'ECONNREFUSED', cookie: 'secret', url: '/collab/private-board?token=secret', message: 'secret', accountId: 'secret', file: '../../.env' });
  assert.equal(value.code, 'ECONNREFUSED'); assert.equal(value.kind, 'metadata');
  assert.doesNotMatch(JSON.stringify(value), /secret|private-board|\.env/);
  assert.equal(safeConnectionEvent('vite', 'secret'), null);
});
test('diagnostics are rate limited and rotate within two bounded files', async () => {
  const dir = await directory(); let now = 0;
  const log = createConnectionEventLog(dir, 'vite', { maxBytes: 1024, maxPerWindow: 2, now: () => now });
  for (let index = 0; index < 1000; index++) log.write('ws.request', { connectionId: index });
  log.close();
  let content = await readFile(resolve(dir, 'vite.connection.jsonl'), 'utf8');
  assert.equal(content.trim().split('\n').length, 3); assert.match(content, /"count":998/);
  for (let index = 0; index < 100; index++) { now += 5001; log.write('ws.socket_close', { connectionId: index, side: 'client' }); }
  log.close(); const files = await readdir(dir); assert.equal(files.length, 2);
  for (const file of files) assert((await stat(resolve(dir, file))).size <= 1024);
});
test('security middleware leaves Node writeHead and WebSocket upgrade machinery unchanged', async () => {
  const server = createServer();
  try {
    const headers = new Map(), writeHead = () => {};
    const response = { writeHead, setHeader: (name, value) => headers.set(name, value) };
    let next = false;
    browserSecurityMiddleware({})({ headers: { host: 'localhost' }, socket: { remoteAddress: '127.0.0.1' } }, response, () => { next = true; });
    assert(next); assert.equal(response.writeHead, writeHead); assert.equal(headers.get('X-Frame-Options'), 'DENY');
  } finally { server.close(); }
});
test('stable runner records actual source edits without restarting its child', async () => {
  const dir = await directory(), source = resolve(dir, 'apps/api/src'); await mkdir(source, { recursive: true });
  const entry = resolve(source, 'fixture.js'); await writeFile(entry, 'setInterval(()=>{},1000);');
  const runner = launchDevelopmentService({ role: 'main-api', root: dir, cwd: dir, entry, logDirectory: resolve(dir, 'logs'), sourceDirectories: ['apps/api/src'] });
  try {
    assert(!runner.child.spawnargs.includes('--watch'));
    await pause(100); const pid = runner.child.pid;
    await writeFile(entry, 'setInterval(()=>{},1000);');
    await pause(300);
    await writeFile(entry, 'setInterval(()=>{},1000); // source changed');
    await pause(300); assert.equal(runner.child.pid, pid); assert.equal(runner.child.exitCode, null);
    const log = await readFile(resolve(dir, 'logs/main-api.connection.jsonl'), 'utf8');
    assert.match(log, /service.source_change/); assert.match(log, /"change":"metadata-only"/); assert.match(log, /"change":"content"/); assert.match(log, /"mode":"stable"/);
  } finally { runner.stop('SIGTERM'); await runner.done; }
  const log = await readFile(resolve(dir, 'logs/main-api.connection.jsonl'), 'utf8'); assert.match(log, /service.exit/);
});
