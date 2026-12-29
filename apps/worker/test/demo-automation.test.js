import test from 'node:test';
import assert from 'node:assert/strict';
import { automationGraph, checkAutomation, sampleData } from '../../../seeds/demo-automation.js';
import { demoFlow, demoStations } from '../../../seeds/demo-graphs.js';
import { discordHint } from '../../../seeds/demo-discord.js';
import { demoBoards } from '../../../seeds/demo-workspace.js';
import { splitReactFlowBoardGraph } from '../../api/src/boardModules/reactFlowBoardGraph.js';
import { discordTemplates } from '../../../packages/shared/src/discordTemplates.js';
import { defaultDiscordConfig, validateDiscordConfig } from '../../../packages/shared/src/discordMessage.js';
import { initialYjsSnapshot } from '../../api/src/boardModules/boardPersistenceService.js';
import { exportBoardTransfer, parseBoardTransfer, remapBoardGraph } from '../../api/src/boardModules/boardTransfer.js';
import { boardModuleRegistry } from '../../api/src/boardModules/moduleRegistry.js';
import { runWorkflow } from '../src/engine.js';
import { nodeKinds } from '../src/nodes/registry.js';

const previous = { legacy: true };
const counts = {
  orders: [10], batch: [12, 88], stock: [10], sales: [10], delivery: [75, 75], signup: [180, 60],
  highOrder: [1, 1], registrationStats: [3], incident: [2], testReport: [5], expenses: [5],
};
const triggers = {
  batch: 'webhookTrigger', signup: 'webhookTrigger', highOrder: 'webhookTrigger', incident: 'webhookTrigger',
  stock: 'scheduleTrigger', registrationStats: 'scheduleTrigger', sales: 'scheduleTrigger',
};

async function runDemo(graph, triggerData) {
  const triggerId = graph.nodes.find(node => node.type.endsWith('Trigger')).id;
  const run = await runWorkflow({ ...graph, id: 'seed-test' }, {
    triggerId, triggerData, fetchImpl: async () => assert.fail('No outbound requests'),
  });
  assert.equal(run.status, 'success', run.error);
  return run.nodeRuns;
}

async function execute(graph, triggerData) {
  const nodeRuns = await runDemo(graph, triggerData);
  return nodeRuns.filter(step => graph.nodes.some(n => n.type === 'output' && n.id === step.nodeId))
    .map(step => step.inputItems.map(item => item.json));
}

for (const [key, expected] of Object.entries(counts)) {
  test(`Previous Demo ${key} runs after Yjs projection and JSON import`, async () => {
    const graph = automationGraph(key, false, previous);
    assert.equal(graph.nodes[0].type, 'manualTrigger');
    assert.deepEqual(graph, automationGraph(key, false, previous));
    const { projectedGraph } = initialYjsSnapshot(graph, { includeProjection: true });
    await checkAutomation(key, projectedGraph, previous);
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

test('Previous Demo trigger availability follows the installed worker, with no activation or network settings', async () => {
  for (const [key, kind] of Object.entries(triggers)) {
    const graph = automationGraph(key, true, previous);
    if (!nodeKinds.includes(kind)) {
      assert.deepEqual(graph, automationGraph(key, false, previous));
      continue;
    }
    assert.equal(graph.nodes[0].type, kind);
    const { projectedGraph } = initialYjsSnapshot(graph, { includeProjection: true });
    await checkAutomation(key, projectedGraph, previous);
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
  const original = bike ? demoFlow(false, key === 'commute') : automationGraph(key, true, previous);
  if (!bike) original.nodes.push(discordHint(key, 72, 720, 1332));
  const { projectedGraph } = initialYjsSnapshot(original, { includeProjection: true });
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

test('six legacy Discord cards render real upstream items with the original Output still connected', async () => {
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

const post = body => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body });
const results = nodeRuns => Object.fromEntries(nodeRuns
  .filter(step => ['true', 'false', 'output'].includes(step.nodeId))
  .map(step => [step.nodeId, step.inputItems.map(item => item.json)]));

test('five-person boards contain no legacy notification templates or outbound Discord nodes', () => {
  for (const board of demoBoards) {
    const graph = board.graph();
    assert.ok(!graph.nodes.some(n => n.type === 'discord' || n.id === 'discord-hint'), board.key);
  }
});

test('travel preview splits 30 distinct YL-0515 travelers by boolean payment without changing the supplied fields', async () => {
  const { registrations } = sampleData('signup');
  assert.equal(registrations.length, 30);
  for (const [i, row] of registrations.entries()) {
    const n = i + 1;
    assert.deepEqual(row, {
      tripId: 'YL-0515', registrationId: 'YL-' + String(n).padStart(3, '0'),
      traveler: '旅客' + String(n).padStart(2, '0'), paid: n % 4 !== 0,
    });
  }
  const graph = automationGraph('signup', true);
  const preview = await runDemo(graph);
  const split = preview.find(step => step.nodeId === 'split');
  assert.deepEqual(split.outputItemsByPort.main.map(item => item.json), registrations);
  const groups = results(preview);
  assert.equal(groups.true.length, 23);
  assert.equal(groups.false.length, 7);
  assert.deepEqual(groups.true, registrations.filter(row => row.paid));
  assert.deepEqual(groups.false, registrations.filter(row => !row.paid));
  assert.equal(graph.nodes.find(n => n.id === 'true').data.label, '已付款');
  assert.equal(graph.nodes.find(n => n.id === 'false').data.label, '待付款');

  const send = items => runDemo(graph, post({ registrations: items }));
  // Show counts on either side of the manual trip decision without booking anything.
  for (const count of [19, 20]) {
    const roster = registrations.map((row, i) => ({ ...row, paid: i < count }));
    const outputs = results(await send(roster));
    assert.deepEqual(outputs.true, roster.slice(0, count));
    assert.deepEqual(outputs.false, roster.slice(count));
  }
  const paid = { tripId: 'YL-0515', registrationId: 'YL-031', traveler: '旅客31', paid: true };
  const single = await send([paid]);
  assert.deepEqual(results(single), { true: [paid] });
  assert.ok(!single.some(step => ['sample', 'false'].includes(step.nodeId)));
  const [first, , , fourth] = registrations;
  assert.deepEqual(results(await send([first, fourth])), { true: [first], false: [fourth] });
  assert.deepEqual(results(await send([fourth])), { false: [fourth] });
  // Invalid or incomplete rows must not strand a traveler in the unpaid group.
  for (const missing of Object.keys(paid)) {
    const row = { ...paid };
    delete row[missing];
    assert.deepEqual(results(await send([row])), {});
  }
  assert.deepEqual(results(await send([{ ...paid, tripId: 'YL-0601' }, { ...paid, paid: null }])), {});
  for (const invalid of ['true', 'false', 1, 0]) {
    await assert.rejects(send([{ ...paid, paid: invalid }]), /expected boolean/);
  }
});

test('all four Webhooks distinguish manual preview from empty or malformed POST data', async () => {
  for (const [key, field] of Object.entries({ signup: 'registrations', incident: 'incidents', highOrder: 'orders', batch: 'orders' })) {
    const graph = automationGraph(key, true);
    assert.equal(graph.nodes[0].type, 'webhookTrigger');
    assert.equal(graph.nodes[0].data.config.method, 'POST');
    assert.equal(graph.nodes.find(n => n.type === 'splitOut').data.config.fieldPath, 'body.' + field);
    const preview = await runDemo(graph);
    assert.ok(preview.some(step => step.nodeId === 'sample'));
    const real = await runDemo(graph, post(sampleData(key)));
    assert.ok(!real.some(step => step.nodeId === 'sample'));
    assert.deepEqual(results(real), results(preview));
    const empty = await runDemo(graph, post({ [field]: [] }));
    assert.deepEqual(results(empty), {});
    assert.ok(!empty.some(step => step.nodeId === 'sample'));
    for (const body of [{}, { [field]: {} }, { [field]: '[]' }, { body: sampleData(key) }]) {
      await assert.rejects(runDemo(graph, post(body)), /Split Out/);
    }
    await assert.rejects(runDemo(graph, { method: 'POST', body: {} }), /Split Out/);
    await assert.rejects(runDemo(graph, { method: 'POST', headers: {}, body: null }), /Split Out/);
  }
});

test('08:00 Taipei weather preview selects only the rainy afternoon and respects numeric boundaries', async () => {
  const graph = automationGraph('registrationStats', true);
  assert.deepEqual(graph.nodes.map(node => node.type), ['scheduleTrigger', 'set', 'splitOut', 'filter', 'output']);
  assert.deepEqual(graph.nodes[0].data.config, { frequency: 'daily', time: '08:00', timeZone: 'Asia/Taipei' });
  const { periods } = sampleData('registrationStats');
  assert.deepEqual(periods.map(row => row.pop), [20, 40, 60, 80]);
  assert.ok(periods.every(p => p.tripId === 'YL-0515' && p.source === '模擬預報' &&
    p.startTime.endsWith('+08:00') && Date.parse(p.endTime) - Date.parse(p.startTime) === 3 * 3600_000));
  const preview = await runDemo(graph);
  assert.deepEqual(preview.find(step => step.nodeId === 'filter').inputItems.map(item => item.json), periods);
  assert.deepEqual(results(preview).output, [{
    tripId: 'YL-0515', day: 2, town: '冬山鄉', activity: '梅花湖散步', source: '模擬預報',
    startTime: '2027-05-16T12:00:00+08:00', endTime: '2027-05-16T15:00:00+08:00', pop: 80,
  }]);
  const timed = { scheduledAt: '2027-05-15T00:00:00Z', timeZone: 'Asia/Taipei' };
  const sample = graph.nodes.find(node => node.type === 'set').data.config.fields[0];
  assert.equal(sample.name, 'periods');
  sample.value = [-1, 0, 60, 61, 100, 101, null].map(pop => ({ pop }));
  sample.value.push({});
  assert.deepEqual(results(await runDemo(graph, timed)).output, [{ pop: 61 }, { pop: 100 }]);
  sample.value = [{ pop: 60 }];
  assert.deepEqual(results(await runDemo(graph, timed)), {});
  sample.value = [{ pop: '80' }];
  await assert.rejects(runDemo(graph, timed), /expected number/);
});

test('shop decisions use order totals, inclusive review boundary and SKU rather than product name', async () => {
  const high = automationGraph('highOrder', true);
  const { true: review, false: ordinary } = results(await runDemo(high));
  assert.deepEqual(ordinary, [{ orderId: 'SHOP-001', product: '無線滑鼠', quantity: 1, amount: 1290, sku: 'SKU-066', action: '一般處理' }]);
  assert.deepEqual(review, [{ orderId: 'SHOP-002', product: '電競筆記型電腦', quantity: 2, amount: 89800, action: '人工審核' }]);
  const batch = automationGraph('batch', true);
  const groups = results(await runDemo(batch));
  assert.equal(groups.false.length, 88);
  assert.equal(groups.true.length, 12);
  assert.deepEqual(groups.false.at(-1), { orderId: 'ORD-088', amount: 29700, action: '一般處理' });
  assert.deepEqual(groups.true[0], { orderId: 'ORD-089', amount: 30000, action: '人工審核' });
  const order = { orderId: 'NEW', quantity: 2, amount: 29999 };
  for (const graph of [high, batch]) {
    assert.deepEqual(results(await runDemo(graph, post({ orders: [order] }))), { false: [{ ...order, action: '一般處理' }] });
  }
  const sales = results(await runDemo(automationGraph('sales', true))).output;
  assert.equal(sales.length, 10);
  assert.deepEqual(sales[4], { sku: 'SKU-066', product: '無線滑鼠', unitsSold: 690 });
  assert.deepEqual(sales[9], { sku: 'SKU-031', product: '無線滑鼠', unitsSold: 655 });
  const stock = await runDemo(automationGraph('stock', true));
  const all = stock.find(step => step.nodeId === 'filter').inputItems.map(item => item.json);
  assert.equal(all.length, 100);
  const low = results(stock).output;
  assert.deepEqual(low.map(row => row.stock), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(low[5], { sku: 'SKU-066', product: '無線滑鼠', stock: 5 });
  assert.equal(all.find(row => row.sku === 'SKU-031').stock, 10);
  assert.ok(!low.some(row => row.sku === 'SKU-031'));
});

test('only critical events reach the incident list; test duration and personal spending rank independently', async () => {
  const graph = automationGraph('incident', true);
  const { output } = results(await runDemo(graph));
  assert.deepEqual(output.map(row => row.service), ['白板同步', '會員登入']);
  const incident = { service: '測試服務', severity: 'critical', message: '演練' };
  assert.deepEqual(results(await runDemo(graph, post({ incidents: [incident] }))), { output: [incident] });
  const tests = results(await runDemo(automationGraph('testReport', true))).output;
  assert.deepEqual(tests[0], { caseId: 'QA-008', module: '邀請', durationMs: 3045, result: '通過' });
  assert.deepEqual(tests.map(row => row.durationMs), [3045, 2970, 2895, 2820, 2745]);
  const expenses = results(await runDemo(automationGraph('expenses', true))).output;
  assert.deepEqual(expenses.map(row => row.amount), [1230, 1190, 1150, 1110, 1070]);
});
