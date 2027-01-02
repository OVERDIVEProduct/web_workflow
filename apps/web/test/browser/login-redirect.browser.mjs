import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const server = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)),
  logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true,
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  for (const language of ['zh-TW', 'en']) {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    await page.routeWebSocket('**/backend/**', socket => socket.close());
    await page.addInitScript(language => localStorage.setItem('overdrive:preferences', JSON.stringify({ language })), language);
    const profile = { id: 'returning-member', email: 'member@example.test', displayName: 'Test Member', hasPassword: true, hasAvatar: false };
    let loginStatus = 200;
    await page.route('**/backend/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/api/account/verify')) return route.fulfill({ status: loginStatus,
        json: loginStatus === 200 ? profile : { error: 'Email 或密碼不正確。' } });
      if (path.endsWith('/api/register') || path.endsWith('/api/account/session')) return route.fulfill({ json: profile });
      if (path.endsWith('/api/auth/board-session')) return route.fulfill({
        json: { kind: 'member', principalId: profile.id, canCreateServer: true } });
      if (path.endsWith('/api/auth/google/verification')) return route.fulfill({
        json: route.request().method() === 'GET' ? { email: profile.email, expiresAt: '2099-01-01T00:00:00Z' } : profile });
      if (path.includes('/api/account/onboarding')) return route.fulfill({ json: { stage: 'done' } });
      return route.fulfill({ status: 503, json: {} });
    });
    const login = async path => {
      await page.goto(origin + path);
      await page.locator('#registration-email').fill(profile.email);
      await page.locator('#registration-password').fill('TestPassword1');
      await page.locator('.registration-form button[type="submit"]').click();
    };

    loginStatus = 401;
    await login('/login');
    await page.locator('.registration-error[role="alert"]').waitFor();
    assert.equal(new URL(page.url()).pathname, '/login');

    loginStatus = 200;
    await page.goto(origin + '/contact');
    await login('/login');
    await page.waitForURL(origin + '/dashboard');
    await page.locator('.dashboard-page').waitFor();
    await page.goBack();
    assert.equal(new URL(page.url()).pathname, '/contact', 'replace should remove the successful login from history');

    await login('/login?returnTo=%2Fsettings');
    await page.waitForURL(origin + '/settings');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('overdrive:login-return')), null);

    await page.goto(origin + '/login?google=complete');
    await page.waitForURL(origin + '/dashboard');

    await page.goto(origin + '/register');
    await page.locator('#registration-email').fill('new@example.test');
    await page.locator('#registration-password').fill('TestPassword1');
    await page.locator('#registration-name').fill('New Member');
    await page.locator('.registration-form button[type="submit"]').click();
    await page.locator('.registration-card a[href="/profile"]').waitFor();
    assert.equal(new URL(page.url()).pathname, '/register');

    await page.goto(origin + '/login?google=verify');
    await page.locator('#google-verification-code').fill('ABCDEFGH');
    await page.locator('.verification-form button[type="submit"]').click();
    await page.locator('.registration-card a[href="/profile"]').waitFor();
    assert.equal(new URL(page.url()).pathname, '/login', 'first Google verification keeps its success screen');
    await context.close();
  }
  console.log('login redirect: password, Google, failure, first registration, first verification, returnTo and history passed in both languages');
} finally {
  await browser?.close();
  await server.close();
}
