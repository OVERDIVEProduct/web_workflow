import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

let server, browser;
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('../../', import.meta.url)),
    configFile: false, envDir: false, cacheDir: 'node_modules/.vite-draft',
    server: { host: '127.0.0.1', port: 0, hmr: false },
  });
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

for (const kind of ['set', 'sort']) {
  for (const language of ['zh-TW', 'en']) {
    test(`${kind} keeps invalid JSON drafts separate from saved configuration (${language})`, async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      try {
        await page.addInitScript(lang => localStorage.setItem('overdrive:preferences', JSON.stringify({ language: lang })), language);
        await page.goto(server.resolvedUrls.local[0] + 'test/browser/condition-mapping.html?kind=' + kind);
        const dialog = page.getByRole('dialog');
        const toggle = dialog.locator('.nce-advanced');
        const raw = dialog.locator('.nce-json');
        const saved = page.locator('#saved-config');
        const original = await saved.textContent();
        await toggle.click();
        for (const draft of ['{"fields":[null]}', '{"fields":[42]}', '{"fields":[{}]}', '{"fields":{}}', '[]', '{"fields":']) {
          await raw.fill(draft);
          await toggle.click();
          assert.deepEqual(errors, []);
          assert.ok(await dialog.isVisible());
          assert.equal(await raw.inputValue(), draft);
          const alert = dialog.locator('.nce-main [role="alert"]');
          await alert.waitFor();
          assert.match(await alert.innerText(), language === 'en' ? /Enter|Check/ : /請/);
          // Let the debounce expire to ensure that invalid rows cannot reach the board.
          if (draft === '{"fields":[null]}') await page.waitForTimeout(1800);
          assert.equal(await saved.textContent(), original);
        }
        const fields = kind === 'set' ? [{ name: 'price', value: 42 }] : [{ field: 'price', direction: 'desc' }];
        await raw.fill(JSON.stringify({ fields }));
        await toggle.click();
        const field = dialog.getByLabel(kind === 'set' ? '欄位名稱' : '排序欄位', { exact: true });
        assert.equal(await field.inputValue(), 'price');
        await page.waitForFunction(() => JSON.parse(document.querySelector('#saved-config').textContent).fields[0].name === 'price'
          || JSON.parse(document.querySelector('#saved-config').textContent).fields[0].field === 'price');
        assert.deepEqual(JSON.parse(await saved.textContent()).fields, fields);
        assert.equal(await dialog.locator('.nce-main [role="alert"]').count(), 0);
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    });
  }
}
