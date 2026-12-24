// Real-time Chrome/CDP runner: IndexedDB operations need wall-clock progress.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localBoards } from './board-lock-local.mjs';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const server = await createServer({ root, plugins:[localBoards], server: { host: '127.0.0.1', port: 5199, strictPort: true } });
const profile = await mkdtemp(path.join(tmpdir(), 'overdrive-connections-'));
let chrome, socket;
try {
  await server.listen();
  chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--no-sandbox', '--disable-gpu', `--window-size=${process.env.CHROME_WINDOW_SIZE || '1440,1000'}`, '--no-first-run',
    '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  const endpoint = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Chrome startup timed out')), 15000);
    let output = '';
    chrome.on('error', reject);
    chrome.stderr.on('data', data => {
      output += data;
      const match = output.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
  });
  socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    const handler = pending.get(message.id);
    if (handler) { pending.delete(message.id); message.error ? handler.reject(Error(JSON.stringify(message.error))) : handler.resolve(message.result); }
    if (message.method === 'Runtime.exceptionThrown') console.error(JSON.stringify(message.params.exceptionDetails));
  };
  function call(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
  await call('Runtime.enable', {}, sessionId);
  await call('Page.enable', {}, sessionId);
  const fixture = process.argv[2] || 'annotation-connections.html';
  await call('Page.navigate', { url: `http://127.0.0.1:5199/test/browser/${fixture}` }, sessionId);
  let value = '';
  for (let i = 0; i < 300; i++) {
    const response = await call('Runtime.evaluate', { expression: "document.getElementById('result')?.textContent", returnByValue: true }, sessionId);
    value = response.result?.value;
    if (value && value !== 'PENDING') break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!value) {
    const state = await call('Runtime.evaluate', { expression: 'document.body.innerText', returnByValue: true }, sessionId);
    throw Error(`Browser timed out: ${state.result?.value}`);
  }
  const result = JSON.parse(value);
  if (process.env.CONNECTION_SCREENSHOT) {
    const shot = await call('Page.captureScreenshot', { format: 'png' }, sessionId);
    await writeFile(process.env.CONNECTION_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  assert.equal(result.passed, true, JSON.stringify(result));
  console.log(JSON.stringify(result));
} finally {
  socket?.close();
  chrome?.kill();
  await server.close();
}
