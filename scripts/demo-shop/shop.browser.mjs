// Run from the project root with CHROME_PATH or Playwright Chromium.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { chromium, expect } from 'playwright/test';
import { createShop } from './server.mjs';

const token = randomBytes(32).toString('base64url');
const servers = [];
const received = [];
let browser;
async function serve(server) {
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}
try {
  const mock = await serve(createServer(async (req, res) => {
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(401).end();
    received.push({ key: req.headers['idempotency-key'], ...JSON.parse(Buffer.concat(parts)) });
    if (received.length === 2) return res.writeHead(404).end();
    res.writeHead(202).end(JSON.stringify({ runId: randomUUID() }));
  }));
  const preview = await serve(await createShop({}));
  const webhook = mock + '/api/webhooks/board-1/test-orders';
  const shop = await serve(await createShop({ DEMO_SHOP_WEBHOOK_URL: webhook, DEMO_SHOP_WEBHOOK_TOKEN: token }));
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => [shop, preview].includes(new URL(route.request().url()).origin)
    ? route.continue() : route.abort());
  const button = name => page.getByRole('button', { name });
  const submit = button('送出測試訂單');
  await page.goto(preview);
  await expect(page.getByText(/預覽模式/)).toBeVisible();
  await expect(submit).toBeDisabled();
  await page.goto(shop);
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByText('工作流程已受理')).toBeVisible();
  assert.equal(received[0].orders[0].amount, 1290);
  await button('建立下一筆訂單').click();
  await button(/電競筆記型電腦/).click();
  await expect(page.getByText('NT$ 89,800')).toBeVisible();
  await button('減少數量').click();
  await button('增加數量').click();
  await submit.click();
  await expect(page.getByText(/請確認 Webhook/)).toBeVisible();
  await button('重送同一筆訂單').click();
  await expect(page.getByText('工作流程已受理')).toBeVisible();
  assert.deepEqual(received[1], received[2]);
  assert.equal(received[2].orders[0].amount, 89800);
  await button(/批次訂單/).click();
  await submit.click();
  await expect(page.getByText('工作流程已受理')).toBeVisible();
  assert.equal(received.length, 4);
  assert.equal(received[3].orders.length, 100);
  assert.equal(new Set(received.map(entry => entry.key)).size, 3);
  await button('English').click();
  await expect(page.getByText('Workflow accepted the request')).toBeVisible();
  for (const width of [320, 390, 640, 820, 1200]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.deepEqual(errors, []);
  for (const resource of ['/', '/settings', ...await page.evaluate(() => performance.getEntriesByType('resource')
    .map(entry => new URL(entry.name).pathname).filter(path => path.startsWith('/assets/')))]) {
    const data = await (await fetch(shop + resource)).text();
    assert.ok(!data.includes(token) && !data.includes(webhook));
  }
  console.log('PASS shop preview, two products, retry, batch, language, responsive layouts and secret isolation');
} finally {
  await browser?.close();
  for (const server of servers) server.close();
}
