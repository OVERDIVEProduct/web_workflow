import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { chromium } from 'playwright';
import { attachDemoRooms } from '../../../api/src/demoRooms.js';

const api = createHttpServer((req, res) => {
  void rooms.handleHttp(req, res, new URL(req.url, 'http://localhost')).then(handled => {
    if (!handled) { res.writeHead(404); res.end(); }
  }).catch(() => { res.writeHead(500); res.end(); });
});
let rooms, web, browser;
try {
  api.listen(0, '127.0.0.1');
  await once(api, 'listening');
  process.env.OVERDRIVE_MAIN_API_PROXY_TARGET = `http://127.0.0.1:${api.address().port}`;
  web = await createViteServer({ root: fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 0 } });
  await web.listen();
  const origin = web.resolvedUrls.local[0].replace(/\/$/, '');
  rooms = attachDemoRooms(api, { allowedOrigins: [origin], ttlMs: 12000 });
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${origin}/demo`);
  await page.getByRole('button', { name: '分享', exact: true }).click();
  await page.getByRole('button', { name: '建立多人協作房間' }).click();
  await page.getByRole('button', { name: '複製檢視網址' }).waitFor();
  await page.getByRole('dialog').getByRole('button', { name: '關閉', exact: true }).click();
  const status = page.locator('.demo-connection-status');
  await status.getByText('1 人在線 · 即時協作').waitFor();
  assert.equal(await status.locator('.demo-connection-dot').count(), 1);
  await context.setOffline(true);
  const roomId = new URL(page.url()).pathname.split('/').at(-1);
  for (const client of rooms.rooms.get(roomId).clients) client.close(1001, 'Test disconnect');
  await status.getByText(/重新連線中|協作已斷線/).waitFor();
  await context.setOffline(false);
  await status.getByText('1 人在線 · 即時協作').waitFor();
  await status.getByText('房間已到期').waitFor({ timeout: 15000 });
  assert.equal(await status.locator('.demo-connection-dot').count(), 0);
  await page.getByRole('button', { name: '從此瀏覽器的房間備份恢復' }).click();
  await page.waitForURL('**/demo/drafts/demo-draft-*');
  await page.locator('.react-flow__node').first().waitFor();
  console.log('demo status: live count, disconnect, reconnect and expiry passed');
} finally {
  await browser?.close();
  rooms?.close();
  await web?.close();
  await new Promise(resolve => api.close(resolve));
}
