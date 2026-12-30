import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const server = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), server: { host: '127.0.0.1', port: 0, hmr: false } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0] + 'test/browser/condition-mapping.html');
  const result = await page.evaluate(async () => {
    const preferences = await import('/src/features/preferences/preferences.ts');
    const registry = await import('/src/features/workflow/nodes/registry.ts');
    const factory = await import('/src/features/workflow/nodes/workflowNodeFactory.ts');
    const translation = await import('/src/features/preferences/translations.ts');
    const kinds = registry.executableNodeKinds;
    const labels = Object.fromEntries(['zh-TW', 'en'].map(language => [language,
      Object.fromEntries(kinds.map(kind => [kind, registry.getNodeTypeLabel(kind, language)]))]));
    preferences.updatePreferences({ language: 'en' });
    const nodes = kinds.map(kind => factory.createWorkflowNode(kind, `${kind}-id`, { x: 0, y: 0 }));
    nodes[0].data.label = '使用者自訂 User';
    const before = JSON.stringify(nodes);
    preferences.updatePreferences({ language: 'zh-TW' });
    const after = JSON.stringify(nodes);
    const httpZh = factory.createWorkflowNode('httpRequest', 'http-zh', { x: 0, y: 0 });
    return { defaultLanguage: preferences.defaultPreferences.language, kinds, labels, nodes, before, after, httpZh,
      statuses: ['queued', 'running', 'success', 'failed', 'cancelled'].map(s => [s, translation.workflowStatus('zh-TW', s), translation.workflowStatus('en', s)]) };
  });
  assert.equal(result.defaultLanguage, 'zh-TW');
  assert.equal(result.kinds.length, 12);
  assert.deepEqual(result.labels['zh-TW'], { manualTrigger:'手動觸發', webhookTrigger:'Webhook', scheduleTrigger:'排程觸發', httpRequest:'HTTP 請求', discord:'Discord', filter:'篩選', if:'條件判斷', set:'設定資料', sort:'排序', limit:'限制', splitOut:'拆分陣列', output:'輸出' });
  assert.deepEqual(result.labels.en, { manualTrigger:'Manual Trigger', webhookTrigger:'Webhook', scheduleTrigger:'Schedule Trigger', httpRequest:'HTTP Request', discord:'Discord', filter:'Filter', if:'If', set:'Set Data', sort:'Sort', limit:'Limit', splitOut:'Split Out', output:'Output' });
  assert.ok(result.nodes.slice(1).every(node => node.data.label === ''));
  assert.equal(result.httpZh.data.label, '');
  assert.equal(result.before, result.after, 'language changes do not mutate workflow data');
  assert.equal(result.nodes[0].data.label, '使用者自訂 User');
  assert.deepEqual(result.statuses.map(row => row[1]), ['等待中', '執行中', '執行成功', '執行失敗', '已取消']);
  assert.deepEqual(result.statuses.map(row => row[2]), ['Waiting', 'Running', 'Succeeded', 'Failed', 'Cancelled']);
  for (const language of ['zh-TW', 'en']) {
    await page.evaluate(async language => (await import('/src/features/preferences/preferences.ts')).updatePreferences({ language }), language);
    for (const width of [390, 740, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const tabs = page.locator('.dv-viewer .ns-viewtabs').first();
      await tabs.getByRole('button', { name: language === 'zh-TW' ? '結構' : 'Schema', exact: true }).waitFor();
      await tabs.getByRole('button', { name: language === 'zh-TW' ? '表格' : 'Table', exact: true }).waitFor();
      await tabs.getByRole('button', { name: 'JSON', exact: true }).waitFor();
    }
  }
  await page.goto(server.resolvedUrls.local[0] + 'test/browser/condition-mapping.html?scenario=condition-error');
  await page.evaluate(async () => (await import('/src/features/preferences/preferences.ts')).updatePreferences({ language: 'zh-TW' }));
  await page.getByRole('alert').filter({ hasText: '條件 1：左運算元無效' }).waitFor();
  await page.evaluate(async () => (await import('/src/features/preferences/preferences.ts')).updatePreferences({ language: 'en' }));
  await page.getByRole('alert').filter({ hasText: 'Condition 1: invalid left operand' }).waitFor();
  await page.goto(server.resolvedUrls.local[0] + 'test/browser/editor-i18n.html');
  await page.waitForFunction(() => typeof window.updatePreferences === 'function');
  await page.evaluate(() => window.updatePreferences({ language: 'zh-TW' }));
  const search = page.locator('.editor-tool-search input');
  if (!await search.isVisible()) await page.getByRole('button', { name: '節點工具', exact: true }).click();
  await search.fill('Filter');
  await page.locator('.editor-tool-card').getByText('篩選', { exact: true }).waitFor();
  await page.evaluate(() => window.updatePreferences({ language: 'en' }));
  await search.fill('篩選');
  await page.locator('.editor-tool-card').getByText('Filter', { exact: true }).waitFor();
  console.log('PASS: bilingual tool search, 12 node types, empty new names, language switch data preservation, and five status translations');
} finally {
  await browser?.close();
  await server.close();
}
