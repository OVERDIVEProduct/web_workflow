// Optional development-only E2E: no Playwright dependency is added to the project.
// npm install --no-save --package-lock=false playwright; npx playwright install chromium
// npm run dev --workspace web -- --host 127.0.0.1 --port 5173
// node apps/web/test/browser/condition-mapping.browser.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base = process.env.MAPPING_TEST_URL || 'http://127.0.0.1:5173/test/browser/condition-mapping.html';
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await context.grantPermissions(['clipboard-read', 'clipboard-write']);
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(6000);
const left = page.getByLabel('條件 1 左值', { exact: true });
const right = page.getByLabel('條件 1 右值', { exact: true });
const input = page.locator('.nce-input');
const src = name => input.getByRole('button', { name: `選取欄位 ${name}`, exact: true }).first();
const val = name => input.getByRole('button', { name: `選取值 ${name}`, exact: true }).first();
const view = name => input.getByRole('button', { name, exact: true }).click();
async function drag(source, target) {
  await source.scrollIntoViewIfNeeded(); await target.scrollIntoViewIfNeeded();
  const a = await source.boundingBox(), b = await target.boundingBox();
  assert.ok(a && b, 'Drag source and destination must be visible');
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 20 });
  // A second motion over the destination is needed for reliable native dragover.
  await page.mouse.move(x + 1, y);
  await page.mouse.up();
}
async function expectValue(locator, expected, mode) {
  await page.waitForFunction(({ label, expected }) => {
    const el = document.querySelector(`input[aria-label="${label}"]`);
    return el?.value === expected;
  }, { label: await locator.getAttribute('aria-label'), expected });
  assert.equal(await locator.inputValue(), expected);
  if (mode) {
    const group = page.getByRole('group', { name: `${await locator.getAttribute('aria-label')}模式`, exact: true });
    assert.equal(await group.getByRole('button', {name:mode, exact:true}).getAttribute('aria-pressed'), 'true');
  }
}
async function paste(locator, text) {
  await page.evaluate(value => navigator.clipboard.writeText(value), text);
  await locator.focus(); await locator.press('Control+a'); await locator.press('Control+v');
}
const expression = field => `{{ $json.${field} }}`;
try {
  for (const kind of ['filter', 'if']) {
    await page.goto(`${base}?kind=${kind}`);
    await page.getByRole('dialog').waitFor();
    await view('Table');
    await drag(src('price'), left); await expectValue(left, expression('price'), 'Expression');
    await page.getByLabel('條件 1 比較方式').selectOption('number:gt');
    await right.fill('100');
    await drag(src('stock'), left); await expectValue(left, expression('stock'), 'Expression');
    await drag(src('price'), right); await expectValue(right, expression('price'), 'Expression');
    await drag(src('stock'), right); await expectValue(right, expression('stock'), 'Expression');
    await drag(val('150'), left); await expectValue(left, '150', 'Fixed');
    await drag(val('8'), right); await expectValue(right, '8', 'Fixed');
    await drag(src('stock'), left); await expectValue(left, expression('stock'), 'Expression');
    // Real clipboard replacement must switch modes and restore both on undo/redo.
    await paste(right, expression('stock')); await expectValue(right, expression('stock'), 'Expression');
    await paste(right, '3.14'); await expectValue(right, '3.14', 'Fixed');
    await right.press('Control+z'); await expectValue(right, expression('stock'), 'Expression');
    await right.press('Control+y'); await expectValue(right, '3.14', 'Fixed');
    await page.waitForFunction(() => {
      const c = JSON.parse(document.querySelector('#saved-config').textContent);
      return c.conditions?.[0]?.right?.kind === 'literal' && c.conditions[0].right.value === 3.14;
    });
    await view('Schema');
    await drag(src('stock'), left); await expectValue(left, expression('stock'), 'Expression');
    await drag(val('50'), left); await expectValue(left, '50', 'Fixed');
    await drag(src('price'), right); await expectValue(right, expression('price'), 'Expression');
    await drag(val('8'), right); await expectValue(right, '8', 'Fixed');
    await view('JSON');
    await drag(src('"price"'), left); await expectValue(left, expression('price'), 'Expression');
    await drag(val('8'), left); await expectValue(left, '8', 'Fixed');
    await drag(src('"總 金額"'), right); await expectValue(right, '{{ $json.nested["order.total"][0]["總 金額"] }}', 'Expression');
    await drag(val('7'), right); await expectValue(right, '7', 'Fixed');
    await page.getByLabel('條件 1 比較方式').selectOption('string:eq');
    await paste(right, '00123'); await expectValue(right, '00123', 'Fixed');
    await drag(val('"{{ $json.stock }}"'), left); await expectValue(left, expression('stock'), 'Fixed');
    await paste(right, expression('stock')); await expectValue(right, expression('stock'), 'Expression');
    // A literal containing expression delimiters is not evaluated by a Value drag.
    await page.waitForFunction(() => {
      const c = JSON.parse(document.querySelector('#saved-config').textContent);
      return c.conditions[0].left.kind === 'literal' && c.conditions[0].left.value === '{{ $json.stock }}' &&
        c.conditions[0].right.kind === 'path';
    });
    await page.getByLabel('條件 1 比較方式').selectOption('boolean:eq');
    await paste(right, 'false'); await expectValue(right, 'false', 'Fixed');
    await paste(right, expression('active')); await expectValue(right, expression('active'), 'Expression');
    await page.getByLabel('條件 1 比較方式').selectOption('number:gt');
    await drag(src('"price"'), right); await expectValue(right, expression('price'), 'Expression');
    await drag(src('"stock"'), left); await expectValue(left, expression('stock'), 'Expression');
    await page.getByRole('button', { name: '清除條件 1 左值', exact: true }).click();
    await expectValue(left, '', 'Expression');
    await drag(src('"stock"'), left); await expectValue(left, expression('stock'), 'Expression');
    await left.press('Control+z'); await expectValue(left, '', 'Expression');
    await left.press('Control+y'); await expectValue(left, expression('stock'), 'Expression');
    await page.waitForFunction(() => {
      const c = JSON.parse(document.querySelector('#saved-config').textContent);
      return c.conditions[0].left.segments?.[0] === 'stock' && c.conditions[0].right.segments?.[0] === 'price';
    });
    await page.getByLabel('上游節點').selectOption('branch');
    await page.getByLabel('上游 Run').selectOption('branch-run-2');
    await page.getByLabel('上游輸出端口').selectOption('true');
    await view('Table');
    await drag(src('price'), left);
    const upstreamExpression = '{{ $node["branch"].item("true").json.price }}';
    await expectValue(left, upstreamExpression, 'Expression');
    await page.waitForFunction((expected) => {
      const c = JSON.parse(document.querySelector('#saved-config').textContent);
      return c.conditions[0].left.kind === 'expression' && c.conditions[0].left.value === expected;
    }, upstreamExpression);
    const actualInputBeforePin = await page.locator('#actual-input').textContent();
    assert.equal(actualInputBeforePin, JSON.stringify([
      { json: { price: 50, stock: 8, name: 'A', identifier: '00123', template: '{{ $json.stock }}', active: false, nested: { 'order.total': [{ '總 金額': 7 }] } } },
      { json: { price: 150, stock: 12, name: 'B', identifier: '00888', template: 'plain', active: true, nested: { 'order.total': [{ '總 金額': 12 }] } } },
      { json: { price: 300, stock: 30, name: 'C', identifier: '00007', template: 'ordinary', active: true, nested: { 'order.total': [{ '總 金額': 30 }] } } },
    ]));
    await page.getByRole('button', { name: '釘選資料', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '已釘選輸出' }).waitFor();
    const pinned = JSON.parse(await page.locator('#pinned-data').textContent());
    assert.equal(pinned.version, 1);
    assert.equal(pinned.sourceRunId, 'target-run');
    const expectedPinPort = kind === 'if' ? 'true' : 'main';
    assert.deepEqual(pinned.outputItemsByPort[expectedPinPort], JSON.parse(actualInputBeforePin));
    if (kind === 'if') assert.deepEqual(pinned.outputItemsByPort.false, []);
    await page.getByRole('button', { name: '取消釘選', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#pinned-data')?.textContent === 'null');
    assert.equal(await page.locator('#actual-input').textContent(), actualInputBeforePin);
    await page.getByLabel('上游節點').selectOption('');
    await expectValue(left, upstreamExpression, 'Expression');
    assert.equal(await page.locator('.nce-output [draggable="true"]').count(), 0);
    console.log(`PASS ${kind}: Schema/Table/JSON and upstream Key→Expression mapping, Value→Fixed, clipboard modes, undo/redo, autosave, pin/unpin preserves actual input`);
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
