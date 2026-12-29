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
  for (const initial of ['zh-TW', 'en']) for (const width of [390, 740, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.addInitScript(language => localStorage.setItem('overdrive:preferences', JSON.stringify({ language })), initial);
    await page.route('**/api/account/session', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Unauthorized' }) }));
    await page.goto(origin);
    await page.locator('.public-auth-login').waitFor();
    const tabs = page.getByRole('tab');
    const faq = page.locator('.faq-item');
    assert.equal(await tabs.count(), 3);
    assert.equal(await faq.count(), 7);
    assert.equal(await faq.first().getAttribute('open'), '');
    await tabs.first().focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await tabs.nth(1).getAttribute('aria-selected'), 'true');
    await faq.nth(6).locator('summary').focus();
    await page.keyboard.press('Space');
    assert.equal(await faq.nth(6).evaluate(el => el.open), true);
    assert.equal(await faq.first().evaluate(el => el.open), false);
    const thumbnails = await page.locator('.template-thumbnail').allTextContents();
    const demoLabel = await page.locator('.feature-tour-demo').getAttribute('aria-label');
    const selectedTabId = await tabs.nth(1).getAttribute('id');
    const selectedFaq = await faq.nth(6).evaluate(el => { el.dataset.testIdentity = 'retained'; return el.dataset.testIdentity; });

    for (const language of [initial, initial === 'en' ? 'zh-TW' : 'en']) {
      await page.evaluate(async language => {
        const { updatePreferences } = await import('/src/features/preferences/preferences.ts');
        updatePreferences({ language });
      }, language);
      const english = language === 'en';
      const expectedTitle = english ? 'Bring ideas togetherMove forward as a team' : '把想法放在一起讓團隊一起往前';
      await page.waitForFunction(text => document.querySelector('.public-hero h1')?.textContent === text, expectedTitle);
      assert.equal(await tabs.nth(1).getAttribute('aria-selected'), 'true');
      assert.equal(await tabs.nth(1).getAttribute('id'), selectedTabId);
      assert.equal(await tabs.nth(1).textContent(), english ? 'Execution results' : '執行結果');
      assert.equal(await faq.nth(6).evaluate(el => el.open), true);
      assert.equal(await faq.nth(6).getAttribute('data-test-identity'), selectedFaq);
      assert.deepEqual(await page.locator('.template-thumbnail').allTextContents(), thumbnails);
      assert.equal(await page.locator('.feature-tour-demo').getAttribute('aria-label'), demoLabel);
      assert.equal(await page.locator('.hero-demo-label').textContent(), '操作示範');
      assert.equal(await page.locator('.hero-animation').getAttribute('aria-label'), '工作流與白板工具動畫示範');
      assert.deepEqual(await page.locator('.landing-template-item h3').allTextContents(), english ? ['Flowchart', 'Org Chart', 'Timeline'] : ['流程圖', '組織架構圖', '時間軸']);
      assert.equal(await page.locator('.landing-template-cta a').textContent(), english ? 'Try it now' : '立即體驗');
      assert.match(await faq.nth(6).locator('strong').textContent(), english ? /lost when you refresh or leave/ : /重新整理或離開後不會保留/);

      // Only the explicitly excluded animation, demo and thumbnail content may remain Chinese.
      if (english) {
        const untranslated = await page.evaluate(() => {
          const walker = document.createTreeWalker(document.querySelector('.public-site'), NodeFilter.SHOW_TEXT);
          const result = [];
          while (walker.nextNode()) {
            const node = walker.currentNode;
            if (/[\u3400-\u9fff]/.test(node.textContent) && !node.parentElement.closest('.hero-animation, .feature-deferred-visual, .feature-tour-demo, .template-thumbnail')) result.push(node.textContent);
          }
          return result;
        });
        assert.deepEqual(untranslated, []);
      }
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      const geometry = await page.evaluate(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
        return { viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth, hero: rect('.public-hero'), content: rect('.public-hero-content'), header: rect('.public-navbar') };
      });
      assert.ok(geometry.scrollWidth <= width, `${language}/${width}: horizontal overflow ${geometry.scrollWidth}`);
      assert.ok(geometry.content.left >= 0 && geometry.content.right <= width, `${language}/${width}: hero content outside viewport`);
      assert.ok(geometry.content.top >= geometry.header.bottom - 1 && geometry.content.bottom <= geometry.hero.bottom + 1, `${language}/${width}: hero content clipped`);
      for (const index of [0, 1, 2]) {
        await tabs.nth(index).click();
        const panel = page.getByRole('tabpanel').filter({ visible: true });
        assert.equal(await panel.locator('.feature-copy li').count(), 2);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        assert.equal(await panel.locator('.feature-tour-static').getAttribute('inert'), '');
      }
      await tabs.nth(1).click();
      if (process.env.HOMEPAGE_SCREENSHOT_DIR && english && initial === 'zh-TW' && width !== 740) {
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await page.screenshot({ path: `${process.env.HOMEPAGE_SCREENSHOT_DIR}/homepage-en-${width}.png`, fullPage: true });
        await page.screenshot({ path: `${process.env.HOMEPAGE_SCREENSHOT_DIR}/homepage-en-hero-${width}.png` });
      }
    }
    assert.deepEqual(pageErrors, [], `${initial}/${width}: browser errors`);
    await page.close();
    console.log(`homepage i18n: ${initial}/${width}, live switch, retained state, demo exclusions and responsive layout passed`);
  }
} finally {
  await browser?.close();
  await server.close();
}
