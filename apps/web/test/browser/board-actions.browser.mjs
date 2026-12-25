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

runBoardTest('11 受限角色和勾選以觸控、滑鼠及鍵盤提示，維持原權限與勾選', async (browser) => {
  const page = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 844 } });
  await page.route('**/*', isolate);
  await page.goto(BASE + '/test/browser/board-actions.html#sharing-restrictions');
  const row = name => page.locator('.share-row').filter({ hasText: name + '@example.test' });
  const feedback = message => page.getByRole('alert').filter({ hasText: message }).waitFor();
  for (const [name, message] of [['owner', '白板擁有者'], ['self', '自己的白板權限'], ['viewer', '請先勾選']]) {
    const person = row(name);
    const role = person.locator('button[aria-disabled=true]');
    const checkbox = person.getByRole('checkbox');
    await role.scrollIntoViewIfNeeded();
    const box = await role.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await feedback(message);
    await role.press('Enter');
    await role.press('Space');
    await role.press('ArrowDown');
    assert.equal(await person.getByRole('combobox').count(), 0);
    if (name !== 'viewer') {
      assert.equal(await checkbox.getAttribute('aria-disabled'), 'true');
      await checkbox.click({ force: true });
      assert.equal(await checkbox.isChecked(), true);
      await checkbox.press('Space');
      assert.equal(await checkbox.isChecked(), true);
      await checkbox.press('Enter');
      assert.equal(await checkbox.isChecked(), true);
    }
    assert.equal(await checkbox.isChecked(), name !== 'viewer');
    assert.equal(await page.getByRole('dialog').count(), 1);
    assert.equal(await page.locator('#result').textContent(), 'PENDING');
  }
});
