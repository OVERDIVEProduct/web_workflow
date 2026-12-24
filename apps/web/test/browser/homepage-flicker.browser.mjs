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
  for (const language of ['zh-TW', 'en']) for (const width of [390, 740, 1440]) for (const member of [false, true]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.addInitScript(language => {
      localStorage.setItem('overdrive:preferences', JSON.stringify({ language }));
      // Hold the animation at its first frame so it cannot fade in before assertions.
      window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
    }, language);
    let release;
    let gate = new Promise(resolve => { release = resolve; });
    await page.route('**/api/account/session', async route => {
      await gate;
      await route.fulfill({ status: member ? 200 : 401, contentType: 'application/json', body: JSON.stringify(member
        ? { id: 'member-1', email: 'member@example.test', displayName: 'Member', hasAvatar: false }
        : { error: 'Unauthorized' }) });
    });
    const geometry = () => page.evaluate(() => Object.fromEntries([
      '.public-navbar', '.public-hero h1', '.public-hero-actions', '.hero-animation', '#features',
    ].map(selector => {
      const rect = document.querySelector(selector).getBoundingClientRect();
      return [selector, [rect.x, rect.y, rect.width, rect.height]];
    })));
    await page.goto(origin);
    await page.locator('.public-auth-loading').waitFor();
    assert.equal(await page.locator('.public-hero-actions a[href="#features"]').count(), 0);
    assert.equal(await page.locator('.hero-animation-scene').evaluate(el => getComputedStyle(el).opacity), '1');
    assert.equal(await page.locator('.hero-node-object').count(), 3);
    assert.equal(await page.locator('.hero-node-object').evaluateAll(nodes => nodes.every(el => el.parentElement.getAttribute('opacity') === '1')), true);
    const before = await geometry();
    release();
    await page.locator(member ? '.public-auth-actions button' : '.public-auth-login').waitFor();
    const after = await geometry();
    for (const selector in before) before[selector].forEach((value, i) => {
      assert.ok(Math.abs(value - after[selector][i]) < 1, `${language}/${width}/${member}: ${selector} moved: ${before[selector]} -> ${after[selector]}`);
    });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);

    // Revalidation must leave the last confirmed UI visible while the response is pending.
    gate = new Promise(resolve => { release = resolve; });
    const revalidation = page.waitForRequest('**/api/account/session');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await revalidation;
    assert.equal(await page.locator('.public-auth-loading').count(), 0);
    assert.equal(await page.locator(member ? '.public-auth-actions button' : '.public-auth-login').count(), 1);
    release();
    await page.close();
  }
  const animationPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await animationPage.route('**/api/account/session', route => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
  await animationPage.clock.install();
  await animationPage.goto(origin);
  await animationPage.locator('.hero-animation[data-paused="false"]').waitFor();
  const scene = animationPage.locator('.hero-animation-scene');
  await animationPage.clock.runFor(7200);
  assert.ok((await scene.textContent()).includes('工作流執行成功'));
  await animationPage.clock.runFor(3300);
  assert.equal(await scene.getAttribute('data-scene'), 'notes');
  await animationPage.clock.runFor(11000);
  assert.equal(await scene.getAttribute('data-scene'), 'branch');
  await animationPage.clock.runFor(10000);
  assert.equal(await scene.getAttribute('data-scene'), 'shapes');
  await animationPage.clock.runFor(11000);
  assert.equal(await scene.getAttribute('data-scene'), 'repair');
  await animationPage.clock.runFor(13000);
  assert.equal(await scene.getAttribute('data-scene'), 'workflow');
  await animationPage.emulateMedia({ reducedMotion: 'reduce' });
  await animationPage.locator('.hero-animation[data-paused="true"]').waitFor();
  assert.ok((await scene.textContent()).includes('工作流執行成功'));
  await animationPage.close();
  console.log('homepage flicker: stable initial geometry, visible initial nodes, background revalidation, zh/en and desktop/mobile passed');
} finally {
  await browser?.close();
  await server.close();
}
