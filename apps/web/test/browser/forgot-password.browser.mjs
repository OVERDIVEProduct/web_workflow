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
  for (const language of ['zh-TW','en']) for (const width of [390,1440]) {
    const page = await browser.newPage({viewport:{width,height:850}});
    await page.clock.install();
    await page.addInitScript(language => localStorage.setItem('overdrive:preferences', JSON.stringify({language})), language);
    let requests = 0, status = 202;
    await page.route('**/api/account/password-reset/request', route => {
      requests++;
      return route.fulfill({status,headers:{'Content-Type':'application/json',...(status===429?{'Retry-After':'2'}:{})},body:JSON.stringify(status===202?{ok:true}:{code:'PASSWORD_RESET_UNAVAILABLE'})});
    });
    await page.goto(origin+'/forgot-password');
    await page.locator('#forgot-password-email').fill('test@example.test');
    const submit = page.locator('button[type=submit]');
    await submit.click();
    await page.getByRole('status').waitFor();
    assert.match(await page.getByRole('status').textContent(),language==='en'?/If this email is registered and eligible/:/如果此 Email 已註冊且符合寄送條件/);
    assert.equal(await submit.isDisabled(),true);
    await page.locator('form').evaluate(form=>{form.requestSubmit();form.requestSubmit();});
    assert.equal(requests,1);
    assert.match(await page.locator('.reset-cooldown').textContent(),language==='en'?/Try again in/:/秒後再試/);
    await page.clock.fastForward(61000);
    await submit.waitFor({state:'visible'});
    assert.equal(await submit.isEnabled(),true);
    status=429;await submit.click();await page.getByRole('alert').waitFor();
    assert.match(await page.getByRole('alert').textContent(),language==='en'?/Too many requests/:/請求過於頻繁/);
    assert.equal(await submit.isDisabled(),true);
    await page.clock.fastForward(2500);
    status=503;await submit.click();await page.getByRole('alert').waitFor();
    assert.match(await page.getByRole('alert').textContent(),language==='en'?/temporarily unavailable/:/目前無法受理/);
    assert.equal(await submit.isEnabled(),true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.equal(await page.getByRole('link',{name:language==='en'?'Back to sign in':'返回登入'}).getAttribute('href'),'/login');
    await page.close();
  }
  console.log('forgot password: Chinese/English, mobile/desktop, duplicate submission, cooldown, 429 and unavailable passed');
} finally {await browser?.close();await server.close();}
