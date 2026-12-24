import assert from 'node:assert/strict';
import { BASE, isolate, runBoardTest } from './board-lock-support.mjs';

runBoardTest('白板卡片、移動、專案選單及分享操作', async (browser) => {
  const page = await browser.newPage({ locale: 'zh-TW' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', isolate);
  await page.goto(BASE + '/test/browser/board-actions.html');
  await page.waitForFunction(() => document.querySelector('#result').textContent !== 'PENDING');
  const result = JSON.parse(await page.locator('#result').textContent());
  assert.equal(result.passed, true, result.error);
  assert.deepEqual(errors, []);
});
