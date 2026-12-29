import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const server = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  for (const language of ['zh-TW', 'en']) for (const width of [390, 740, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } });
    const title = language === 'en' ? 'Contact us' : '聯絡我們';
    await page.addInitScript(language => localStorage.setItem('overdrive:preferences', JSON.stringify({ language })), language);
    let session = 'guest';
    await page.route('**/api/account/session', route => session === 'offline' ? route.abort('failed') : route.fulfill({
      status: session === 'member' ? 200 : 401, contentType: 'application/json',
      body: JSON.stringify(session === 'member' ? { id: 'contact-member', email: 'member@example.test', displayName: 'Member', hasAvatar: false } : { error: 'Unauthorized' }),
    }));
    await page.goto(`${origin}/contact`);
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    await page.locator('.public-auth-login').waitFor();
    console.log(`contact layout: ${language}, ${width}px`);
    if (process.env.CONTACT_SCREENSHOT_DIR && language === 'zh-TW' && width !== 740) {
      await page.screenshot({ path: `${process.env.CONTACT_SCREENSHOT_DIR}/contact-${width}.png`, fullPage: true });
    }
    assert.equal(await page.locator('main h1').count(), 1);
    assert.equal(await page.getByText('Contact Us', { exact: true }).count(), 0);
    assert.equal(await page.getByText('連結將於新分頁開啟', { exact: true }).count(), 0);
    assert.equal(await page.locator('footer a[aria-current="page"]').textContent(), title);
    const external = page.locator('.contact-actions a');
    assert.equal(await external.count(), 2);
    for (const [i, suffix] of ['', '/issues'].entries()) {
      assert.equal(await external.nth(i).getAttribute('href'), `https://github.com/OVERDIVEProduct/web_workflow${suffix}`);
      assert.equal(await external.nth(i).getAttribute('target'), '_blank');
      assert.equal(await external.nth(i).getAttribute('rel'), 'noopener noreferrer');
    }
    await external.first().focus();
    assert.equal(await page.evaluate(() => document.activeElement?.matches('.contact-actions a:focus-visible')), true);
    assert.equal(await external.first().evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const layout = await page.evaluate(() => ({ footer: document.querySelector('footer').getBoundingClientRect().bottom, height: innerHeight, doc: document.documentElement.scrollHeight }));
    assert.ok(layout.footer >= layout.height - 1);
    assert.ok(Math.abs(layout.footer - layout.doc) < 2);
    await page.reload();
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    const featureLink = page.locator('.public-navbar nav a').first();
    assert.equal(await featureLink.getAttribute('href'), '/#features');
    await featureLink.click();
    await page.waitForURL(`${origin}/#features`);
    await page.waitForFunction(() => {
      const header = document.querySelector('.public-navbar').getBoundingClientRect();
      const feature = document.querySelector('#features').getBoundingClientRect();
      return feature.top >= header.bottom && feature.top < header.bottom + 60;
    }).catch(async error => {
      console.log(await page.evaluate(() => ({ scrollY, header: document.querySelector('.public-navbar').getBoundingClientRect().toJSON(), feature: document.querySelector('#features').getBoundingClientRect().toJSON() })));
      throw error;
    });
    await page.locator('footer a[href="/contact"]').click();
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    assert.equal(await page.evaluate(() => scrollY), 0);
    session = 'member';
    await page.reload();
    await page.locator('.public-auth-actions button').first().waitFor();
    assert.equal(await page.locator('.public-auth-login').count(), 0);
    session = 'offline';
    await page.reload();
    await page.locator('.public-auth-actions button').first().click();
    await page.getByRole('alert').waitFor();
    session = 'guest';
    await page.getByRole('menuitem', { name: language === 'en' ? 'Retry' : '重試', exact: true }).click();
    await page.locator('.public-auth-login').waitFor();
    await page.close();
  }
  console.log('contact page: bilingual responsive layout, focus, routes, reload, links and session recovery passed');
} finally {
  await browser?.close();
  await server.close();
}
