import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const server = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.route(/^https?:\/\/[^/]+\/(?:backend\/)?api\//, route => route.fulfill({ status: 401, json: {} }));
  const expect = async (title, locale) => {
    await page.waitForFunction(({ title, locale }) => document.querySelector('meta[property="og:title"]')?.content === title &&
      document.querySelector('meta[property="og:locale"]')?.content === locale, { title, locale });
    assert.equal(await page.locator('meta[property="og:title"]').count(), 1);
    assert.equal(await page.locator('meta[property="og:description"]').count(), 1);
    assert.equal(await page.locator('meta[property="og:image"]').count(), 1);
    const image = await page.locator('meta[property="og:image"]').getAttribute('content');
    const file = title.startsWith('Demo Board') || title.startsWith('體驗白板') ? 'demo-board.png' : `openGraph-${locale === 'en_US' ? 'en' : 'zh-TW'}.png`;
    assert.equal(image, `https://overdrive.dpdns.org/images/og/${file}`);
    assert.equal(await page.locator('meta[property="og:image:width"]').getAttribute('content'), '1200');
    assert.equal(await page.locator('meta[property="og:image:height"]').getAttribute('content'), '630');
    assert.ok((await page.locator('meta[property="og:image:alt"]').getAttribute('content')).length > 10);
    assert.equal(await page.locator('meta[name="description"]').getAttribute('content'), await page.locator('meta[property="og:description"]').getAttribute('content'));
  };
  await page.goto(origin + '/contact?lang=en');
  await expect('Contact Us｜OVERDRIVE', 'en_US');
  await page.reload(); await expect('Contact Us｜OVERDRIVE', 'en_US');
  await page.evaluate(async () => (await import('/src/features/preferences/preferences.ts')).updatePreferences({ language: 'en' }));
  await page.goto(origin + '/contact');
  await expect('聯絡我們｜OVERDRIVE', 'zh_TW');
  await page.waitForFunction(() => document.title === 'Contact Us｜OVERDRIVE');
  await page.locator('.landing-footer-brand a').click();
  await expect('OVERDRIVE｜團隊協作白板與視覺化工作流', 'zh_TW');

  // Reuse the route/title harness to exercise SPA navigation and private name overrides.
  await page.goto(origin + '/test/browser/page-titles.html');
  await page.waitForFunction(() => window.titleTest);
  await page.evaluate(() => window.titleTest.navigate('/workflows/board-private?lang=en'));
  await expect('Collaborative Whiteboard｜OVERDRIVE', 'en_US');
  await page.evaluate(() => window.titleTest.setOverride({ key: 'pageTitleBoards', name: 'Private renamed board', nameOnly: true }));
  await page.waitForFunction(() => document.title === 'Private renamed board｜OVERDRIVE');
  await expect('Collaborative Whiteboard｜OVERDRIVE', 'en_US');
  await page.evaluate(() => { window.titleTest.setOverride(undefined); window.titleTest.navigate('/contact?lang=zh-TW'); });
  await expect('聯絡我們｜OVERDRIVE', 'zh_TW');
  await page.evaluate(() => window.titleTest.navigate('/teams/team-private/projects?lang=en'));
  await expect('Team Projects｜OVERDRIVE', 'en_US');
  await page.evaluate(() => window.titleTest.setOverride({ key: 'pageTitleNotFound' }));
  await expect('Page Not Found｜OVERDRIVE', 'en_US');
  await page.evaluate(() => { window.titleTest.setOverride(undefined); window.titleTest.navigate('/demo?lang=en'); });
  await expect('Demo Board｜OVERDRIVE', 'en_US');
  await page.evaluate(() => window.titleTest.navigate('/demo/drafts/private-local?lang=en'));
  await expect('Local Draft｜OVERDRIVE', 'en_US');
  assert.deepEqual(errors, []);
  console.log('Open Graph browser: language URLs, default Chinese, preference independence, reload, SPA navigation, private renames and 404 passed.');
} finally { await browser?.close(); await server.close(); }
