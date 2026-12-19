import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const server = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 5199, strictPort: true } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto('http://127.0.0.1:5199/test/browser/arrow-font.html');
  const edge = id => page.locator(`.react-flow__edge[data-id="${id}"]`);
  const label = id => edge(id).locator('.react-flow__edge-text');
  const panel = page.getByRole('complementary', { name: '箭頭樣式', exact: true });
  const text = panel.getByRole('textbox', { name: '箭頭文字', exact: true });
  const font = panel.getByRole('spinbutton', { name: '箭頭文字大小', exact: true });
  const choose = async id => { await edge(id).locator('.react-flow__edge-textwrapper').click(); await panel.waitFor(); };
  const snapshot = async id => page.evaluate(id => window.arrowSnapshot().find(edge => edge.id === id), id);
  await label('default').waitFor();
  assert.equal(await label('default').evaluate(element => getComputedStyle(element).fontSize), '12px');
  assert.equal(await label('existing').evaluate(element => getComputedStyle(element).fontSize), '24px');
  assert.ok(await page.evaluate(() => window.templateFontSizes().every(value => value === 12)));
  await choose('default');
  assert.equal(await font.inputValue(), '12');
  const boxes = await panel.locator('.arrow-text, .arrow-font-size').evaluateAll(elements => elements.map(element => {
    const { x, y, width, height } = element.getBoundingClientRect(); return { x, y, width, height };
  }));
  assert.ok(Math.abs(boxes[0].y - boxes[1].y) < 1 && Math.abs(boxes[0].height - boxes[1].height) < 1);
  assert.ok(boxes[1].x >= boxes[0].x + boxes[0].width + 7);
  assert.equal(await font.evaluate(input => getComputedStyle(input).borderTopWidth), '0px', 'Font unit shares a single border');
  const before = await snapshot('default');
  await font.fill('36');
  assert.equal(await label('default').evaluate(element => getComputedStyle(element).fontSize), '12px', 'Wait until Enter/blur');
  await font.press('Enter');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-id="default"] .react-flow__edge-text')).fontSize === '36px');
  const changed = await snapshot('default');
  assert.equal(changed.labelStyle.fontSize, 36);
  assert.equal(changed.labelStyle.fill, before.labelStyle.fill);
  assert.deepEqual(changed.style, before.style);
  assert.deepEqual(changed.data, before.data);
  await page.waitForFunction(() => {
    const wrapper = document.querySelector('[data-id="default"] .react-flow__edge-textwrapper');
    const text = wrapper.querySelector('text').getBBox(), background = wrapper.querySelector('rect').getBBox();
    return background.width >= text.width && background.height >= text.height;
  });
  const backgroundFits = await edge('default').locator('.react-flow__edge-textwrapper').evaluate(wrapper => {
    const text = wrapper.querySelector('text').getBBox(), background = wrapper.querySelector('rect').getBBox();
    return background.width >= text.width && background.height >= text.height;
  });
  assert.ok(backgroundFits, 'Background must fit the changed label');
  await page.locator('.editor-wrap').focus();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-id="default"] .react-flow__edge-text')).fontSize === '12px');
  await page.keyboard.press('Control+y');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-id="default"] .react-flow__edge-text')).fontSize === '36px');
  for (const invalid of ['', '7', '97', '14.5']) {
    await font.fill(invalid); await text.click(); assert.equal(await font.inputValue(), '36');
  }
  assert.equal((await snapshot('default')).labelStyle.fontSize, 36);
  await choose('existing');
  assert.equal(await font.inputValue(), '24');
  await font.fill('32');
  await text.click();
  assert.equal((await snapshot('existing')).labelStyle.fontSize, 32);
  assert.equal((await snapshot('default')).labelStyle.fontSize, 36);
  await text.fill('');
  await font.fill('20'); await font.press('Enter');
  await text.fill('新增文字');
  assert.equal(await label('existing').evaluate(element => getComputedStyle(element).fontSize), '20px');
  await font.fill('24'); await font.press('Enter');
  if (process.env.ARROW_FONT_SCREENSHOT) await page.screenshot({ path: process.env.ARROW_FONT_SCREENSHOT });
  await page.getByRole('button', { name: '鎖定個人白板編輯', exact: true }).click();
  assert.ok(await font.isDisabled());
  assert.ok(await text.isDisabled());
  await page.reload();
  await label('existing').waitFor();
  assert.equal(await label('existing').evaluate(element => getComputedStyle(element).fontSize), '24px');
  assert.equal(await label('default').evaluate(element => getComputedStyle(element).fontSize), '36px');
  await choose('existing');
  assert.equal(await font.inputValue(), '24');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, sameRow: true, default12: true, templates12: true, preserveExisting: true,
    enterAndBlur: true, invalidValues: true, emptyLabel: true, textBackground: true, undoRedo: true, lock: true, savedReload: true }));
} finally { await browser?.close(); await server.close(); }
