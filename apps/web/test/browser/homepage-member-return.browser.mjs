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
  for (const language of ['zh-TW', 'en']) for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript(language => {
      localStorage.setItem('overdrive:preferences', JSON.stringify({ language }));
      // Stored account details must never establish a session after a reload.
      localStorage.setItem('overdrive:registered-account-id', 'unverified-account');
    }, language);
    let session = 'member';
    let releaseSession;
    let sessionGate = new Promise(resolve => { releaseSession = resolve; });
    let releaseAvatar;
    const avatarGate = new Promise(resolve => { releaseAvatar = resolve; });
    const profile = { id: 'member-1', email: 'member@example.test', displayName: 'Member', hasAvatar: true, hasPassword: true };
    await page.route('**/api/account/session', async route => {
      const captured = session;
      await sessionGate;
      if (captured === 'offline') return route.abort('failed');
      return route.fulfill({ status: captured === 'member' ? 200 : 401, contentType: 'application/json', body: JSON.stringify(captured === 'member' ? profile : {}) });
    });
    await page.route('**/api/account/avatar?*', async route => {
      await avatarGate;
      if (route.request().url().includes('failed-avatar')) return route.abort('failed');
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34"><circle cx="17" cy="17" r="17" fill="#ede186"/></svg>' });
    });
    await page.route('**/api/auth/logout', route => route.fulfill({ contentType: 'application/json', body: '{}' }));
    await page.goto(origin);
    await page.locator('.public-auth-loading').waitFor();
    assert.equal(await page.locator('.public-hero-actions a').count(), 0);
    assert.equal(await page.locator('.public-action-placeholder').count(), 2);
    releaseSession();
    await page.locator('.public-auth-actions button').waitFor();
    const avatar = page.locator('.public-auth-actions img');
    assert.ok(!(await avatar.getAttribute('src')).includes('/api/account/avatar'));
    await page.waitForFunction(() => {
      const img = document.querySelector('.public-auth-actions img');
      return img.complete && img.naturalWidth > 0;
    });
    releaseAvatar();
    await page.waitForFunction(() => document.querySelector('.public-auth-actions img').getAttribute('src').includes('/api/account/avatar'));

    // Leave through the real router, then return while the session response is held.
    await page.locator('.public-auth-actions button').click();
    await page.getByRole('menuitem', { name: language === 'en' ? 'Switch account' : '切換帳號' }).click();
    await page.locator('#registration-email').waitFor();
    sessionGate = new Promise(resolve => { releaseSession = resolve; });
    await page.evaluate(() => {
      window.authFlashes = [];
      window.authObserver = new MutationObserver(() => {
        if (document.querySelector('.public-auth-loading, .public-hero-actions .public-action-placeholder')) window.authFlashes.push('loading');
      });
      window.authObserver.observe(document.body, { subtree: true, childList: true });
    });
    const returning = page.waitForRequest('**/api/account/session');
    await page.getByRole('link', { name: 'OVERDRIVE 官網首頁', exact: true }).click();
    await returning;
    await page.locator('.public-auth-actions button').waitFor();
    assert.equal(await page.locator('.public-hero-actions a[href="/demo"]').getAttribute('class'), 'team-secondary');
    assert.equal(await page.locator('.public-action-placeholder').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.authFlashes), []);
    assert.ok((await avatar.getAttribute('src')).includes('/api/account/avatar'));
    await page.evaluate(() => window.authObserver.disconnect());

    // Failed custom images retain a fully loaded default image instead of a broken img.
    const failedAvatar = page.waitForRequest(request => request.url().includes('failed-avatar'));
    await page.evaluate(() => {
      localStorage.setItem('overdrive:registered-avatar-version', 'failed-avatar');
      window.dispatchEvent(new Event('overdrive:account-changed'));
    });
    await failedAvatar;
    await page.waitForFunction(() => {
      const img = document.querySelector('.public-auth-actions img');
      return !img.getAttribute('src').includes('/api/account/avatar') && img.complete && img.naturalWidth > 0;
    });

    // Logout wins over the older held member response, including local account storage.
    await page.locator('.public-auth-actions button').click();
    await page.getByRole('menuitem', { name: language === 'en' ? 'Sign out' : '登出', exact: true }).click();
    await page.locator('.public-auth-login').waitFor();
    const oldResponse = page.waitForResponse('**/api/account/session');
    releaseSession();
    await oldResponse;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator('.public-auth-login').count(), 1);
    assert.equal(await page.evaluate(() => localStorage.getItem('overdrive:registered-account-id')), null);

    // Server login publishes immediately and an older 401 cannot clear that login.
    await page.route('**/api/account/verify', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify(profile) }));
    session = 'guest';
    sessionGate = new Promise(resolve => { releaseSession = resolve; });
    const oldGuestRequest = page.waitForRequest('**/api/account/session');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await oldGuestRequest;
    await page.evaluate(async () => {
      const api = await import('/src/features/profile/api/registrationApi.ts');
      await api.verifyRegisteredAccount({ email: 'member@example.test', password: 'test-password' });
    });
    await page.locator('.public-auth-actions button').waitFor();
    const oldGuestResponse = page.waitForResponse('**/api/account/session');
    releaseSession();
    await oldGuestResponse;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator('.public-auth-actions button').count(), 1);
    assert.equal(await page.evaluate(() => localStorage.getItem('overdrive:registered-account-id')), 'member-1');
    session = 'guest';
    const expiry = page.waitForResponse('**/api/account/session');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expiry;
    await page.locator('.public-auth-login').waitFor();

    session = 'offline';
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.locator('.public-auth-actions button').waitFor();
    assert.equal(await page.locator('.public-auth-login').count(), 0);
    await page.locator('.public-auth-actions button').click();
    await page.getByRole('alert').waitFor();
    session = 'guest';
    await page.getByRole('menuitem', { name: language === 'en' ? 'Retry' : '重試', exact: true }).click();
    await page.locator('.public-auth-login').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);

    // A different tab logging out must invalidate the cache while the homepage is unmounted.
    if (language === 'zh-TW' && width === 1440) {
      session = 'member';
      await page.evaluate(async () => {
        const api = await import('/src/features/profile/api/registrationApi.ts');
        await api.verifyRegisteredAccount({ email: 'member@example.test', password: 'test-password' });
      });
      await page.locator('.public-auth-actions button').click();
      await page.getByRole('menuitem', { name: '切換帳號' }).click();
      await page.locator('#registration-email').waitFor();
      const other = await page.context().newPage();
      await other.route('**/api/account/session', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify(profile) }));
      await other.route('**/api/account/avatar?*', route => route.abort('failed'));
      await other.goto(origin);
      await other.locator('.public-auth-actions button').waitFor();
      session = 'guest';
      const crossTabResponse = page.waitForResponse('**/api/account/session');
      await other.evaluate(async () => {
        const api = await import('/src/features/profile/api/registrationApi.ts');
        api.clearRegisteredAccountDetails();
      });
      await crossTabResponse;
      await page.getByRole('link', { name: 'OVERDRIVE 官網首頁', exact: true }).click();
      await page.locator('.public-auth-login').waitFor();
      assert.equal(await page.locator('.public-auth-loading').count(), 0);
      await other.close();
    }
    await page.close();
    await context.close();
  }
  console.log('member homepage: neutral initial state, delayed avatar, stable router return, stale response after logout, login publication, expiry and retry passed (zh/en, mobile/desktop)');
} finally {
  await browser?.close();
  await server.close();
}
