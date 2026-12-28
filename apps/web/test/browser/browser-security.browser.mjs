import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createViteServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { startSecurityNginx, httpProbe } from '../../../../scripts/security/nginx-fixture.mjs';

const fixtures = [], servers = [];
let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  for (const mode of ['report-only', 'enforce']) {
    const fixture = await startSecurityNginx({ mode }); fixtures.push(fixture);
    const context = await browser.newContext();
    // Keep all external requests in this test offline; no Google login or payment is sent.
    await context.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith(fixture.origin + '/')) return route.continue();
      if (url.startsWith('https://blocked.example.test/')) return route.fulfill({ contentType: 'application/javascript', body: 'window.externalScriptRan=true;' });
      if (url.startsWith('https://accounts.google.com/')) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>OAuth fixture</title>' });
      return route.abort();
    });
    await context.addInitScript(() => {
      window.cspViolations = [];
      document.addEventListener('securitypolicyviolation', event => {
        window.cspViolations.push({ directive: event.effectiveDirective, disposition: event.disposition });
      });
    });
    const page = await context.newPage();
    await page.goto(fixture.origin); await page.waitForFunction(() => window.fixtureLoaded === true);
    assert.equal(await page.locator('#app').evaluate(element => element.style.transform), 'translate(5px, 5px)');
    const images = await page.evaluate(async () => {
      const blob = URL.createObjectURL(new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'], { type: 'image/svg+xml' }));
      const sources = ['/images/dot.svg', 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', blob];
      try { return await Promise.all(sources.map(src => new Promise(resolve => { const img = new Image(); img.onload = () => resolve(true); img.onerror = () => resolve(false); img.src = src; document.body.append(img); }))); }
      finally { URL.revokeObjectURL(blob); }
    });
    assert.deepEqual(images, [true, true, true]);
    assert.equal(await page.evaluate(async () => (await fetch('/backend/status/200')).status), 200);
    for (const path of ['/collab/overdrive-fixture', '/collab/metadata', '/demo-collab/fixture', '/api/boards/fixture/run-events']) {
      const echoed = await page.evaluate(path => new Promise((resolve, reject) => {
        const ws = new WebSocket(location.origin.replace('http:', 'ws:') + path);
        ws.onopen = () => ws.send('browser-fixture'); ws.onmessage = event => { ws.close(); resolve(event.data); }; ws.onerror = () => reject(new Error('WebSocket fixture failed'));
      }), path);
      assert.equal(echoed, 'browser-fixture');
    }
    await page.evaluate(() => {
      const inline = document.createElement('script'); inline.textContent = 'window.inlineScriptRan=true;'; document.body.append(inline);
      const external = document.createElement('script'); external.src = 'https://blocked.example.test/asset.js'; document.body.append(external);
    });
    await page.waitForFunction(() => window.cspViolations.some(event => event.directive === 'script-src-elem'));
    if (mode === 'report-only') await page.waitForFunction(() => window.externalScriptRan === true);
    assert.equal(await page.evaluate(() => Boolean(window.inlineScriptRan)), mode === 'report-only');
    assert.equal(await page.evaluate(() => Boolean(window.externalScriptRan)), mode === 'report-only');
    assert((await page.evaluate(() => window.cspViolations)).some(event => event.disposition === (mode === 'enforce' ? 'enforce' : 'report')));
    await page.evaluate(() => { const script = document.createElement('script'); script.src = '/backend/wrong-mime'; document.body.append(script); });
    await page.waitForTimeout(100); assert.equal(await page.evaluate(() => Boolean(window.wrongMimeRan)), false);
    // Top-level OAuth navigation is distinct from script-src/connect-src permissions.
    await page.goto(fixture.origin + '/backend/auth/google');
    assert.equal(new URL(page.url()).origin, 'https://accounts.google.com');
    await context.close();
    console.log(`Nginx browser ${mode}: scripts, images, inline styles, API, four WS routes, OAuth redirect and nosniff passed`);
  }

  // An unrelated origin cannot frame the product, even while resources are report-only.
  const victim = fixtures[0];
  const attacker = createHttpServer((_request, response) => { response.setHeader('Content-Type', 'text/html'); response.end(`<iframe src="${victim.origin}/"></iframe>`); });
  await new Promise(resolve => attacker.listen(0, '127.0.0.1', resolve)); servers.push({ close: () => new Promise(resolve => attacker.close(resolve)) });
  const attackerPage = await browser.newPage();
  const denied = attackerPage.waitForEvent('console', { predicate: message => /frame-ancestors|X-Frame-Options/i.test(message.text()) });
  await attackerPage.goto(`http://127.0.0.1:${attacker.address().port}`); await denied;
  assert.equal(attackerPage.frames().some(frame => frame !== attackerPage.mainFrame() && frame.url().startsWith(victim.origin)), false);
  await attackerPage.close(); console.log('Cross-origin iframe rejected in Report-Only rollout');

  const production = await startSecurityNginx({ mode: 'enforce', builtSite: true }); fixtures.push(production);
  for (const language of ['zh-TW', 'en']) {
    const context = await browser.newContext();
    await context.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith(production.origin + '/')) return route.continue();
      if (url.startsWith('https://accounts.google.com/')) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>OAuth fixture</title>' });
      return route.abort();
    });
    await context.addInitScript(language => {
      localStorage.setItem('overdrive:preferences', JSON.stringify({ language }));
      window.cspViolations = [];
      document.addEventListener('securitypolicyviolation', event => window.cspViolations.push(event.effectiveDirective));
    }, language);
    const page = await context.newPage();
    await page.route('**/backend/api/account/session', route => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
    await page.goto(production.origin); await page.locator('h1').first().waitFor();
    await page.goto(production.origin + '/login'); await page.locator('#registration-email').waitFor();
    assert.deepEqual(await page.evaluate(() => window.cspViolations), []);
    await Promise.all([page.waitForURL('https://accounts.google.com/**'), page.getByRole('button', { name: 'Google', exact: true }).click()]);
    await context.close();
  }
  console.log('Actual production build + enforcing CSP: Chinese/English homepage/login, lazy assets and Google button redirect passed without CSP violations');

  // Use the real Vite config and the actual payment module, with an isolated backend.
  const before = process.env.OVERDRIVE_MAIN_API_PROXY_TARGET;
  const previousMode = process.env.OVERDRIVE_BROWSER_CSP_MODE;
  process.env.OVERDRIVE_MAIN_API_PROXY_TARGET = victim.backendOrigin;
  process.env.OVERDRIVE_BROWSER_CSP_MODE = 'enforce';
  let vite;
  try { vite = await createViteServer({ root: fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 0 } }); await vite.listen(); }
  finally {
    if (before === undefined) delete process.env.OVERDRIVE_MAIN_API_PROXY_TARGET; else process.env.OVERDRIVE_MAIN_API_PROXY_TARGET = before;
    if (previousMode === undefined) delete process.env.OVERDRIVE_BROWSER_CSP_MODE; else process.env.OVERDRIVE_BROWSER_CSP_MODE = previousMode;
  }
  servers.push(vite);
  const viteOrigin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  for (const [path, status] of [['/', 200], ['/assets/missing.js', 404], ['/backend/status/302', 302], ['/backend/status/403', 403], ['/backend/status/413', 413], ['/backend/status/502', 502]]) {
    const result = await httpProbe(viteOrigin, path);
    assert.equal(result.status, status); assert.equal(result.headers['x-frame-options'], 'DENY'); assert.equal(result.headers['x-content-type-options'], 'nosniff');
    assert.match(result.headers['content-security-policy'], /default-src 'self'/);
    assert.equal(result.headers['content-security-policy-report-only'], undefined);
  }
  for (const language of ['zh-TW', 'en']) {
    const context = await browser.newContext(); let payment;
    await context.route('**/*', route => {
      const request = route.request(), url = request.url();
      if (url.startsWith(viteOrigin + '/')) return route.continue();
      if (url.startsWith('https://payment-stage.ecpay.com.tw/')) {
        payment = { method: request.method(), body: request.postData() };
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Payment fixture</title>' });
      }
      return route.abort();
    });
    await context.addInitScript(language => localStorage.setItem('overdrive:preferences', JSON.stringify({ language })), language);
    const page = await context.newPage();
    await page.route('**/backend/api/account/session', route => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
    await page.goto(viteOrigin + '/login'); await page.locator('#registration-email').waitFor();
    const navigation = page.waitForURL('https://payment-stage.ecpay.com.tw/**');
    await page.evaluate(async () => { const module = await import('/src/features/payments/api/paymentApi.ts'); await module.goToPayment('fixture'); });
    await navigation; assert.equal(payment.method, 'POST'); assert.match(payment.body, /MerchantID=fixture/);
    await context.close();
  }
  console.log('Real Vite configuration: HTML/assets/proxy errors and Chinese/English login rendering + actual payment form code passed');
} finally {
  await browser?.close();
  for (const server of servers.reverse()) await server.close();
  for (const fixture of fixtures.reverse()) await fixture.close();
}
