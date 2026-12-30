import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { t } from '../../src/features/preferences/translations.ts';

const server = await createServer({ root:fileURLToPath(new URL('../../',import.meta.url)), logLevel:'error',
  server:{host:'127.0.0.1',port:0,strictPort:false} });
let browser;
try {
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ executablePath:process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true });
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror',error => errors.push(String(error)));
  let status = 200, retryHeader, permission = true, abort = false, reads = 0;
  await page.route('**/backend/**', async route => {
    if (route.request().url().includes('/api/account/session')) return route.fulfill({status:401,json:{}});
    reads++;
    if (abort) return route.abort('failed');
    return route.fulfill({status,json:{accountId:'fixture',project:{canManage:permission,canManageMembers:permission},team:{canManage:permission}},
      headers:retryHeader ? {'Retry-After':retryHeader} : {}});
  });
  const open = async path => {
    await page.goto(origin + '/test/browser/resource-errors.html?path=' + encodeURIComponent(path));
  };
  const refresh = async () => {
    const previous = reads;
    await page.evaluate(() => window.dispatchEvent(new Event('overdrive:metadata-invalidated')));
    await page.waitForFunction(() => document.querySelector('.request-error') || document.querySelector('.not-found-page') || document.querySelector('[data-testid="draft"]'));
    for (let i=0;reads===previous&&i<50;i++) await new Promise(resolve => setTimeout(resolve,10));
  };
  for (const language of ['zh-TW','en']) {
    await page.addInitScript(language => localStorage.setItem('overdrive:preferences',JSON.stringify({language})),language);
    for (const [code,key] of [[401,'requestSignIn'],[403,'requestForbidden'],[409,'requestConflict'],[410,'requestGone'],[429,'requestRateLimited'],
      [500,'requestServerError'],[502,'requestGatewayError'],[503,'requestUnavailable'],[504,'requestGatewayTimeout']]) {
      status=code;
      await open('/projects/fixture/boards?view=recent');
      await page.getByRole('alert').filter({hasText:t(language,key)}).waitFor();
      assert.equal(await page.locator('.not-found-page').count(),0,`${code} must not show 404`);
      if (code===401) {
        const href = await page.getByRole('link',{name:t(language,'boardCheckLogin')}).getAttribute('href');
        assert.equal(new URL(href,origin).searchParams.get('returnTo'),'/projects/fixture/boards?view=recent');
      }
    }
    status=404;
    for (const path of ['/workflows/missing','/projects/missing/boards','/projects/missing/members','/projects/missing/edit','/teams/missing/projects','/teams/missing/members','/orders/missing']) {
      await open(path);
      await page.getByRole('heading',{name:t(language,'notFoundTitle')}).waitFor();
      assert.equal(new URL(page.url()).pathname,path);
      assert.equal(await page.locator('[data-testid="draft"]').count(),0);
    }
    status=200; permission=false;
    await open('/projects/fixture/edit');
    await page.getByRole('alert').filter({hasText:t(language,'requestForbidden')}).waitFor();
    permission=true;
    await page.getByRole('button',{name:t(language,'retry'),exact:true}).click();
    await page.getByTestId('draft').waitFor();
    await page.getByTestId('draft').fill('Unsaved changes');
    for (const [code,key] of [[500,'requestServerError'],[502,'requestGatewayError'],[503,'requestUnavailable'],[504,'requestGatewayTimeout'],[409,'requestConflict']]) {
      status=code;
      await refresh();
      await page.getByRole('alert').filter({hasText:t(language,key)}).waitFor();
      assert.equal(await page.getByTestId('draft').inputValue(),'Unsaved changes');
    }
    abort=true;
    await refresh();
    await page.getByRole('alert').filter({hasText:t(language,'requestNetwork')}).waitFor();
    assert.equal(await page.getByTestId('draft').inputValue(),'Unsaved changes');
    abort=false; status=429; retryHeader='2';
    await refresh();
    await page.getByRole('alert').filter({hasText:t(language,'requestRateLimited')}).waitFor();
    const button=page.getByRole('button',{name:t(language,'retry'),exact:true});
    assert.equal(await button.isDisabled(),true);
    const before=reads;
    await refresh();
    assert.equal(reads,before,'background events must respect Retry-After');
    retryHeader=undefined; status=200;
    await page.waitForFunction(() => !document.querySelector('.request-error button')?.disabled);
    await button.click();
    await page.waitForFunction(() => !document.querySelector('.request-error'));
    assert.equal(await page.getByTestId('draft').inputValue(),'Unsaved changes');
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('overdrive:metadata-invalidated')));
    await page.getByRole('alert').filter({hasText:t(language,'requestOffline')}).waitFor();
    assert.equal(await page.getByTestId('draft').inputValue(),'Unsaved changes');
    await page.context().setOffline(false);
    await page.waitForFunction(() => !document.querySelector('.request-error'));
    status=404;
    await refresh();
    await page.getByRole('heading',{name:t(language,'notFoundTitle')}).waitFor();
    assert.equal(await page.getByTestId('draft').count(),0);
  }
  await page.setViewportSize({width:390,height:700});
  status=503;
  await open('/orders/fixture');
  await page.locator('.request-error').waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth));
  status=404;
  await page.goto(origin + '/orders/missing');
  await page.getByRole('heading',{name:t('en','notFoundTitle')}).waitFor();
  assert.equal(await page.locator('.sidebar, .topbar').count(),0,'resource 404 must replace the full workspace');
  assert.deepEqual(errors,[]);
  console.log('Resource errors: bilingual HTTP states, seven missing resource pages, private denial, login return, retry, cooldown, draft preservation and mobile layout passed.');
} finally { await browser?.close(); await server.close(); }
