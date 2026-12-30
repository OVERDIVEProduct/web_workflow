import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const server = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 0, hmr: false } });
const names = {
  'zh-TW': { manualTrigger: '手動觸發', webhookTrigger: 'Webhook', scheduleTrigger: '排程觸發', httpRequest: 'HTTP 請求', discord: 'Discord', filter: '篩選', if: '條件判斷', set: '設定資料', sort: '排序', limit: '限制', splitOut: '拆分陣列', output: '輸出' },
  en: { manualTrigger: 'Manual Trigger', webhookTrigger: 'Webhook', scheduleTrigger: 'Schedule Trigger', httpRequest: 'HTTP Request', discord: 'Discord', filter: 'Filter', if: 'If', set: 'Set Data', sort: 'Sort', limit: 'Limit', splitOut: 'Split Out', output: 'Output' },
};
const placeholders = {
  'zh-TW': { httpRequest: '請在後續設定欄位', webhookTrigger: 'Webhook 觸發節點', scheduleTrigger: '排程觸發節點', discord: 'Discord' },
  en: { httpRequest: 'Configure the fields below.', webhookTrigger: 'Webhook trigger', scheduleTrigger: 'Schedule trigger', discord: 'Discord' },
};
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); console.error(error); });
  await page.route('**/api/**', route => new URL(route.request().url()).pathname.startsWith('/api/') ? route.fulfill({ status: 404, json: {} }) : route.continue());
  await page.goto(server.resolvedUrls.local[0] + 'test/browser/node-names.html');
  await page.waitForFunction(() => window.nodeNamesFixture);
  const setLanguage = language => page.evaluate(language => window.nodeNamesFixture.setLanguage({ language }), language);
  const open = kind => page.evaluate(kind => window.nodeNamesFixture.open(kind), kind);
  const close = async () => { await open(null); await page.locator('#workflow-node-label').waitFor({ state: 'detached' }); };
  const read = () => page.evaluate(() => window.nodeNamesFixture.read());
  const canvas = kind => page.locator(`.react-flow__node[data-id="${kind}"] .workflow-node-label`);
  for (const language of ['zh-TW', 'en']) {
    await setLanguage(language);
    for (const [kind, expected] of Object.entries(names[language])) {
      assert.equal(await canvas(kind).textContent(), expected, `${language} ${kind} canvas`);
      assert.equal(await canvas(kind).locator('small').count(), 0, `${language} ${kind} has no extra default name`);
      assert.equal(await canvas(kind).evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight), true, `${language} ${kind} label fits`);
      await open(kind);
      const input = page.locator('#workflow-node-label');
      await input.waitFor();
      assert.equal(await input.inputValue(), '');
      assert.equal(await input.getAttribute('placeholder'), placeholders[language][kind] ?? (language === 'zh-TW' ? '新節點' : 'New node'));
      await close();
    }
    assert.ok((await read()).every(node => node.data.label === ''));
  }
  for (const kind of Object.keys(names.en)) {
    await open(kind);
    await page.locator('#workflow-node-label').fill('New node');
    await close();
    assert.equal(await canvas(kind).textContent(), 'New node', `${kind} keeps a user-entered placeholder-like name`);
    await open(kind);
    await page.locator('#workflow-node-label').fill('');
    await close();
    assert.equal(await canvas(kind).textContent(), names.en[kind]);
  }
  await open('httpRequest');
  let input = page.locator('#workflow-node-label');
  await input.fill('我的站點');
  await close();
  assert.equal(await canvas('httpRequest').textContent(), '我的站點');
  const before = await read();
  await setLanguage('zh-TW');
  assert.deepEqual(await read(), before, 'switching language does not write labels');
  assert.equal(await canvas('httpRequest').textContent(), '我的站點');
  await open('httpRequest');
  input = page.locator('#workflow-node-label');
  await input.fill('New node');
  await close();
  assert.equal(await canvas('httpRequest').textContent(), 'New node');
  await open('httpRequest');
  await page.locator('#workflow-node-label').fill('Configure the fields below.');
  await close();
  assert.equal(await canvas('httpRequest').textContent(), 'Configure the fields below.');
  await page.reload();
  await page.waitForFunction(() => window.nodeNamesFixture);
  assert.equal(await canvas('httpRequest').textContent(), 'Configure the fields below.');
  await open('httpRequest');
  await page.locator('#workflow-node-label').fill('');
  await setLanguage('en');
  assert.equal(await page.locator('#workflow-node-label').getAttribute('placeholder'), 'Configure the fields below.');
  await close();
  assert.equal(await canvas('httpRequest').textContent(), 'HTTP Request');
  await page.reload();
  await page.waitForFunction(() => window.nodeNamesFixture);
  assert.equal(await canvas('httpRequest').textContent(), 'HTTP Request');
  await setLanguage('zh-TW');
  await open('if');
  await page.locator('#workflow-node-label').fill('新節點');
  await close();
  assert.equal(await canvas('if').textContent(), '條件判斷', 'the existing default-name rule is preserved');
  await open('if');
  assert.equal(await page.locator('#workflow-node-label').inputValue(), '新節點', 'legacy label is not rewritten');
  await close();
  await page.reload();
  await page.waitForFunction(() => window.nodeNamesFixture);
  assert.equal(await canvas('if').textContent(), '條件判斷');
  await open('if');
  assert.equal(await page.locator('#workflow-node-label').inputValue(), '新節點');
  await close();
  assert.deepEqual(errors, []);
  console.log('PASS: 12 actual canvas nodes and placeholders in both languages, custom names, switch, clearing and reload');
} finally { await browser?.close(); await server.close(); }
