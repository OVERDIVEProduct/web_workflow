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
  const page = await browser.newPage();
  const navbar = page.locator('.public-navbar');
  let session = 'guest';
  let releaseInitialSession;
  const initialSession = new Promise(resolve => { releaseInitialSession = resolve; });
  let holdInitialSession = true;
  const profile = { id: 'member-1', email: 'member@example.test', displayName: '測試會員', hasPassword: true, hasAvatar: false };
  await page.route('**/api/account/session', async route => {
    if (holdInitialSession) await initialSession;
    if (session === 'offline') return route.abort('failed');
    return route.fulfill({ status: session === 'member' ? 200 : 401, contentType: 'application/json', body: JSON.stringify(session === 'member' ? profile : { error: 'Unauthorized' }) });
  });
  await page.route('**/api/account/verify', async route => {
    session = 'member';
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(profile) });
  });
  await page.route('**/api/auth/logout', async route => {
    session = 'guest';
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  await page.goto(origin);
  await page.getByRole('status', { name: '正在確認登入狀態' }).waitFor();
  assert.equal(await navbar.getByRole('link', { name: '登入', exact: true }).count(), 0);
  const hero = page.locator('.public-hero');
  assert.equal(await hero.getByRole('link', { name: '體驗範例白板' }).getAttribute('href'), '/demo');
  assert.equal(await hero.getByRole('link', { name: '前往工作區' }).count(), 0);
  holdInitialSession = false;
  releaseInitialSession();
  await navbar.getByRole('link', { name: '登入', exact: true }).waitFor();
  assert.equal(await navbar.getByRole('link', { name: '註冊', exact: true }).count(), 1);
  assert.equal(await hero.getByRole('link', { name: '立即體驗白板' }).getAttribute('href'), '/demo');
  assert.equal(await hero.getByRole('link', { name: '立即體驗白板' }).getAttribute('class'), 'button-link');
  assert.equal(await hero.getByRole('link', { name: '註冊開始使用' }).getAttribute('href'), '/register');
  assert.equal(await hero.getByRole('link', { name: '前往工作區' }).count(), 0);
  await navbar.getByRole('link', { name: '登入', exact: true }).click();
  await page.locator('#registration-email').fill('member@example.test');
  await page.locator('#registration-password').fill('TestPassword1');
  await page.getByRole('button', { name: '登入', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '重新進入白板' }).waitFor();
  await page.getByRole('link', { name: 'OVERDRIVE 官網首頁' }).click();
  await page.getByRole('button', { name: '開啟使用者選單' }).waitFor();
  assert.equal(await hero.getByRole('link', { name: '前往工作區' }).getAttribute('href'), '/dashboard');
  assert.equal(await hero.getByRole('link', { name: '前往工作區' }).getAttribute('class'), 'button-link');
  assert.equal(await hero.getByRole('link', { name: '體驗範例白板' }).getAttribute('href'), '/demo');
  assert.equal(await hero.getByRole('link', { name: '探索產品特色' }).getAttribute('href'), '#features');
  assert.equal(await hero.getByRole('link', { name: '註冊開始使用' }).count(), 0);
  await page.getByRole('button', { name: '開啟使用者選單' }).click();
  await page.getByRole('menuitem', { name: '測試會員的帳號資訊' }).waitFor();
  await page.getByRole('menuitem', { name: '我的訂單' }).waitFor();
  await page.getByRole('menuitem', { name: '切換帳號' }).waitFor();
  await page.getByRole('menuitem', { name: '登出' }).waitFor();
  assert.equal(await navbar.getByRole('link', { name: '登入', exact: true }).count(), 0);
  assert.equal(await navbar.getByRole('link', { name: '註冊', exact: true }).count(), 0);
  await page.reload();
  await page.getByRole('button', { name: '開啟使用者選單' }).waitFor();
  await hero.getByRole('link', { name: '前往工作區' }).waitFor();

  session = 'guest';
  await page.reload();
  await navbar.getByRole('link', { name: '登入', exact: true }).waitFor();
  assert.equal(await hero.getByRole('link', { name: '前往工作區' }).count(), 0);
  session = 'member';
  await page.reload();
  await page.getByRole('button', { name: '開啟使用者選單' }).click();
  await page.getByRole('menuitem', { name: '登出' }).click();
  await navbar.getByRole('link', { name: '登入', exact: true }).waitFor();
  assert.equal(await hero.getByRole('link', { name: '前往工作區' }).count(), 0);

  session = 'offline';
  await page.reload();
  await page.getByRole('button', { name: '開啟使用者選單' }).waitFor();
  assert.equal(await hero.getByRole('link', { name: '前往工作區' }).count(), 0);
  assert.equal(await page.getByText('暫時無法確認登入狀態').count(), 0);
  assert.equal(await navbar.getByRole('link', { name: '登入', exact: true }).count(), 0);
  await page.getByRole('button', { name: '開啟使用者選單' }).click();
  await page.getByRole('alert').filter({ hasText: '暫時無法確認登入狀態' }).waitFor();
  session = 'guest';
  await page.getByRole('menuitem', { name: '重試' }).click();
  await navbar.getByRole('link', { name: '登入', exact: true }).waitFor();
  console.log('homepage auth: login, navigation, reload, expiry, logout and unavailable recovery passed');
} finally {
  await browser?.close();
  await server.close();
}
