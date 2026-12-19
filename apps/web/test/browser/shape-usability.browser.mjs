import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const server = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 5199, strictPort: true } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto('http://127.0.0.1:5199/test/browser/shape-usability.html');
  await page.waitForSelector('.shape-resize-control');
  await page.evaluate(() => document.fonts.ready);
  const shape = id => page.locator(`[data-id="${id}"] .annotation-shape`);
  const node = id => page.evaluate(id => window.shapeTest.nodes().find(node => node.id === id), id);
  const select = async id => { await page.evaluate(id => window.shapeTest.select(id), id); await shape(id).locator('.shape-resize-control').first().waitFor(); };
  const drag = async (id, direction, dx, dy, shift = false) => {
    const box = await shape(id).locator(`[data-direction="${direction}"]`).boundingBox();
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 6 });
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
  };
  const inspect = async () => {
    const result = await page.evaluate(() => [...document.querySelectorAll('.annotation-shape')].map(root => {
      const region = root.querySelector('.shape-text-region'), body = region.querySelector('.sticky-note-text, textarea');
      const outline = root.querySelector('path');
      const shape = root.getBoundingClientRect(), box = region.getBoundingClientRect(), text = body.getBoundingClientRect();
      let inside = true;
      for (let i = 0; i <= 50; i++) for (const [x, y] of [
        [box.left + box.width * i / 50, box.top], [box.left + box.width * i / 50, box.bottom],
        [box.left, box.top + box.height * i / 50], [box.right, box.top + box.height * i / 50],
      ]) inside &&= outline.isPointInFill(new DOMPoint((x - shape.x) / shape.width * 100, (y - shape.y) / shape.height * 100));
      return { name: root.dataset.shape, inside, align: getComputedStyle(body).textAlign,
        centered: Math.abs(text.y + text.height / 2 - box.y - box.height / 2) < 2,
        fits: body.scrollHeight <= region.clientHeight + 1 && body.scrollWidth <= region.clientWidth + 1 };
    }));
    for (const item of result) {
      assert.ok(item.inside, `${item.name}: safe region crosses outline`);
      assert.equal(item.align, 'center', `${item.name}: horizontal alignment`);
      assert.ok(item.centered, `${item.name}: vertical alignment`);
      assert.ok(item.fits, `${item.name}: text overflows`);
    }
  };
  await inspect();
  console.log('Initial outline and centering checks passed');
  assert.equal(await shape('shape-1').locator('.shape-resize-control').count(), 8);
  let before = await node('shape-1');
  const boundaries = await page.evaluate(() => window.shapeTest.boundaries());
  await drag('shape-1', 'e', 80, 60);
  let after = await node('shape-1');
  assert.equal(after.width, before.width + 80);
  assert.equal(after.height, before.height);
  assert.deepEqual(after.position, before.position);
  assert.equal(await page.evaluate(() => window.shapeTest.boundaries()), boundaries + 2);
  before = after;
  await drag('shape-1', 'se', 80, 20, true);
  after = await node('shape-1');
  assert.ok(Math.abs(after.width / after.height - before.width / before.height) < 0.01);
  assert.deepEqual(after.position, before.position);
  before = after;
  await drag('shape-1', 'e', 40, 0, true);
  after = await node('shape-1');
  assert.ok(Math.abs(after.width / after.height - before.width / before.height) < 0.01);
  assert.ok(Math.abs(after.position.y + after.height / 2 - before.position.y - before.height / 2) < 1);
  before = after;
  const control = await shape('shape-1').locator('[data-direction="se"]').boundingBox();
  await page.mouse.move(control.x + 7, control.y + 7);
  await page.mouse.down();
  await page.mouse.move(control.x + 107, control.y + 37);
  await page.keyboard.down('Shift');
  after = await node('shape-1');
  assert.ok(Math.abs(after.width / after.height - before.width / before.height) < 0.01);
  await page.keyboard.up('Shift');
  after = await node('shape-1');
  assert.ok(Math.abs(after.width / after.height - before.width / before.height) > 0.02);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  after = await node('shape-1');
  assert.equal(after.width, before.width);
  assert.equal(after.height, before.height);
  assert.deepEqual(after.position, before.position);
  await page.evaluate(() => window.shapeTest.zoom(0.4));
  console.log('Free resize, Shift and Escape checks passed');
  for (const id of ['shape-15', 'shape-16', 'shape-17', 'shape-18', 'shape-21']) {
    await select(id);
    before = await node(id);
    await drag(id, 'se', 24, 8);
    after = await node(id);
    assert.ok(after.width > before.width + 50, id);
    assert.ok(Math.abs(after.width / after.height - before.width / before.height) > 0.03, id);
    if (after.data.templateGeometry) assert.equal(after.width, after.data.templateGeometry.width);
  }
  await page.evaluate(() => window.shapeTest.reset());
  console.log('Formerly constrained shapes and template resize checks passed');
  await select('shape-1');
  await shape('shape-1').dblclick();
  const input = shape('shape-1').locator('textarea');
  await input.fill('第一行\n第二行');
  await inspect();
  assert.equal(await shape('shape-1').locator('.shape-resize-control').count(), 0);
  before = await node('shape-1');
  await input.fill('滿'.repeat(4000));
  assert.equal(await input.inputValue(), '第一行\n第二行');
  await shape('shape-1').getByRole('status').waitFor();
  after = await node('shape-1');
  assert.equal(after.height, before.height);
  await input.fill('短文字');
  await input.evaluate(input => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '貼上'.repeat(2000));
    const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    if (!event.defaultPrevented) throw new Error('Overfull paste was not rejected');
  });
  assert.equal(await input.inputValue(), '短文字');
  await input.evaluate(input => {
    input.setSelectionRange(0, input.value.length);
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, '組字'.repeat(2000));
    input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  });
  assert.equal(await input.inputValue(), '短文字');
  await input.fill('# 標題\n內容');
  await input.press('Control+Enter');
  await inspect();
  await shape('shape-1').dblclick();
  await input.fill('長'.repeat(180));
  await input.press('Control+Enter');
  await drag('shape-1', 'se', -2000, -2000);
  await inspect();
  after = await node('shape-1');
  assert.ok(after.width >= 24 && after.height >= 24);
  assert.ok(after.width > 24 || after.height > 24, 'Text must stop the resize before clipping');
  // Removing text unlocks sub-160px resizing; root padding must not force it larger.
  await shape('shape-1').dblclick();
  await input.fill('');
  await input.press('Control+Enter');
  await drag('shape-1', 'se', -2000, -2000);
  after = await node('shape-1');
  assert.equal(after.width, 24);
  assert.equal(after.height, 24);
  assert.ok(Math.abs((await shape('shape-1').boundingBox()).width - 24) < 1);
  assert.ok(Math.abs((await shape('shape-1').boundingBox()).height - 24) < 1);
  await drag('shape-1', 'se', 96, 96);
  await shape('shape-1').dblclick();
  await input.fill('輸入文字到達邊界時應自動換到下一行');
  assert.equal(await input.inputValue(), '輸入文字到達邊界時應自動換到下一行');
  assert.ok(await input.evaluate(element => element.scrollHeight > parseFloat(getComputedStyle(element).fontSize) * 2));
  assert.ok((await node('shape-1')).width < 160);
  await input.press('Control+Enter');
  await inspect();
  before = await node('shape-3');
  await page.evaluate(() => window.shapeTest.patch('shape-3', '舊內容'.repeat(100)));
  await page.waitForFunction(() => window.shapeTest.nodes().find(node => node.id === 'shape-3').height > 320);
  after = await node('shape-3');
  assert.equal(after.data.label, '舊內容'.repeat(100));
  assert.ok(Math.abs(after.position.x + after.width / 2 - before.position.x - before.width / 2) < 1);
  assert.ok(Math.abs(after.position.y + after.height / 2 - before.position.y - before.height / 2) < 1);
  await inspect();
  await page.evaluate(() => window.shapeTest.readonly(true));
  assert.equal(await page.locator('.shape-resize-control').count(), 0);
  await shape('shape-1').dblclick();
  assert.equal(await page.locator('textarea').count(), 0);
  // Exercise the production graph, local persistence and Yjs undo history.
  await page.goto('http://127.0.0.1:5199/test/browser/shape-resize-editor.html');
  const rectangle = page.locator('[data-id="rectangle"] .annotation-shape');
  await rectangle.waitFor({ timeout: 20000 }).catch(async error => {
    console.log({ errors, body: (await page.locator('body').innerText()).slice(0, 3000) });
    throw error;
  });
  await rectangle.click();
  await rectangle.locator('.shape-resize-control').first().waitFor();
  const originalSize = await rectangle.boundingBox();
  const editorControl = await rectangle.locator('[data-direction="se"]').boundingBox();
  await page.mouse.move(editorControl.x + 7, editorControl.y + 7);
  await page.mouse.down();
  await page.mouse.move(editorControl.x + 87, editorControl.y + 47, { steps: 6 });
  await page.mouse.up();
  const enlargedSize = await rectangle.boundingBox();
  assert.ok(enlargedSize.width > originalSize.width + 70);
  await page.waitForFunction(async () => (await window.readShapeDocument())?.nodes[0]?.width > 320);
  const savedWidth = await page.evaluate(async () => (await window.readShapeDocument()).nodes[0].width);
  await page.locator('.editor-wrap').focus();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => Math.abs(parseFloat(document.querySelector('[data-id="rectangle"] .annotation-shape').style.width) - 320) < 1);
  await page.keyboard.press('Control+y');
  await page.waitForFunction(savedWidth => Math.abs(parseFloat(document.querySelector('[data-id="rectangle"] .annotation-shape').style.width) - savedWidth) < 1, savedWidth);
  await page.waitForFunction(async savedWidth => Math.abs((await window.readShapeDocument()).nodes[0].width - savedWidth) < 1, savedWidth);
  await page.reload();
  await rectangle.waitFor();
  assert.ok(Math.abs(await rectangle.evaluate(element => parseFloat(element.style.width)) - savedWidth) < 1);
  await rectangle.dblclick();
  await rectangle.locator('textarea').fill('');
  await rectangle.locator('textarea').press('Control+Enter');
  const smallControl = await rectangle.locator('[data-direction="se"]').boundingBox();
  await page.mouse.move(smallControl.x + 7, smallControl.y + 7);
  await page.mouse.down();
  await page.mouse.move(smallControl.x - 2000, smallControl.y - 2000, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(async () => (await window.readShapeDocument())?.nodes[0]?.width === 24);
  await page.reload();
  await rectangle.waitFor();
  assert.equal(await rectangle.evaluate(element => parseFloat(element.style.width)), 24);
  assert.equal(await rectangle.evaluate(element => parseFloat(element.style.height)), 24);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, shapes: 20, templates: 20, eightControls: true,
    freeResize: true, liveShift: true, escape: true, zoom: true, centered: true,
    boundedInput: true, paste: true, ime: true, markdown: true, minimumSize: true, sub160Resize: true, autoWrap: true, legacyContent: true,
    readonly: true, savedReload: true, undoRedo: true }));
} finally { await browser?.close(); await server.close(); }
