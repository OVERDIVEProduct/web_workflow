import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { t } from '../../src/features/preferences/translations.ts';

const server = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'] });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (route.request().method() === 'GET' && url.startsWith(server.resolvedUrls.local[0])
      && !/^\/(backend\/)?api\//.test(new URL(url).pathname)) return route.continue();
    errors.push(route.request().url());
    return route.abort();
  });
  const open = async scenario => {
    if (page.url() !== 'about:blank') assert.ok(await page.evaluate(() => window.calls.every(method => method === 'GET')));
    await page.goto(server.resolvedUrls.local[0] + 'test/browser/orders.html?scenario=' + scenario);
    await page.locator(scenario === 'unlock' ? 'dialog' : 'main').waitFor();

  };
  const show = text => page.getByText(text, { exact: true }).first().waitFor();
  const switchTo = async language => {
    const count = await page.evaluate(() => window.calls.length);
    await page.evaluate(async language => {
      const { updatePreferences } = await import('/src/features/preferences/preferences.ts');
      updatePreferences({ language });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, language);
    assert.equal(await page.evaluate(() => window.calls.length), count);
  };
  const layout = async () => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow at ' + width);
    }
  };
  await open('');
  await show('共 13 筆訂單');
  await switchTo('en');
  await show('13 orders');
  await layout();
  assert.equal(await page.locator('tbody').count(), 1);
  assert.doesNotMatch(await page.locator('main').innerText(), /\p{Script=Han}/u);
  await page.locator('.order-copy').first().click();
  await show('Copied');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '2418a7db-fb5d-4b84-9b17-000000000000');
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('denied'); }; });
  await page.locator('.order-copy').nth(1).click();
  await show('Unable to copy. Select the order ID and copy it manually.');
  await page.getByText('Next', { exact: true }).click();
  await show('Page 2 of 2');
  await page.selectOption('#order-status', 'paid');
  await show('3 orders');
  await page.fill('#order-search', '000000000001');
  await page.press('#order-search', 'Enter');
  await show('1 order');
  await page.fill('#order-search', 'no-match');
  await page.press('#order-search', 'Enter');
  await show('No matching orders');
  await page.getByText('Clear filters').first().click();
  await show('13 orders');
  for (const [index, status] of ['Awaiting payment', 'Paid', 'Confirming payment', 'Payment failed'].entries()) {
    await page.locator('.order-detail-link').nth(index).click();
    await show(status);
    await layout();
    assert.doesNotMatch(await page.locator('main').innerText(), /\p{Script=Han}/u);
    await page.getByText('Back to my orders').click();
    await show('13 orders');
  }
  assert.ok(await page.evaluate(() => window.calls.every(method => method === 'GET')));
  await page.getByText('Back to settings').click();
  await show('Purchases and orders');
  await page.selectOption('#language', 'zh-TW');
  await show('購買與訂單');
  await page.selectOption('#language', 'en');
  await open('empty');
  await show('0 orders');
  await show('No purchases yet');
  await page.context().setOffline(true);
  await show('Connect to the internet to view your orders.');
  await page.context().setOffline(false);
  await show('No purchases yet');
  await open('login');
  await show('Sign in to view your purchases.');
  await switchTo('zh-TW');
  await show('登入後即可查看你的購買紀錄。');
  await switchTo('en');
  await open('denied');
  await page.locator('.order-detail-link').first().click();
  await show(t('en', 'requestForbidden'));
  assert.equal(await page.locator('.not-found-page').count(), 0);
  await open('missing');
  await page.locator('.order-detail-link').first().click();
  await page.getByRole('heading', { name: t('en', 'notFoundTitle') }).waitFor();
  await open('test');
  await show('ECPay test product');
  await layout();
  await switchTo('zh-TW');
  await show('綠界串接測試商品');
  await open('unlock');
  await show('解鎖心智圖');
  await switchTo('en');
  await show('Unlock Mind Map');
  await page.locator('.template-unlock-preview').click();
  assert.equal(await page.locator('.template-unlock-preview').getAttribute('aria-expanded'), 'true');
  await page.locator('.template-unlock-preview').click();
  await page.locator('.template-unlock-policy').click();
  await page.locator('.template-unlock-notice').waitFor();
  assert.ok(await page.evaluate(() => window.calls.every(method => method === 'GET')));
  await layout();
  assert.deepEqual(errors, []);
  console.log('Payment i18n browser checks passed');
} finally {
  await browser?.close();
  await server.close();
}
