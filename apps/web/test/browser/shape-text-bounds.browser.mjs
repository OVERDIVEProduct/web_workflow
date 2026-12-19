// Run with node apps/web/test/browser/shape-text-bounds.browser.mjs.
// The default regression now covers bounded input and Shift resizing.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
if (!process.argv[2] || process.argv[2] === 'shape-text-bounds.html') {
  await import('./shape-usability.browser.mjs');
} else {
const root = fileURLToPath(new URL('../../', import.meta.url));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5199, strictPort: true } });
const profile = await mkdtemp(path.join(tmpdir(), 'overdrive-shape-bounds-'));
const fixture = process.argv[2] || 'shape-text-bounds.html';
try {
  await server.listen();
  const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const { stdout } = await promisify(execFile)(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu',
    `--window-size=${process.env.CHROME_WINDOW_SIZE || '1280,900'}`,
    '--no-first-run', '--disable-background-networking', `--user-data-dir=${profile}`,
    '--virtual-time-budget=15000', '--dump-dom', `http://127.0.0.1:5199/test/browser/${fixture}`],
  { timeout: 30000, maxBuffer: 12 * 1024 * 1024, windowsHide: true });
  const match = stdout.match(/<pre id="result">([^<]*)<\/pre>/);
  assert.ok(match, 'Browser did not return results');
  const result = JSON.parse(match[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
  assert.equal(result.passed, true, result.error);
  console.log(JSON.stringify(result));
} finally {
  await server.close();
}
}
