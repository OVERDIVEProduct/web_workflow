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
  for (const language of ['zh-TW', 'en']) {
    const page = await browser.newPage();
    await page.addInitScript(language => localStorage.setItem('overdrive:preferences', JSON.stringify({ language })), language);
    await page.route('**/api/account/session', route => route.fulfill({ status: 401, body: '{}' }));
    let requests = 0;
    let code = 'AUTH_RATE_LIMITED';
    let includeHeader = true;
    const reject = route => {
      requests++;
      return route.fulfill({ status: 429, headers: { ...(includeHeader ? { 'Retry-After': '2' } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify({ code, retryAfter: 2 }) });
    };
    await page.route('**/api/account/verify', reject);
    await page.route('**/api/register', reject);
    for (const path of ['/login', '/register']) {
      await page.goto(origin + path);
      await page.locator('#registration-email').fill('test@example.com');
      await page.locator('#registration-password').fill('TestPassword1');
      if (path === '/register') await page.locator('#registration-name').fill('Test');
      const submit = page.locator('.registration-form button[type=submit]');
      await submit.click();
      const status = page.locator('.registration-error[role=status]');
      await status.waitFor();
      assert.match(await status.textContent(), language === 'en' ? /Too many/ : /嘗試次數過多/);
      assert.equal(await submit.isDisabled(), true);
      const count = requests;
      await page.locator('.registration-form').evaluate(form => form.requestSubmit());
      assert.equal(requests, count);
      await page.waitForFunction(() => !document.querySelector('.registration-form button[type=submit]').disabled);
      assert.match(await status.textContent(), language === 'en' ? /try again now/ : /現在可以重新嘗試/);
      await submit.click();
      await page.waitForFunction(() => document.querySelector('.registration-form button[type=submit]').disabled);
      assert.equal(requests, count + 1);
    }
    // Busy responses and JSON retry fallback use the same bilingual flow.
    code = 'AUTH_BUSY'; includeHeader = false;
    await page.goto(origin + '/login');
    await page.locator('#registration-email').fill('test@example.com');
    await page.locator('#registration-password').fill('TestPassword1');
    await page.locator('.registration-form button[type=submit]').click();
    await page.locator('.registration-error[role=status]').waitFor();
    assert.match(await page.locator('.registration-error[role=status]').textContent(), language === 'en' ? /service is busy/ : /服務忙碌中/);
    // Switching forms must not spend the other operation's client cooldown.
    await page.locator('.registration-switch').click();
    await page.locator('#registration-name').waitFor();
    assert.equal(await page.locator('.registration-form button[type=submit]').isEnabled(), true);
    await page.close();
  }
  console.log('auth rate limit: Chinese/English login and registration cooldown and retry passed');
} finally { await browser?.close(); await server.close(); }
