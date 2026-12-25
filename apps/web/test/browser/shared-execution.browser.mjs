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
  let status = 'running', allowed = true, cancelledByName;
  const contexts = await Promise.all([browser.newContext(), browser.newContext(), browser.newContext()]);
  const pages = await Promise.all(contexts.map(c => c.newPage()));
  for (let i = 0; i < contexts.length; i++) {
    await contexts[i].routeWebSocket('**/api/boards/**/run-events', socket => socket.close());
    await contexts[i].route('**/api/boards/board-a/runs/run-a', route => route.fulfill({ status: allowed ? 200 : 403, contentType: 'application/json', body: JSON.stringify(allowed ? { id: 'run-a', status, executorName: 'Alice', cancelledByName, nodeRuns: [{ id: 'n-run', nodeId: 'n1', status: 'success', inputItems: [{ json: { value: 'shared-input' } }], outputItemsByPort: { main: [{ json: { value: 'shared-output' } }] } }] } : { error: 'Forbidden' }) }));
    await contexts[i].route('**/api/boards/board-a/runs/run-a/cancel', route => { assert.equal(i, 1); status = 'cancelled'; cancelledByName = 'Bob'; return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ cancelling: true }) }); });
  }
  await Promise.all(pages.map((p,i) => p.goto(`http://127.0.0.1:5198/test/browser/shared-execution-fixture.html?role=${i===2?'viewer':'editor'}`)));
  for (const page of pages) {
    await page.locator('.execution-columns aside button').first().click();
    await page.getByText('shared-output', { exact: false }).first().waitFor();
  }
  assert.equal(await pages[2].getByRole('button', { name: 'Stop' }).count(), 0);
  pages[1].once('dialog', dialog => dialog.accept());
  await pages[1].getByRole('button', { name: 'Stop' }).click();
  for (const page of pages) await page.getByText('取消者：Bob').waitFor();
  allowed = false;
  for (const page of pages) await page.getByText('已無權查看這張白板的執行結果。').waitFor();
  assert.equal(await pages[2].getByText('shared-output', { exact: false }).count(), 0);
  console.log('Three isolated browser contexts: shared data, editor cancellation, viewer read-only and revocation. Mock HTTP fixture only.');
} finally { await browser?.close(); await server.close(); }
