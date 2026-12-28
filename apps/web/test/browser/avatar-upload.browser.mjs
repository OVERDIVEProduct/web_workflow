import assert from 'node:assert/strict';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
import { t } from '../../src/features/preferences/translations.ts';
import { AvatarUploadError, avatarErrorKey } from '../../src/features/profile/avatarErrors.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const server = await createServer({ configFile: false, root, plugins: [react(), { name: 'avatar-fixture', configureServer(server) {
  server.middlewares.use(async (request, response, next) => {
    if (request.url !== '/avatar-fixture') return next();
    try {
      const html = await server.transformIndexHtml('/avatar-fixture', '<!doctype html><div id="app"></div><script type="module" src="/test/browser/avatar-upload-fixture.tsx"></script>');
      response.setHeader('Content-Type', 'text/html'); response.end(html);
    } catch (error) { next(error); }
  });
} }], cacheDir: fileURLToPath(new URL('../../../../.tmp/avatar-browser-vite/', import.meta.url)), server: { host: '127.0.0.1', port: 0, hmr: false } });
let browser;
try {
  await server.listen(); const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const png = await sharp({ create: { width: 32, height: 24, channels: 4, background: '#ffcc00' } }).png().toBuffer();
  const wide = await sharp({ create: { width: 4097, height: 1, channels: 4, background: '#ffcc00' } }).png().toBuffer();
  const webp = await sharp({ create: { width: 512, height: 512, channels: 4, background: '#ffcc00' } }).webp().toBuffer();
  for (const language of ['zh-TW', 'en']) {
    const context = await browser.newContext(); const page = await context.newPage(); let mode = '', uploads = 0;
    const profile = { id: 'avatar-fixture', email: 'avatar@example.test', displayName: 'Avatar fixture', hasPassword: true, hasAvatar: false };
    let profileResponse = 'complete', profileGets = 0, profileReadFails = false;
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(language => {
      localStorage.setItem('overdrive:preferences', JSON.stringify({ language, theme: 'light', toolbarPosition: 'side' }));
      const urls = new Set(), create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = value => { const url = create(value); urls.add(url); return url; };
      URL.revokeObjectURL = value => { urls.delete(value); revoke(value); };
      window.avatarFixtureUrls = urls;
    }, language);
    await page.route('**/*', route => {
      const request = route.request(), url = new URL(request.url());
      if (!request.url().startsWith(origin + '/')) return route.abort();
      if (url.pathname === '/backend/api/account/profile') {
        if (request.method() === 'PUT') {
          profile.displayName = request.postDataJSON().displayName;
          const partial = { id: profile.id, email: profile.email, displayName: profile.displayName };
          return route.fulfill({ json: profileResponse === 'legacy' ? partial : profileResponse === 'malformed' ? { ...partial, hasAvatar: 'false', hasPassword: 0 } : profile });
        }
        profileGets++;
        return route.fulfill({ status: profileReadFails ? 503 : 200, json: profileReadFails ? {} : profile });
      }
      if (url.pathname === '/backend/api/account/avatar') {
        if (request.method() === 'GET') return route.fulfill({ contentType: 'image/webp', body: webp });
        uploads++; assert.match(request.postDataJSON().dataUrl, /^data:image\/(?:png|jpeg|webp);base64,/);
        if (!mode) profile.hasAvatar = true;
        return route.fulfill({ status: mode ? 400 : 200, json: mode ? { code: mode, error: 'Internal decoder text must not appear' } : { ok: true } });
      }
      if (url.pathname.startsWith('/backend/')) return route.fulfill({ status: 404, json: {} });
      return route.continue();
    });
    await page.goto(origin + '/avatar-fixture');
    const input = page.locator('input[type=file]'); await input.waitFor({ state: 'attached' });
    await input.setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: wide });
    await page.getByRole('status').filter({ hasText: t(language, 'avatarDimensionsExceeded') }).waitFor();
    assert.equal(uploads, 0); assert.equal(await page.evaluate(() => window.avatarFixtureUrls.size), 0);
    await input.setInputFiles({ name: 'normal.png', mimeType: 'image/png', buffer: png });
    const dialog = page.getByRole('dialog'); await dialog.waitFor();
    for (const code of ['AVATAR_INVALID_IMAGE', 'AVATAR_DIMENSIONS_EXCEEDED', 'AVATAR_ANIMATION_UNSUPPORTED', 'AVATAR_PROCESSING_BUSY', 'AVATAR_PROCESSING_TIMEOUT', 'AVATAR_PROCESSING_UNAVAILABLE', 'AVATAR_REQUEST_TOO_LARGE']) {
      mode = code; await dialog.getByRole('button', { name: t(language, 'save'), exact: true }).click();
      await dialog.getByRole('alert').filter({ hasText: t(language, avatarErrorKey(new AvatarUploadError(code))) }).waitFor();
      assert.equal(await page.evaluate(() => window.avatarFixtureUrls.size), 1);
    }
    mode = ''; await dialog.getByRole('button', { name: t(language, 'save'), exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.getByRole('status').filter({ hasText: t(language, 'avatarUpdated') }).waitFor();
    await page.waitForFunction(() => document.querySelector('.profile-avatar img')?.naturalWidth === 512);
    assert.equal(await page.evaluate(() => window.avatarFixtureUrls.size), 0);
    // Save a nickname after uploading: the image must NEVER fall back to a packaged SVG.
    await page.evaluate(() => {
      window.avatarFallbacks = 0;
      window.avatarSaveObserver = new MutationObserver(() => {
        if (document.querySelector('.profile-avatar img')?.getAttribute('src')?.includes('/images/userimag/')) window.avatarFallbacks++;
      });
      window.avatarSaveObserver.observe(document.querySelector('.profile-avatar'), { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
    });
    const saveName = async name => {
      await page.locator('#profile-display-name').fill(name);
      await page.getByRole('button', { name: t(language, 'saveProfile'), exact: true }).click();
    };
    for (const responseMode of ['complete', 'legacy', 'malformed']) {
      profileResponse = responseMode; const before = profileGets;
      await saveName('Saved ' + responseMode);
      await page.getByRole('status').filter({ hasText: t(language, 'profileSaved') }).waitFor();
      assert.equal(profileGets - before, responseMode === 'complete' ? 0 : 1);
      assert.equal(await page.locator('#profile-current-password').count(), 1);
      assert.equal(await page.evaluate(() => window.avatarFallbacks), 0);
      assert.match(await page.locator('.profile-avatar img').getAttribute('src'), /\/backend\/api\/account\/avatar/);
    }
    profileResponse = 'legacy'; profileReadFails = true;
    await saveName('Saved but confirmation unavailable');
    await page.getByRole('status').filter({ hasText: t(language, 'profileSaveFailed') }).waitFor();
    assert.equal(await page.evaluate(() => window.avatarFallbacks), 0);
    assert.equal(await page.locator('#profile-current-password').count(), 1);
    profileReadFails = false; profileResponse = 'complete';
    await page.reload();
    await page.waitForFunction(() => document.querySelector('.profile-avatar img')?.naturalWidth === 512);
    assert.equal(await page.locator('#profile-display-name').inputValue(), profile.displayName);
    assert.equal(await page.locator('#profile-current-password').count(), 1);
    await input.setInputFiles({ name: 'normal.png', mimeType: 'image/png', buffer: png }); await dialog.waitFor();
    await page.evaluate(() => window.avatarFixtureRoot.unmount());
    assert.equal(await page.evaluate(() => window.avatarFixtureUrls.size), 0);
    assert.deepEqual(errors, []); await context.close();
    console.log(`${language}: upload and profile save preserve avatar/password flags across full/legacy/malformed responses, failed refresh and reload; previews released`);
  }
} finally { await browser?.close(); await server.close(); }
