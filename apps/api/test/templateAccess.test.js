import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { paidTemplates, markTemplateGraph, templateMutationIssue } from '../../../packages/shared/src/templateAccess.js';
import { createOrder, createPayment } from '../src/payments/orders.js';
import { PaymentMemoryStore } from './helpers/paymentMemoryStore.js';
import { BoardPersistenceService, boardModuleRegistry } from '../src/boardModules/index.js';
import { MysqlPaymentStore } from '../src/payments/store.js';
import http from 'node:http';
import { createPaymentHandler } from '../src/payments/routes.js';

const empty = { nodes: [], edges: [], groups: [] };
const note = (id, kind = 'mind-map') => ({ id, type: 'stickyNote', position: { x: 0, y: 0 },
  data: { label: '舊內容', templateLayout: { id: 'layout', kind } } });
const graph = (...nodes) => ({ ...empty, nodes });
const config = { environment: 'stage', merchantId: '3002607', hashKey: 'test-key', hashIv: 'test-iv',
  returnUrl: 'https://callback.example.com/api/payments/ecpay/notify', appOrigin: 'http://127.0.0.1:5173' };

test('三種商品後端各計價 500；待付款與其他帳號／環境不開通，已買不可重買', async () => {
  const store = new PaymentMemoryStore();
  for (const product of paidTemplates) {
    const order = await createOrder(store, config, 'buyer', { productId: product.productId, quantity: 1 }, randomUUID());
    assert.equal(order.totalAmount, 500);
    assert.ok(!(await store.unlockedTemplates('buyer', 'stage')).includes(product.id));
    const stored = await store.orderById(order.id);
    stored.status = 'paid'; await store.saveOrder(stored);
    assert.ok((await store.unlockedTemplates('buyer', 'stage')).includes(product.id));
    await assert.rejects(createOrder(store, config, 'buyer', { productId: product.productId, quantity: 1 }, randomUUID()), error => error.status === 409);
    await assert.rejects(createPayment(store, config, 'buyer', order.id), error => error.status === 409);
  }
  assert.deepEqual(await store.unlockedTemplates('other', 'stage'), []);
  assert.deepEqual(await store.unlockedTemplates('buyer', 'production'), []);
});

test('同一請求編號不能改買另一商品，且前端金額不能覆寫後端', async () => {
  const store = new PaymentMemoryStore(), key = randomUUID();
  await createOrder(store, config, 'buyer', { productId: paidTemplates[0].productId, quantity: 1 }, key);
  await assert.rejects(createOrder(store, config, 'buyer', { productId: paidTemplates[1].productId, quantity: 1 }, key), error => error.status === 409);
  await assert.rejects(createOrder(store, config, 'buyer', { productId: paidTemplates[0].productId, quantity: 1, totalAmount: 1 }, randomUUID()));
});

test('舊內容允許編輯；新增、貼上與移除 layout 後的複製都需授權', () => {
  const before = graph(note('old'));
  const edited = structuredClone(before); edited.nodes[0].data.label = '可修改';
  assert.equal(templateMutationIssue(before, edited), null);
  assert.equal(templateMutationIssue(before, graph(...edited.nodes, note('new')))?.reason, 'add');
  assert.equal(templateMutationIssue(before, graph(...edited.nodes, note('new')), ['mind-map']), null);
  const tagged = markTemplateGraph(before, 'created');
  const copy = structuredClone(tagged.nodes[0]); copy.id = 'copy'; delete copy.data.templateLayout;
  assert.equal(templateMutationIssue(tagged, graph(...tagged.nodes, copy))?.templateId, 'mind-map');
  assert.equal(templateMutationIssue(empty, graph(note('free', 'flowchart'))), null);
});

test('匯入強制標記來源；未買僅檢視，分別購買且不可透過去群組或移除來源繞過', () => {
  const imported = markTemplateGraph(graph(note('mind'), note('journey', 'journey-map')), 'imported');
  const edited = structuredClone(imported); edited.nodes[0].data.label = '編輯';
  assert.equal(templateMutationIssue(imported, edited)?.reason, 'readonly');
  assert.equal(templateMutationIssue(imported, edited, ['mind-map']), null);
  edited.nodes[1].data.label = '未解鎖';
  assert.equal(templateMutationIssue(imported, edited, ['mind-map'])?.templateId, 'journey-map');
  const stripped = structuredClone(imported); delete stripped.nodes[0].data.templateAccess;
  assert.equal(templateMutationIssue(imported, stripped, ['mind-map'])?.reason, 'provenance');
  assert.equal(templateMutationIssue(imported, empty)?.reason, 'readonly');
  const selected = structuredClone(imported); selected.nodes[0].selected = true; selected.nodes[0].measured = { width: 160, height: 100 };
  assert.equal(templateMutationIssue(imported, selected), null);
});

test('後端單模組與整圖寫入會在持久化前阻擋未解鎖新增', async () => {
  let writes = 0;
  const repository = {
    transaction: work => work({}), lockBoard: async () => ({ revision: 1 }),
    getModule: async () => null, saveModule: async () => { writes++; return 1; },
  };
  const service = new BoardPersistenceService({ repository, registry: boardModuleRegistry });
  const actor = { userId: 'buyer', authorizeBoard: async () => true };
  const boardId = 'board-2418a7db-fb5d-4b84-9b17-080bf14e4cf0';
  const canvas = { objects: graph(note('paid')).nodes, connections: [], groups: [] };
  await assert.rejects(service.saveModule(boardId, { type: 'canvas', schemaVersion: 1, data: canvas }, 0, actor), error => error.code === 'TEMPLATE_LOCKED');
  await assert.rejects(service.saveReactFlowBoardGraph(boardId, graph(note('paid')), { canvas: 0, workflow: 0 }, actor), error => error.code === 'TEMPLATE_LOCKED');
  assert.equal(writes, 0);
  service.templateEntitlements = async () => ['mind-map'];
  await service.saveModule(boardId, { type: 'canvas', schemaVersion: 1, data: canvas }, 0, actor);
  assert.equal(writes, 1);
});

test('MySQL 授權查詢限定個人、環境及已付款訂單', async () => {
  let sql, params;
  const store = new MysqlPaymentStore({ execute: async (query, values) => { sql = query; params = values;
    return [[{ product_id: 'template-mind-map' }, { product_id: 'test-product-001' }]]; } });
  assert.deepEqual(await store.unlockedTemplates('buyer', 'stage'), ['mind-map']);
  assert.match(sql, /o\.status = 'paid'/); assert.deepEqual(params, ['buyer', 'stage']);
});

test('授權 API 必須登入且只回傳本人已購買範本，目錄提供三個獨立商品', async t => {
  const store = new PaymentMemoryStore();
  const order = await createOrder(store, config, 'buyer', { productId: 'template-mind-map', quantity: 1 }, randomUUID());
  const paid = await store.orderById(order.id); paid.status = 'paid'; await store.saveOrder(paid);
  const handler = createPaymentHandler({ store, config, authenticate: async (_pool, req) =>
    req.headers['x-test-user'] ? { id: req.headers['x-test-user'] } : null });
  const server = http.createServer((req, res) => { void handler(req, res, new URL(req.url, 'http://localhost')); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/api/templates/entitlements`)).status, 401);
  const own = await fetch(`${base}/api/templates/entitlements`, { headers: { 'x-test-user': 'buyer' } });
  assert.deepEqual((await own.json()).unlocked, ['mind-map']);
  const other = await fetch(`${base}/api/templates/entitlements`, { headers: { 'x-test-user': 'other' } });
  assert.deepEqual((await other.json()).unlocked, []);
  const catalog = await fetch(`${base}/api/payments/catalog`, { headers: { 'x-test-user': 'buyer' } });
  assert.equal((await catalog.json()).templates.length, 3);
});
