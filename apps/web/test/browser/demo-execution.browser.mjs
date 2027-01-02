import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { executeDemo, testDemoDiscord } from '../../../api/src/demoExecution.js';

// Exercise the real UI, request contract and isolated demo engine. No database,
// configured proxy, external request, saved credential or real delivery.
const web = await createServer({
  root: fileURLToPath(new URL('../../', import.meta.url)), envDir: false,
  cacheDir: 'node_modules/.vite-demo-execution',
  server: { host: '127.0.0.1', port: 0, hmr: false },
  plugins: [{ name: 'isolated-demo-execution', configResolved(config) { config.server.proxy = undefined; } }],
});
const stationsUrl = 'https://tcgbusfs.blob.core.windows.net/dotapp/youbike/v2/youbike_immediate.json';
const publicApi = 'https://public.example/station';
const fakeKey = 'Bearer demo-browser-only';
const hookId = '1'.repeat(18);
const fakeHook = 'https://discord.com/api/webhooks/' + hookId + '/' + 'fake'.repeat(12);
const errors = [], calls = [], runs = [];
let browser, offline = false;

async function mockRequest(target, init) {
  calls.push({ target: target.href, method: init.method, auth: init.headers.Authorization, body: init.body });
  if (target.href === stationsUrl && init.method === 'GET') {
    if (offline) throw Error('Offline fixture');
    return Response.json(Array.from({ length: 15 }, (_, index) => ({
      sno: String(index), sna: 'YouBike2.0_測試站 ' + index, sarea: '大安區', act: '1',
      available_rent_bikes: index + 2, available_return_bikes: 28 - index, capacity: 30,
    })));
  }
  if (target.href === publicApi && init.method === 'GET') return Response.json({ station: 'DemoPark' });
  if (target.href === fakeHook && init.method === 'GET') return Response.json({ type: 1, id: hookId, channel_id: '1' });
  if (target.href === fakeHook + '?wait=true' && init.method === 'POST') return Response.json({ id: 'sent' });
  errors.push('Unexpected external request');
  throw Error('Unsupported test URL');
}
const secretFree = value => {
  const encoded = JSON.stringify(value);
  return !encoded.includes(fakeKey) && !encoded.includes(fakeHook);
};
const node = (id, type, config = {}) => ({ id, type, data: { label: id, config } });

try {
  await web.listen();
  const base = web.resolvedUrls.local[0];
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH ||
    (!existsSync(chromium.executablePath()) && existsSync(chrome) ? chrome : undefined) });
  const page = await browser.newPage({ viewport: { width: 1520, height: 940 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(10_000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(base)) return route.abort();
    const path = new URL(req.url()).pathname;
    if (/^\/(?:backend\/)?api\/demo\/(runs|steps|discord\/test)$/.test(path)) {
      const body = req.postDataJSON();
      const test = path.endsWith('/discord/test');
      if (!test && !secretFree(body.graph ?? body.node)) errors.push('Private input in request graph');
      const options = { step: path.endsWith('/steps'), request: mockRequest };
      try {
        const result = test ? await testDemoDiscord(body.url, options) : await executeDemo(body, options);
        if (!secretFree(result)) errors.push('Private input in result');
        if (!test) runs.push({ result, confirmed: body.confirmWrites, privateNodes: Object.keys(body.privateInputs ?? {}) });
        return route.fulfill({ json: result });
      } catch (error) {
        errors.push(error.code ?? 'Unexpected execution error');
        return route.fulfill({ status: error.status ?? 400, json: { code: error.code } });
      }
    }
    if (path.startsWith('/backend/') || path.startsWith('/api/'))
      return route.fulfill({ status: path.endsWith('/account/session') ? 401 : 404, json: {} });
    return route.continue();
  });
  const runButton = page.locator('.demo-board-navigation').getByRole('button', { name: '執行工作流程' });
  const panel = page.locator('.execution-panel');
  const open = id => page.locator('.react-flow__node[data-id="' + id + '"]').dblclick();
  const closeEditor = () => page.locator('.nce-back').click();
  const status = value => panel.locator('.execution-run-status[data-status="' + value + '"]').waitFor();
  async function testNode(endpoint) {
    const response = page.waitForResponse(res => res.url().endsWith('/api/demo/' + endpoint));
    await page.locator('.nce-execute').click();
    assert.equal((await response).status(), 200);
    assert.equal(runs.at(-1).result.status, 'success');
    return runs.at(-1);
  }
  async function execute(button = runButton, state = 'success') {
    const response = page.waitForResponse(res => res.url().endsWith('/api/demo/runs'));
    await button.click();
    assert.equal((await response).status(), 200);
    await status(state);
    return runs.at(-1);
  }
  async function draft(...nodes) {
    const id = 'demo-draft-' + randomUUID();
    const edges = nodes.slice(1).map((n, i) => ({ id: 'e' + i, source: nodes[i].id, target: n.id,
      sourceHandle: 'main', targetHandle: null }));
    nodes.forEach((n, i) => { n.position = { x: 80 + 210 * i, y: 160 }; });
    await page.evaluate(async doc => {
      const { addLocalDocument } = await import('/src/features/workflow/localBoardStore.ts');
      await addLocalDocument(doc);
    }, { id, nodes, edges, groups: [] });
    await page.goto(base + 'demo/drafts/' + id);
    await runButton.waitFor();
    return id;
  }
  async function verifyStorage(id) {
    const snapshot = await page.evaluate(async id => {
      const { readLocalDocument } = await import('/src/features/workflow/localBoardStore.ts');
      return [await readLocalDocument(id), { ...localStorage }, { ...sessionStorage }];
    }, id);
    assert.ok(snapshot[0] && secretFree(snapshot), 'A temporary key or webhook was saved');
  }

  await page.goto(base);
  await page.locator('.public-hero').getByRole('link', { name: '立即體驗白板' }).click();
  await page.locator('.react-flow__node[data-id="http-1"]').waitFor();
  const first = await execute();
  assert.equal(first.result.nodeRuns.at(-1).inputItems.length, 10);
  await panel.locator('.execution-data').getByText(/測試站/).first().waitFor();
  assert.equal(await page.locator('.react-flow__edge').count(), 5, 'Starter edges should all be visible');
  await panel.getByRole('button', { name: '關閉', exact: true }).click();
  offline = true;
  await execute(runButton, 'failed');
  const fallback = await execute(panel.getByRole('button', { name: '用範例資料重試' }));
  assert.equal(fallback.result.sample, true);
  assert.equal(calls.length, 2, 'Retry must not issue a network request');
  await panel.getByText(/本次使用範例資料/).waitFor();
  await panel.locator('.execution-data').getByText(/示範站/).first().waitFor();

  const copiedDraft = await page.evaluate(async graph => {
    const { newDraft } = await import('/src/features/workflow/demo/demoLibrary.ts');
    return newDraft('Copied demo', graph);
  }, first.result.snapshot);
  await page.goto(base + 'demo/drafts/' + copiedDraft);
  const copiedFailure = await execute(runButton, 'failed');
  assert.ok(!copiedFailure.result.snapshot.nodes.some(item => item.id === 'http-1'));
  const copiedRetry = await execute(panel.getByRole('button', { name: '用範例資料重試' }));
  assert.equal(copiedRetry.result.nodeRuns.at(-1).inputItems.length, 10);
  assert.equal(calls.length, 3);

  const start = node('start', 'manualTrigger');
  const apiDraft = await draft(start, node('public', 'httpRequest', { method: 'GET', url: stationsUrl, urlMode: 'fixed' }));
  await open('public');
  await page.locator('.field-with-icon input').first().fill(publicApi);
  await page.locator('.demo-private-field input[type=password]').fill(fakeKey);
  await closeEditor();
  const api = await execute();
  assert.equal(calls.at(-1).target, publicApi);
  assert.equal(calls.at(-1).auth, fakeKey);
  assert.equal(api.result.nodeRuns.at(-1).outputItemsByPort.main[0].json.station, 'DemoPark');
  assert.equal(await panel.getByRole('button', { name: '用範例資料重試' }).count(), 0);
  await verifyStorage(apiDraft);

  const discordDraft = await draft(start, node('send', 'discord', { content: 'Browser test', title: '', format: 'text', combine: true }));
  await open('send');
  await page.locator('.demo-private-field input[type=password]').fill(fakeHook);
  await page.getByRole('button', { name: /測試連線/ }).click();
  await page.getByText(/已確認連線/).waitFor();
  assert.equal(calls.at(-1).method, 'GET');
  await closeEditor();
  const before = runs.length;
  page.once('dialog', dialog => dialog.dismiss());
  await runButton.click();
  assert.equal(runs.length, before);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
  page.once('dialog', dialog => dialog.accept());
  const discord = await execute();
  assert.equal(discord.confirmed, true);
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  assert.deepEqual(JSON.parse(calls.at(-1).body).allowed_mentions, { parse: [] });
  await verifyStorage(discordDraft);

  // Preparing a downstream delivery must not attach the private URL or any
  // write permission to a single trigger step or a run to an upstream node.
  const scopeDraft = await draft(start, node('public', 'httpRequest', { method: 'GET', url: publicApi, urlMode: 'fixed' }),
    node('send', 'discord', { content: 'Browser test', title: '', format: 'text', combine: true }));
  await open('send');
  await page.locator('.demo-private-field input[type=password]').fill(fakeHook);
  await closeEditor();
  await open('public');
  await page.locator('.demo-private-field input[type=password]').fill(fakeKey);
  const partial = await testNode('runs');
  assert.equal(partial.result.targetNodeId, 'public');
  assert.deepEqual(partial.privateNodes, ['public']);
  assert.equal(partial.confirmed, false);
  assert.equal(calls.at(-1).auth, fakeKey);
  await closeEditor();
  await open('start');
  const single = await testNode('steps');
  assert.deepEqual(single.privateNodes, []);
  assert.equal(single.confirmed, false);
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  await closeEditor();
  await verifyStorage(scopeDraft);

  const batchDraft = await draft(start, node('send', 'discord', { format: 'embed', combine: true }));
  await open('send');
  await page.locator('.demo-private-field input[type=password]').fill(fakeHook);
  const combine = page.getByRole('checkbox', { name: '合併訊息，超長時自動分批', exact: true });
  assert.ok(await combine.isChecked() && await combine.isDisabled());
  const names = Array.from({ length: 107 }, (_, i) => 'YouBike2.0_測試公園自行車站' + String(i + 1).padStart(3, '0'));
  const rows = names.map(站點 => ({ json: { 站點, 可借車輛: 10, 可還車位: 15 } }));
  await page.getByRole('checkbox', { name: /使用測試輸入/ }).check();
  await page.getByLabel('測試輸入 JSON').fill(JSON.stringify(rows));
  const notifications = page.locator('.discord-preview');
  const stationNames = texts => texts.flatMap(text => text.match(/YouBike2\.0_測試公園自行車站\d{3}/g) ?? []);
  for (const count of [2, 3]) {
    if (count === 3) await page.getByRole('button', { name: '純文字', exact: true }).click();
    await notifications.getByText('107 筆資料 · ' + count + ' 則訊息').waitFor();
    const articles = notifications.locator('article');
    assert.equal(await articles.count(), count);
    assert.deepEqual(stationNames(await articles.allTextContents()), names);
  }
  const posts = () => calls.filter(call => call.method === 'POST');
  assert.equal(posts().length, 1, 'Preview must not send');
  let confirmation;
  page.once('dialog', dialog => { confirmation = dialog.message(); return dialog.accept(); });
  const batch = await testNode('steps');
  assert.match(confirmation, /自動分批.*5 則/);
  assert.equal(batch.confirmed, true);
  assert.deepEqual(batch.result.outputItemsByPort.main[0].json, { sent: 3, items: 107 });
  assert.equal(posts().length, 4);
  assert.deepEqual(stationNames(posts().slice(1).map(call => JSON.parse(call.body).content)), names);
  await closeEditor();
  await verifyStorage(batchDraft);

  await draft(node('hook', 'webhookTrigger', { method: 'POST' }));
  await open('hook');
  await page.locator('.demo-private-field textarea').fill('{"example":42}');
  const preview = await testNode('steps');
  assert.deepEqual(preview.result.outputItemsByPort.main[0].json.body, { example: 42 });
  await closeEditor();
  const webhook = await execute();
  assert.deepEqual(webhook.result.nodeRuns[0].outputItemsByPort.main[0].json.body, { example: 42 });
  assert.deepEqual(errors, []);
  console.log('Demo execution passed with isolated HTTP, offline fallback, temporary credentials, Discord and Webhook previews.');
} finally {
  await browser?.close();
  await web.close();
}
