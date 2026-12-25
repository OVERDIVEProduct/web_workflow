import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const server = await createServer({ root, server: { host: '127.0.0.1', port: 5198, strictPort: true } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  for (const context of contexts) await context.routeWebSocket('**/api/boards/**/run-events', socket => socket.close());
  let status = 'queued';
  let allowed = true;
  for (const context of contexts) await context.route('**/api/boards/board-a/runs/live', route => route.fulfill({
    status: allowed ? 200 : 403, contentType: 'application/json',
    body: JSON.stringify(allowed ? { runs: [{ id: 'run-1', status, executorName: 'Alice', nodes: [], edges: [] }] } : { error: 'Forbidden' }),
  }));
  const pages = await Promise.all(contexts.map(context => context.newPage()));
  await Promise.all(pages.map(page => page.goto('http://127.0.0.1:5198/test/browser/run-summary-fixture.html')));
  await Promise.all(pages.map(page => page.waitForFunction(() => document.getElementById('runs')?.textContent?.includes('queued'))));
  status = 'running';
  await Promise.all(pages.map(page => page.waitForFunction(() => document.getElementById('runs')?.textContent?.includes('running'))));
  status = 'success';
  await pages[1].reload();
  await pages[1].waitForFunction(() => document.getElementById('runs')?.textContent?.includes('success'));
  await pages[0].waitForFunction(() => document.getElementById('runs')?.textContent?.includes('success'));
  allowed = false;
  await pages[0].waitForFunction(() => document.getElementById('runs')?.textContent === '[]');
  assert.equal(await pages[0].locator('#runs').textContent(), '[]');
  console.log('Two isolated browser contexts received run updates; reload recovered status; revoked access cleared it.');
} finally {
  await browser?.close();
  await server.close();
}
