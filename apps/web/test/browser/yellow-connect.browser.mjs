import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const server = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 5199, strictPort: true } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } });
  page.setDefaultTimeout(12000);
  const errors = []; page.on('pageerror', error => errors.push(String(error)));
  await page.goto('http://127.0.0.1:5199/test/browser/yellow-connect.html');
  const object = id => page.locator(`.react-flow__node[data-id="${id}"] > .sticky-note`);
  const port = (id, type, side) => object(id).locator(`.${type}.react-flow__handle-${side}`);
  const yellow = (id, side) => page.locator(`.template-expand-button[data-node-id="${id}"][data-side="${side}"]`);
  const snapshot = () => page.evaluate(() => window.yellowSnapshot());
  const point = async locator => { const box = await locator.boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
  const moveTo = async p => page.mouse.move(p.x, p.y, { steps: 8 });
  const undo = async count => {
    await page.locator('.editor-wrap').focus(); await page.keyboard.press('Control+z');
    await page.waitForFunction(count => window.yellowSnapshot().edges.length === count, count);
  };
  const start = async (id, side, grey = false) => {
    await object(id).click();
    const p = await point(grey ? port(id, 'source', side) : yellow(id, side));
    await page.mouse.move(p.x, p.y); await page.mouse.down();
    await page.mouse.move(p.x + 7, p.y + 7);
    await page.locator('.react-flow__connection-path').waitFor();
  };
  const drop = async (target, side) => {
    await moveTo(await point(port(target, 'target', side)));
    const preview = await page.locator('.react-flow__connection-path').evaluate(path => ({ d: path.getAttribute('d'), stroke: getComputedStyle(path).stroke, width: getComputedStyle(path).strokeWidth }));
    await page.mouse.up();
    return preview;
  };
  await object('template').waitFor();
  const initialPositions = (await snapshot()).nodes.map(node => [node.id, node.position]);
  await start('source', 'right', true);
  const greyPreview = await drop('right', 'left');
  await page.waitForFunction(() => window.yellowSnapshot().edges.length === 1);
  const greyEdge = (await snapshot()).edges[0];
  await undo(0);
  await start('source', 'right');
  assert.equal(await page.locator('.template-expansion-preview').count(), 0);
  const yellowPreview = await drop('right', 'left');
  await page.waitForFunction(() => window.yellowSnapshot().edges.length === 1);
  const edge = (await snapshot()).edges[0];
  for (const key of ['type', 'source', 'target', 'sourceHandle', 'targetHandle', 'style', 'data']) assert.deepEqual(edge[key], greyEdge[key], key);
  assert.deepEqual(yellowPreview, greyPreview, 'Yellow and grey preview paths/styles must match');
  assert.equal((await snapshot()).nodes.length, 6, 'Dragging must not create an object');
  await start('source', 'right'); await drop('right', 'left');
  assert.equal((await snapshot()).edges.length, 1, 'Reject duplicate connections');
  for (const [side, target, endSide] of [['left', 'left', 'right'], ['top', 'top', 'bottom'], ['bottom', 'bottom', 'top']]) {
    await start('source', side); await drop(target, endSide);
  }
  await page.waitForFunction(() => window.yellowSnapshot().edges.length === 4);
  for (const mode of ['escape', 'blank', 'blur', 'self', 'pointercancel']) {
    await start('source', 'right');
    if (mode === 'self') await moveTo(await point(port('source', 'target', 'top')));
    else if (mode === 'blank') await page.mouse.move(760, 700, { steps: 6 });
    else await moveTo(await point(port('template', 'target', 'left')));
    if (mode === 'escape') await page.keyboard.press('Escape');
    if (mode === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    if (mode === 'pointercancel') await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })));
    await page.mouse.up();
    assert.equal((await snapshot()).edges.length, 4, mode);
    assert.equal((await snapshot()).nodes.length, 6, mode);
    assert.equal(await page.locator('.react-flow__connection-path').count(), 0, mode);
  }
  // Text and template shapes use the same yellow drag entry point.
  await start('bottom', 'right'); await drop('template', 'bottom');
  await page.waitForFunction(() => window.yellowSnapshot().edges.length === 5);
  await undo(4);
  await page.keyboard.press('Control+y');
  await page.waitForFunction(() => window.yellowSnapshot().edges.length === 5);
  await start('template', 'left'); await drop('top', 'right');
  await page.waitForFunction(() => window.yellowSnapshot().edges.length === 6);
  assert.equal((await snapshot()).edges.find(edge => edge.source === 'template').sourceHandle, 'template-source-left');
  await undo(5);
  assert.deepEqual((await snapshot()).nodes.map(node => [node.id, node.position]), initialPositions, 'Connecting must not move objects');
  await object('source').click();
  await yellow('source', 'left').click();
  await page.waitForFunction(() => window.yellowSnapshot().nodes.length === 7);
  assert.equal((await snapshot()).edges.length, 5, 'Sticky click adds only a note');
  await object('source').click();
  await yellow('source', 'top').focus(); await yellow('source', 'top').press('Enter');
  await page.waitForFunction(() => window.yellowSnapshot().nodes.length === 8);
  await object('source').click();
  const sourceBox = await object('source').boundingBox();
  const previousX = (await snapshot()).nodes.find(node => node.id === 'source').position.x;
  await page.mouse.move(sourceBox.x + 30, sourceBox.y + sourceBox.height / 2); await page.mouse.down();
  await page.mouse.move(sourceBox.x + 70, sourceBox.y + sourceBox.height / 2 + 20, { steps: 8 }); await page.mouse.up();
  await page.waitForFunction(x => window.yellowSnapshot().nodes.find(node => node.id === 'source').position.x !== x, previousX);
  const saved = await snapshot();
  await page.reload(); await object('source').waitFor();
  assert.equal((await snapshot()).edges.length, 5);
  assert.equal((await snapshot()).nodes.length, 8);
  for (const id of ['source', 'left', 'right', 'top', 'bottom', 'template'])
    assert.deepEqual((await snapshot()).nodes.find(node => node.id === id).position, saved.nodes.find(node => node.id === id).position);
  await page.locator('.editor-wrap').focus(); await page.keyboard.press('Control+a');
  assert.equal(await page.locator('.template-expand-button').count(), 0, 'Hide yellow controls for multiple selection');
  await object('source').dblclick();
  await object('source').locator('textarea').waitFor();
  assert.equal(await page.locator('.template-expand-button').count(), 0, 'Hide yellow controls while editing');
  await object('source').locator('textarea').press('Escape');
  await object('source').click();
  await page.getByRole('button', { name: '鎖定個人白板編輯', exact: true }).click();
  assert.equal(await page.locator('.template-expand-button').count(), 0);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, nativeGreyParity: true, fourDirections: true, noDuplicate: true,
    escape: true, blank: true, blur: true, self: true, pointerCancel: true, textAndTemplate: true, clickAdds: true,
    keyboardAdds: true, undoRedo: true, savedReload: true, multiSelectionAndEditing: true, locked: true }));
} finally { await browser?.close(); await server.close(); }
