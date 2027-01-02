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
  let status = 'running', allowed = true, cancelledByName, cancelRequests = 0;
  const contexts = await Promise.all([browser.newContext(), browser.newContext(), browser.newContext()]);
  const pages = await Promise.all(contexts.map(c => c.newPage()));
  for (let i = 0; i < contexts.length; i++) {
    await contexts[i].routeWebSocket('**/api/boards/**/run-events', socket => socket.close());
    await contexts[i].route('**/api/boards/board-a/runs/run-a', route => route.fulfill({ status: allowed ? 200 : 403, contentType: 'application/json', body: JSON.stringify(allowed ? { id: 'run-a', status, executorName: 'Alice', cancelledByName, nodeRuns: [{ id: 'n-run', nodeId: 'n1', status: 'success', inputItems: [{ json: { value: 'shared-input' } }], outputItemsByPort: { main: [{ json: { value: 'shared-output' } }] } }] } : { error: 'Forbidden' }) }));
    await contexts[i].route('**/api/boards/board-a/runs/run-a/cancel', route => { assert.equal(i, 1); cancelRequests++; status = 'cancelled'; cancelledByName = 'Bob'; return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ cancelling: true }) }); });
  }
  await Promise.all(pages.map((p,i) => p.goto(`http://127.0.0.1:5198/test/browser/shared-execution-fixture.html?role=${i===2?'viewer':'editor'}`)));
  for (const page of pages) {
    await page.locator('.execution-columns aside button').first().click();
    await page.getByText('shared-output', { exact: false }).first().waitFor();
  }
  assert.equal(await pages[2].getByRole('button', { name: '停止執行' }).count(), 0);
  const confirmation = pages[1].getByRole('dialog', {name:'確認操作',exact:true});
  pages[1].on('dialog',()=>assert.fail('Unexpected browser confirmation'));
  await pages[1].getByRole('button', {name:'停止執行'}).click();
  await confirmation.getByRole('button', {name:'取消',exact:true}).click();
  assert.equal(status,'running');
  await pages[1].getByRole('button', {name:'停止執行'}).click();
  await pages[1].keyboard.press('Escape');
  await confirmation.waitFor({state:'hidden'});
  assert.equal(status,'running');
  await pages[1].getByRole('button', {name:'停止執行'}).click();
  status = 'success';
  await confirmation.waitFor({state:'hidden'});
  assert.equal(cancelRequests,0,'A finished run must dismiss its pending cancellation');
  status = 'running';
  await pages[1].reload();
  await pages[1].getByRole('button', {name:'停止執行'}).click();
  await confirmation.getByRole('button', {name:'確定',exact:true}).click();
  for (const page of pages) await page.getByText('取消者：Bob').waitFor();
  assert.equal(cancelRequests,1);
  allowed = false;
  for (const page of pages) await page.getByText('已無權查看這張白板的執行結果。').waitFor();
  assert.equal(await pages[2].getByText('shared-output', { exact: false }).count(), 0);
  console.log('Three isolated browser contexts: shared data, editor cancellation, viewer read-only and revocation. Mock HTTP fixture only.');
} finally { await browser?.close(); await server.close(); }
