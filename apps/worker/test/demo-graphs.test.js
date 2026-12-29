import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { checkDispatch, demoFlow, demoStations, discussionBoard, dispatchFlow } from '../../../seeds/demo-graphs.js';
import { demoSnapshot, discussions } from '../../../seeds/demo-comments.js';
import { projectComments, verifiedCommentAccount } from '../../api/src/boardModules/commentProjection.js';
import { getCommentStore, readCommentThreads } from '../../web/src/features/workflow/comments/commentStore.ts';
import { splitReactFlowBoardGraph } from '../../api/src/boardModules/reactFlowBoardGraph.js';
import { initialYjsSnapshot } from '../../api/src/boardModules/boardPersistenceService.js';
import { exportBoardTransfer, parseBoardTransfer, remapBoardGraph } from '../../api/src/boardModules/boardTransfer.js';
import { boardModuleRegistry } from '../../api/src/boardModules/moduleRegistry.js';
import { runWorkflow } from '../src/engine.js';

async function verifyDemo(graph, offline, scheduled) {
  const requests = [];
  const trigger = graph.nodes.find(node => node.type === (scheduled ? 'scheduleTrigger' : 'manualTrigger'));
  if (scheduled) assert.deepEqual(trigger.data.config, { frequency: 'daily', time: '08:00', timeZone: 'Asia/Taipei' });
  assert.equal(graph.edges.length, offline ? 5 : 6);
  assert.ok(graph.edges.every(edge => edge.sourceHandle === 'main' && edge.targetHandle == null));
  const result = await runWorkflow({ id: 'demo-board', ...graph }, {
    triggerId: trigger.id,
    triggerData: scheduled ? { scheduledAt: '2026-01-01T00:00:00Z', timeZone: 'Asia/Taipei' } : undefined,
    usePinnedData: true,
    fetchImpl: async (url, options) => {
      requests.push([options.method, url.href]);
      return Response.json(demoStations);
    },
  });
  assert.equal(result.status, 'success', result.error);
  assert.deepEqual(requests, offline ? [] : [
    ['GET', 'https://tcgbusfs.blob.core.windows.net/dotapp/youbike/v2/youbike_immediate.json'],
  ]);
  const inputs = type => {
    const node = graph.nodes.find(node => node.type === type);
    const step = result.nodeRuns.find(step => step.nodeId === node.id);
    assert.ok(step, `Missing run for ${type}`);
    return step.inputItems.map(item => item.json);
  };
  assert.equal(inputs('filter').length, 8);
  assert.equal(inputs('sort').length, 6);
  assert.deepEqual(inputs('limit').map(row => row.available_rent_bikes), [24, 19, 15, 11, 7, 3]);
  const output = inputs('output');
  assert.deepEqual(output.map(row => row.可借車輛), [24, 19, 15, 11, 7]);
  assert.ok(output.every(row => row.行政區 === '大安區'));
  assert.deepEqual(output[0], { 站點: '捷運科技大樓站', 行政區: '大安區', 可借車輛: 24, 可還車位: 6 });
}

for (const key of ['live', 'offline', 'commute']) {
  test(`YouBike demo (${key}) runs after Yjs projection and JSON re-import without live requests`, async () => {
    const offline = key === 'offline', scheduled = key === 'commute';
    const { projectedGraph } = initialYjsSnapshot(demoFlow(offline, scheduled), { includeProjection: true });
    await verifyDemo(projectedGraph, offline, scheduled);
    const backup = exportBoardTransfer({ board: { name: 'YouBike' }, graph: projectedGraph });
    const restored = await parseBoardTransfer(JSON.parse(JSON.stringify(backup)), boardModuleRegistry);
    await verifyDemo(remapBoardGraph(restored.graph), offline, scheduled);
  });
}

test('discussion board keeps its connected diagram and executable return-station filter after import', async () => {
  const graph = discussionBoard();
  const { projectedGraph } = initialYjsSnapshot(graph, { includeProjection: true });
  const backup = exportBoardTransfer({ board: { name: '首頁協作討論' }, graph: projectedGraph });
  assert.equal(backup.modules.workflow.data.nodes.length, 5);
  const restored = await parseBoardTransfer(JSON.parse(JSON.stringify(backup)), boardModuleRegistry);
  const copy = remapBoardGraph(restored.graph);
  const content = nodes => nodes.filter(node => node.type === 'stickyNote')
    .map(({ data, position }) => ({ data, position })).sort((a, b) => a.data.label.localeCompare(b.data.label));
  assert.deepEqual(content(copy.nodes), content(graph.nodes));
  assert.equal(copy.nodes.filter(node => node.data.config.kind === 'sticky').length, 3);
  assert.ok(copy.nodes.every(node => !graph.nodes.some(original => original.id === node.id)));
  for (const version of [projectedGraph, copy]) {
    const { canvas, workflow } = splitReactFlowBoardGraph(version);
    assert.equal(canvas.connections.length, 3);
    assert.equal(workflow.edges.length, 4);
    const triggerId = workflow.nodes.find(node => node.type === 'manualTrigger').id;
    const outputId = workflow.nodes.find(node => node.type === 'output').id;
    const run = await runWorkflow({ id: 'returns', ...workflow }, { triggerId });
    assert.equal(run.status, 'success', run.error);
    assert.deepEqual(run.nodeRuns.find(step => step.nodeId === outputId).inputItems.map(item => item.json), [
      { 站點: '大安森林公園', 可還車位: 8 }, { 站點: '捷運科技大樓站', 可還車位: 3 },
    ]);
  }
});

const stationUrl = 'https://tcgbusfs.blob.core.windows.net/dotapp/youbike/v2/youbike_immediate.json';

async function dispatch(key, stations, failure = false) {
  const graph = dispatchFlow(key);
  const offline = key === 'offline';
  if (offline) graph.nodes[0].data.config.initialItems = structuredClone(stations);
  const requests = [];
  const run = await runWorkflow({ id: 'dispatch-test', ...graph }, {
    triggerId: 'trigger',
    triggerData: key === 'commute' ? { scheduledAt: '2027-05-15T00:00:00Z', timeZone: 'Asia/Taipei' } : undefined,
    fetchImpl: async (url, options) => {
      requests.push([url.href, options.method]);
      return failure ? new Response('Unavailable', { status: 503 }) : Response.json(stations);
    },
  });
  assert.deepEqual(requests, offline ? [] : [[stationUrl, 'GET']]);
  const inputs = id => run.nodeRuns.filter(step => step.nodeId === id)
    .flatMap(step => step.inputItems.map(item => item.json));
  return { run, inputs, rent: inputs('rent-output'), move: inputs('return-output') };
}

for (const key of ['live', 'commute', 'offline']) {
  test(`dispatch ${key} shares a single district reading with both branches, also after Yjs and re-import`, async () => {
    const graph = dispatchFlow(key);
    const triggers = graph.nodes.filter(node => node.type.endsWith('Trigger'));
    assert.equal(triggers.length, 1);
    assert.equal(triggers[0].type, key === 'commute' ? 'scheduleTrigger' : 'manualTrigger');
    if (key === 'commute') {
      assert.deepEqual(triggers[0].data.config, { frequency: 'daily', time: '08:00', timeZone: 'Asia/Taipei' });
    }
    assert.ok(graph.nodes.every(node => !['limit', 'if', 'discord'].includes(node.type)));
    assert.ok(graph.edges.every(edge => edge.sourceHandle === 'main'));
    assert.deepEqual(graph.edges.filter(edge => edge.source === 'filter').map(edge => edge.target),
      ['rent-filter', 'return-filter']);
    const { projectedGraph } = initialYjsSnapshot(graph, { includeProjection: true });
    await checkDispatch(key, projectedGraph);
    const backup = exportBoardTransfer({ board: { name: key }, graph: projectedGraph });
    const restored = await parseBoardTransfer(JSON.parse(JSON.stringify(backup)), boardModuleRegistry);
    const copy = remapBoardGraph(restored.graph);
    assert.ok(copy.nodes.every(node => !graph.nodes.some(old => old.id === node.id)));
    await checkDispatch(key, copy);
    const { run, inputs, rent, move } = await dispatch(key, demoStations);
    assert.equal(run.status, 'success', run.error);
    assert.equal(inputs('filter').length, 8);
    const local = demoStations.filter(row => row.sarea === '大安區');
    assert.equal(local.length, 6);
    assert.deepEqual(inputs('rent-filter'), local);
    assert.deepEqual(inputs('return-filter'), local);
    assert.deepEqual(rent.map(row => [row.站點, row.行政區, row.可借車輛, row.可還車位]), [['師大公園', '大安區', 3, 15]]);
    assert.deepEqual(move.map(row => [row.站點, row.行政區, row.可借車輛, row.可還車位]),
      [['臺北市立圖書館總館', '大安區', 15, 5]]);
  });
}

test('dispatch keeps both matches, 0 and 5, all rows past five, station IDs and independent ascending orders', async () => {
  const station = (sno, bikes, docks, sarea = '大安區') => ({
    sno, sna: '測試站' + sno, sarea, available_rent_bikes: bikes, available_return_bikes: docks,
  });
  const stations = [station('006', 6, 6), station('007', 0, 0, '中山區'),
    ...[5, 1, 4, 0, 3, 2].map(i => station('00' + i, i, 5 - i))];
  const { run, rent, move } = await dispatch('live', stations);
  assert.equal(run.status, 'success', run.error);
  assert.deepEqual(rent.map(row => row.sno), ['000', '001', '002', '003', '004', '005']);
  assert.deepEqual(move.map(row => row.sno), ['005', '004', '003', '002', '001', '000']);
  assert.deepEqual(rent.map(row => row.可借車輛), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(move.map(row => row.可還車位), [0, 1, 2, 3, 4, 5]);
});

test('the simulated move clears both alerts without modifying the eight-station fixture', async () => {
  const before = structuredClone(demoStations);
  const stations = structuredClone(demoStations);
  for (const [name, change, expected] of [
    ['臺北市立圖書館總館', -3, [12, 8]], ['師大公園', 3, [6, 12]],
  ]) {
    const station = stations.find(row => row.sna === name);
    station.available_rent_bikes += change;
    station.available_return_bikes -= change;
    assert.deepEqual([station.available_rent_bikes, station.available_return_bikes], expected);
  }
  const { run, rent, move } = await dispatch('offline', stations);
  assert.equal(run.status, 'success', run.error);
  assert.deepEqual([rent, move], [[], []]);
  assert.deepEqual(demoStations, before);
});

test('missing, negative and malformed station counts never turn into a zero-count alert', async () => {
  const base = { sna: '測試站', sarea: '大安區' };
  const { run, rent, move } = await dispatch('live', [
    base, { ...base, available_rent_bikes: null, available_return_bikes: null },
    { ...base, available_rent_bikes: -1, available_return_bikes: -1 },
  ]);
  assert.equal(run.status, 'success', run.error);
  assert.deepEqual([rent, move], [[], []]);
  for (const field of ['available_rent_bikes', 'available_return_bikes']) {
    for (const value of ['', '0', '無資料', false]) {
      const malformed = await dispatch('live', [{ ...base, [field]: value }]);
      assert.equal(malformed.run.status, 'failed');
      assert.match(malformed.run.error, /expected number/);
      assert.deepEqual([malformed.rent, malformed.move], [[], []]);
    }
  }
});

test('an empty station response differs from a failed GET and neither runs an Output', async () => {
  for (const key of ['live', 'commute']) {
    const empty = await dispatch(key, []);
    assert.equal(empty.run.status, 'success');
    const failed = await dispatch(key, [], true);
    assert.equal(failed.run.status, 'failed');
    assert.match(failed.run.error, /HTTP 503/);
    for (const { run } of [empty, failed]) {
      assert.ok(run.nodeRuns.every(step => !step.nodeId.endsWith('-output')));
    }
  }
});

test('dispatch preflight refuses changed sources and checks the second output independently', async () => {
  const live = dispatchFlow('live');
  live.nodes.find(node => node.type === 'httpRequest').data.config.url = 'https://example.invalid/changed';
  await assert.rejects(checkDispatch('live', live), /Station source changed/);
  const offline = dispatchFlow('offline');
  offline.nodes.find(node => node.id === 'return-filter').data.config.conditions[1].right.value = 6;
  await assert.rejects(checkDispatch('offline', offline), /待移車站點/);
});

test('all three Demo boards restore anchored discussions with verified owners and editors', () => {
  const owner = { id: crypto.randomUUID(), displayName: 'Owner' };
  const editor = { id: crypto.randomUUID(), displayName: 'Editor' };
  for (const [key, graph] of Object.entries({ live: demoFlow(), home: discussionBoard(), offline: demoFlow(true) })) {
    const snapshot = demoSnapshot(key, graph, discussions[key], owner, editor);
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, snapshot.stateUpdate);
      assert.deepEqual(Y.encodeStateVector(doc), snapshot.stateVector);
      const rows = projectComments(key, doc);
      assert.deepEqual(rows, snapshot.comments);
      assert.equal(rows.length, key === 'home' ? 6 : 2);
      for (const row of rows) {
        const expected = row.thread_id === row.comment_id ? owner : editor;
        assert.equal(verifiedCommentAccount(row, snapshot.verifiedAuthors), expected.id);
      }
      const threads = readCommentThreads(getCommentStore(doc));
      assert.equal(threads.filter(t => t.resolved).length, key === 'home' ? 1 : 0);
      assert.ok(threads.every(t => t.replies.length === 1));
      const { canvas } = splitReactFlowBoardGraph(snapshot.projectedGraph);
      assert.ok(canvas.objects.some(node => node.data.config.kind === 'shape'));
      for (const { point } of threads) {
        assert.ok(canvas.objects.some(node => node.data.config.kind === 'sticky' &&
          point.x >= node.position.x && point.x <= node.position.x + node.width &&
          point.y >= node.position.y && point.y <= node.position.y + node.height));
      }
      const backup = exportBoardTransfer({ board: { name: key }, graph: snapshot.projectedGraph });
      assert.ok(threads.every(t => !JSON.stringify(backup).includes(t.root.body)));
    } finally { doc.destroy(); }
  }
});
