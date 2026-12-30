import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const server = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 5198, strictPort: true } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  let signedIn = false;
  await page.route('**/api/account/session', route => route.fulfill({
    status: signedIn ? 200 : 401,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': 'http://127.0.0.1:5198', 'Access-Control-Allow-Credentials': 'true' },
    body: JSON.stringify(signedIn ? { id: '404-test-user', displayName: 'Test', email: 'test@example.com', hasPassword: true, hasAvatar: false } : {}),
  }));
  assert.equal((await page.goto('http://127.0.0.1:5198/missing-page')).status(), 404);
  const notes = page.locator('.not-found-note');
  await page.getByRole('link', { name: '回去吧' }).waitFor();
  assert.equal(await notes.count(), 47);
  assert.equal(await page.locator('.sidebar, .topbar').count(), 0);
  assert.equal(await page.getByRole('link', { name: '回去吧' }).getAttribute('href'), '/');
  const resetButton = page.getByRole('button', { name: '重新排列' });
  const opacity = () => resetButton.evaluate(element => getComputedStyle(element).opacity);
  assert.equal(await opacity(), '0');
  const backBox = await page.getByRole('link', { name: '回去吧' }).boundingBox();
  assert.ok(Math.abs(backBox.x + backBox.width / 2 - 720) < 1, 'Back button is centered');
  const resetBox = await resetButton.boundingBox();
  assert.ok(resetBox.x > 1100 && resetBox.y > 800, 'Reset sits in the bottom right');
  await resetButton.hover();
  assert.equal(await opacity(), '1');
  await page.mouse.move(0, 0);
  assert.equal(await opacity(), '0');
  await page.getByRole('link', { name: '回去吧' }).focus();
  await page.keyboard.press('Tab');
  assert.equal(await resetButton.evaluate(element => document.activeElement === element), true);
  assert.equal(await opacity(), '1');
  const snapshot = () => notes.evaluateAll(elements => elements.map(element => ({ x: element.style.left, y: element.style.top, z: element.style.zIndex })));
  const initial = await snapshot();
  const first = notes.first();
  await first.focus();
  await page.keyboard.press('ArrowRight');
  assert.notEqual((await snapshot())[0].x, initial[0].x);
  await page.keyboard.press('Escape');
  assert.deepEqual(await snapshot(), initial);

  const startDrag = async () => {
    const box = await first.boundingBox();
    await page.mouse.move(box.x + 8, box.y + 8);
    await page.mouse.down();
    return box;
  };
  let box = await startDrag();
  await page.mouse.move(box.x + 110, box.y + 90, { steps: 6 });
  assert.equal(await first.getAttribute('data-hold'), 'true');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual(await snapshot(), initial);

  box = await startDrag();
  await page.mouse.move(box.x + 100, box.y + 80, { steps: 6 });
  await page.mouse.up();
  assert.notEqual((await snapshot())[0].x, initial[0].x);
  assert.equal(await first.getAttribute('data-hold'), 'false');
  await page.getByRole('button', { name: '重新排列' }).click();
  assert.deepEqual(await snapshot(), initial);

  await startDrag();
  await page.mouse.move(1439, 899, { steps: 6 });
  await page.mouse.up();
  const bounded = await first.boundingBox();
  const stage = await page.locator('.not-found-stage').boundingBox();
  const content = await page.locator('.not-found-content').boundingBox();
  assert.ok(bounded.x >= stage.x && bounded.x + bounded.width <= stage.x + stage.width + 1);
  assert.ok(bounded.y + bounded.height < content.y);
  await page.getByRole('button', { name: '重新排列' }).click();
  const desktopImage = join(tmpdir(), 'overdrive-404-desktop.png');
  await page.screenshot({ path: desktopImage });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector('.not-found-canvas').getBoundingClientRect().width < 400);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  box = await first.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await page.mouse.move(0, 0);
  assert.equal(await opacity(), '1', 'Reset stays visible on touch devices');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 3, y: box.y + 3 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + 50, y: box.y + 40 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.notEqual((await snapshot())[0].x, initial[0].x);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForFunction(() => document.querySelector('.not-found-canvas').getBoundingClientRect().width > 400);
  const outside = await page.evaluate(() => {
    const stage = document.querySelector('.not-found-stage').getBoundingClientRect();
    return [...document.querySelectorAll('.not-found-note')].flatMap((note, index) => {
      const box = note.getBoundingClientRect();
      return box.left >= stage.left - 1 && box.right <= stage.right + 1 && box.top >= stage.top - 1 && box.bottom <= stage.bottom + 1
        ? [] : [{ index, box: box.toJSON(), stage: stage.toJSON() }];
    });
  });
  assert.deepEqual(outside, []);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '重新排列' }).click();
  const mobileImage = join(tmpdir(), 'overdrive-404-mobile.png');
  await page.screenshot({ path: mobileImage });
  assert.equal((await page.reload()).status(), 404);
  await page.getByRole('link', { name: '回去吧' }).waitFor();
  assert.deepEqual(await snapshot(), initial);
  signedIn = true;
  await page.reload();
  await page.waitForFunction(() => document.querySelector('.not-found-actions a')?.getAttribute('href') === '/dashboard');
  assert.deepEqual(errors, []);
  console.log('404: desktop, mobile touch, keyboard, Escape, reset, boundaries, rotation and auth routing passed.');
  console.log(JSON.stringify({ desktopImage, mobileImage }));
} finally {
  await browser?.close();
  await server.close();
}
