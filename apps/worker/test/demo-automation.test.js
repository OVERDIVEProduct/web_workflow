import test from 'node:test';
import assert from 'node:assert/strict';
import { automationGraph, checkAutomation } from '../../../seeds/demo-automation.js';
import { demoStations } from '../../../seeds/demo-graphs.js';
import { demoBoards } from '../../../seeds/demo-workspace.js';
import { splitReactFlowBoardGraph } from '../../api/src/boardModules/reactFlowBoardGraph.js';
import { discordTemplates } from '../../../packages/shared/src/discordTemplates.js';
import { defaultDiscordConfig, validateDiscordConfig } from '../../../packages/shared/src/discordMessage.js';
import { initialYjsSnapshot } from '../../api/src/boardModules/boardPersistenceService.js';
import { exportBoardTransfer, parseBoardTransfer, remapBoardGraph } from '../../api/src/boardModules/boardTransfer.js';
import { boardModuleRegistry } from '../../api/src/boardModules/moduleRegistry.js';
import { runWorkflow } from '../src/engine.js';
import { nodeKinds } from '../src/nodes/registry.js';

const counts = {
  orders: [10], batch: [12, 88], stock: [10], sales: [10], delivery: [75, 75], signup: [180, 60],
  highOrder: [1, 1], registrationStats: [3], incident: [2], testReport: [5], expenses: [5],
};
const triggers = {
  batch: 'webhookTrigger', signup: 'webhookTrigger', highOrder: 'webhookTrigger', incident: 'webhookTrigger',
  stock: 'scheduleTrigger', registrationStats: 'scheduleTrigger', sales: 'scheduleTrigger',
};

async function execute(graph, triggerData) {
  const triggerId = graph.nodes.find(node => node.type.endsWith('Trigger')).id;
  const run = await runWorkflow({ ...graph, id: 'seed-test' }, {
    triggerId, triggerData, fetchImpl: async () => assert.fail('No outbound requests'),
  });
  assert.equal(run.status, 'success', run.error);
  return run.nodeRuns.filter(step => graph.nodes.some(n => n.type === 'output' && n.id === step.nodeId))
    .map(step => step.inputItems.map(item => item.json));
}

for (const [key, expected] of Object.entries(counts)) {
  test(`Demo ${key} runs after Yjs projection and JSON import`, async () => {
    const graph = automationGraph(key);
    assert.equal(graph.nodes[0].type, 'manualTrigger');
    assert.deepEqual(graph, automationGraph(key));
    const { projectedGraph } = initialYjsSnapshot(graph, { includeProjection: true });
    await checkAutomation(key, projectedGraph);
    const backup = exportBoardTransfer({ board: { name: key }, graph: projectedGraph });
    const restored = await parseBoardTransfer(JSON.parse(JSON.stringify(backup)), boardModuleRegistry);
    const groups = await execute(remapBoardGraph(restored.graph));
    assert.deepEqual(groups.map(items => items.length).sort((a, b) => a - b), [...expected].sort((a, b) => a - b));
    if (key === 'batch') {
      const rows = groups.flat();
      assert.equal(new Set(rows.map(row => row.orderId)).size, 100);
      assert.equal(rows.find(row => row.amount === 30000).action, '人工審核');
    }
    if (key === 'stock') assert.deepEqual(groups[0].map(row => row.stock), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    if (key === 'orders') assert.ok(groups[0].every(row => row.status === '已付款'));
    if (key === 'registrationStats') assert.deepEqual(groups[0].map(row => row.registrations), [62, 52, 48]);
    if (key === 'expenses') assert.deepEqual(groups[0].map(row => row.amount), [1230, 1190, 1150, 1110, 1070]);
    if (key === 'testReport') assert.deepEqual(groups[0].map(row => row.durationMs), [3045, 2970, 2895, 2820, 2745]);
    if (key === 'incident') assert.ok(groups[0].every(row => row.severity === 'critical'));
  });
}

test('Demo trigger availability follows the installed worker, with no activation or network settings', async () => {
  for (const [key, kind] of Object.entries(triggers)) {
    const graph = automationGraph(key, true);
    if (!nodeKinds.includes(kind)) {
      assert.deepEqual(graph, automationGraph(key));
      continue;
    }
    assert.equal(graph.nodes[0].type, kind);
    const { projectedGraph } = initialYjsSnapshot(graph, { includeProjection: true });
    await checkAutomation(key, projectedGraph);
    const backup = exportBoardTransfer({ board: { name: key }, graph: projectedGraph });
    const restored = await parseBoardTransfer(JSON.parse(JSON.stringify(backup)), boardModuleRegistry);
    const imported = remapBoardGraph(restored.graph);
    assert.deepEqual(imported.nodes.find(n => n.type === kind).data.config, graph.nodes[0].data.config);
    if (kind === 'scheduleTrigger') {
      const timing = key === 'stock' ? { frequency: 'minutes', interval: 1 }
        : { frequency: 'daily', time: key === 'sales' ? '18:00' : '09:00' };
      assert.deepEqual(graph.nodes[0].data.config, { ...timing, timeZone: 'Asia/Taipei' });
      const [result] = await execute(imported, { scheduledAt: '2026-01-01T00:00:00Z', timeZone: 'Asia/Taipei' });
      assert.equal(result.length, counts[key][0]);
      continue;
    }
    const post = body => execute(imported, { method: 'POST', body, headers: { 'content-type': 'application/json' } });
    const order = { orderId: 'NEW', amount: 30000, product: '筆記型電腦', quantity: 1 };
    const signup = { registrationId: 'AGE-18', confirmed: true, age: 18 };
    const incident = { service: 'Demo API', severity: 'critical', message: '測試事件' };
    if (key === 'signup') assert.deepEqual((await post({ registrations: [signup] })).flat(), [signup]);
    else if (key === 'incident') assert.deepEqual((await post({ incidents: [incident] })).flat(), [incident]);
    else assert.deepEqual((await post({ orders: [order] })).flat(), [{ ...order, action: '人工審核' }]);
    // A malformed real delivery must never process the preview's synthetic batch.
    await assert.rejects(post({}), /Split Out/);
  }
});

async function notify(key, source, sourceHandle = 'main', body) {
  const bike = key === 'live' || key === 'commute';
  const board = demoBoards.find(board => board.key === key);
  const { projectedGraph } = initialYjsSnapshot(board.graph(), { includeProjection: true });
  const { workflow: graph } = splitReactFlowBoardGraph(projectedGraph);
  const hint = projectedGraph.nodes.find(node => node.id === 'discord-hint');
  const upstream = graph.nodes.find(node => node.id === source);
  assert.ok(hint.data.label.includes(upstream.data.label));
  assert.ok(hint.data.label.includes(discordTemplates[key].title));
  assert.ok(graph.edges.some(edge => edge.source === source && edge.sourceHandle === sourceHandle &&
    graph.nodes.some(node => node.id === edge.target && node.type === 'output')));
  assert.ok(graph.nodes.every(node => node.type !== 'discord'));
  const config = { ...defaultDiscordConfig, connectionId: crypto.randomUUID(), ...discordTemplates[key] };
  assert.equal(validateDiscordConfig(config), null);
  assert.equal(config.mentionMode, 'none');
  graph.nodes.push({ id: 'notify', type: 'discord', data: { config } });
  graph.edges.push({ id: 'notice', source, sourceHandle, target: 'notify' });
  const messages = [];
  const scheduled = graph.nodes.some(node => node.type === 'scheduleTrigger');
  const result = await runWorkflow({ ...graph, id: 'demo-' + key }, {
    triggerId: 'trigger',
    triggerData: body ? { method: 'POST', body, headers: { 'content-type': 'application/json' } }
      : scheduled ? { scheduledAt: '2026-01-01T00:00:00Z', timeZone: 'Asia/Taipei' } : undefined,
    fetchImpl: async () => { assert.ok(bike); return Response.json(demoStations); },
    sendDiscord: async (id, payload) => {
      assert.equal(id, config.connectionId);
      assert.deepEqual(payload.allowed_mentions.parse, []);
      messages.push(payload.embeds[0]);
    },
  });
  return { messages, result };
}

test('six opt-in Discord cards render real upstream items with the original Output still connected', async () => {
  const routes = {
    live: ['set', 'main', /可借 24 輛/, 5],
    commute: ['set', 'main', /可還 6 輛/, 5],
    highOrder: ['mark-true', 'main', /SHOP-002.*89800/, 1],
    stock: ['sort', 'main', /SKU-001.*剩餘 0 件/, 10],
    signup: ['decision', 'true', /REG-061.*已通過/, 180],
    incident: ['filter', 'main', /白板同步/, 2],
  };
  assert.deepEqual(Object.keys(discordTemplates).sort(), Object.keys(routes).sort());
  for (const [key, [source, handle, pattern, count]] of Object.entries(routes)) {
    const { messages, result } = await notify(key, source, handle);
    assert.equal(result.status, 'success', key + ' ' + result.error);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].title, discordTemplates[key].title);
    assert.match(messages[0].description, pattern);
    assert.equal(messages[0].description.split('\n').length, count);
    assert.ok(messages[0].description.length <= 4096);
    assert.ok(result.nodeRuns.some(step => ['true', 'output'].includes(step.nodeId) && step.inputItems.length === count));
  }
});

test('a real order below the threshold stays silent and a missing Discord field fails before delivery', async () => {
  const order = { orderId: 'SHOP-LIVE', amount: 1290, quantity: 1, product: '滑鼠' };
  const low = await notify('highOrder', 'mark-true', 'main', { orders: [order] });
  assert.equal(low.result.status, 'success');
  assert.deepEqual(low.messages, []);
  assert.equal(low.result.nodeRuns.find(step => step.nodeId === 'false').inputItems[0].json.action, '一般處理');
  const high = await notify('highOrder', 'mark-true', 'main', { orders: [{ ...order, amount: 30000 }] });
  assert.equal(high.result.status, 'success');
  assert.match(high.messages[0].description, /SHOP-LIVE.*30000/);
  const invalid = await notify('highOrder', 'mark-true', 'main', { orders: [{ orderId: 'NO-SKU', amount: 45000 }] });
  assert.equal(invalid.result.status, 'failed');
  assert.match(invalid.result.error, /DISCORD_MISSING_FIELD/);
  assert.deepEqual(invalid.messages, []);
});

test('Demo verification rejects edited HTTP nodes and incorrect branch results', async () => {
  const graph = automationGraph('batch');
  graph.nodes.find(n => n.id === 'decision').data.config.conditions[0].right.value = 31000;
  await assert.rejects(checkAutomation('batch', graph), /Unexpected output/);
  graph.nodes[0].type = 'httpRequest';
  await assert.rejects(checkAutomation('batch', graph), /External requests disabled/);
});
