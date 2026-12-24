import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const server = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => console.error(error.message));
  await page.goto(server.resolvedUrls.local[0] + 'test/browser/editor-i18n.html');
  const language = language => page.evaluate(language => window.updatePreferences({ language }), language);
  const tool = name => page.locator('.editor-dock').getByRole('button', { name, exact: true }).click();
  const panel = page.locator(".editor-tool-panel");
  const saved = page.locator('[data-id="saved"] .sticky-note-text');
  await saved.waitFor();
  await tool("新增便條紙");
  await panel.getByText("拖曳到白板").waitFor();
  await language("en");
  await panel.getByText("Drag to board").waitFor();
  assert.equal(await saved.innerText(), "輸入文字");
  const pane = page.locator('.react-flow__pane');
  const place = (x, y) => pane.click({ position: { x, y } });
  const checkPanel = async () => {
    await page.evaluate(() => document.fonts.ready);
    assert.doesNotMatch(await panel.evaluate(el => [
      el.innerText, ...Array.from(el.querySelectorAll('[title],[aria-label],[placeholder]'),
        e => [e.title, e.ariaLabel, e.placeholder].join(' ')),
    ].join(' ')), /\p{Script=Han}/u);
    assert.deepEqual(await panel.evaluate(el => [el, ...el.querySelectorAll('h2,button,span,p,small,label')]
      .filter(e => e.innerText.trim() && e.scrollWidth > e.clientWidth + 1).map(e => e.innerText)), []);
  };
  await checkPanel();
  assert.doesNotMatch(await page.locator('.editor-dock').evaluate(el =>
    Array.from(el.querySelectorAll('button'), e => e.title + e.ariaLabel).join(' ')), /\p{Script=Han}/u);
  await panel.getByRole('button', { name: /Edit fill color/i }).click();
  await panel.getByText('Opacity', { exact: true }).waitFor();
  await checkPanel();
  await panel.getByRole('button', { name: 'Back to styles' }).click();
  await place(250, 220);
  const note = page.locator('.react-flow__node .annotation-sticky');
  await note.getByText('Double-click to type...', { exact: true }).waitFor();
  await language('zh-TW');
  await note.getByText('雙擊輸入內容...', { exact: true }).waitFor();
  await language('en');
  await note.dblclick();
  const input = note.locator('textarea');
  assert.equal(await input.inputValue(), '');
  await input.fill('保留 Keep');
  await input.press('Control+Enter');
  await note.getByText("保留 Keep").waitFor();
  const stored = page.locator('.editor-durability-status[data-saved="true"]');
  await stored.waitFor();
  const before = await page.evaluate(() => window.readBoard());
  assert.ok(before.nodes.some(n => n.data.label === "保留 Keep"));
  await language('zh-TW');
  await panel.getByText('填滿顏色').waitFor();
  await language('en');
  await panel.getByText('Fill color').waitFor();
  assert.deepEqual(await page.evaluate(() => window.readBoard()), before);
  await page.reload();
  await note.getByText('保留 Keep').waitFor();
  assert.equal(await saved.innerText(), '輸入文字');
  await note.click();
  await page.keyboard.press('Delete');
  await note.waitFor({ state: 'detached' });
  await tool('Text');
  await panel.getByText('Text formatting').first().waitFor();
  await checkPanel();
  await place(250, 220);
  await page.locator('.annotation-text').getByText('Enter text').waitFor();
  await tool('Shape');
  await panel.getByText('Stroke color').waitFor();
  await checkPanel();
  await place(300, 530);
  assert.equal(await page.locator('.shape-placeholder').innerText(), 'Shape');
  await language('zh-TW');
  await panel.getByText('線框顏色').waitFor();
  await page.locator('.annotation-text').getByText('輸入文字').first().waitFor();
  assert.equal(await page.locator('.shape-placeholder').innerText(), '形狀');
  await language('en');
  await tool('Templates');
  await panel.getByText('Paid unlock').first().waitFor();
  await checkPanel();
  assert.deepEqual(await panel.locator('.template-card > span').allTextContents(),
    ['Mind Map', 'Flowchart', 'Org Chart', 'Timeline', 'Learning Map', 'User Journey Map']);
  await page.setViewportSize({ width: 740, height: 800 });
  await checkPanel();
  await page.setViewportSize({ width: 1440, height: 900 });
  await language('zh-TW');
  await panel.getByText('付費解鎖').first().waitFor();
  await panel.getByText('流程圖').click();
  await language('en');
  await panel.getByText(/press Esc/).waitFor();
  await page.keyboard.press('Escape');
  await panel.getByText('Flowchart').click();
  await place(850, 350);
  await page.waitForFunction(() => document.querySelectorAll(".react-flow__node").length === 9);
  await stored.waitFor();
  assert.equal((await page.evaluate(() => window.readBoard())).nodes.length, 9);
  console.log('PASS editor i18n, local persistence, CRUD and template placement');
} finally {
  await browser?.close();
  await server.close();
}
