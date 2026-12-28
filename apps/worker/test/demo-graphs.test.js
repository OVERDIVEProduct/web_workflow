import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { demoFlow, demoStations, discussionBoard } from '../../../seeds/demo-graphs.js';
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
