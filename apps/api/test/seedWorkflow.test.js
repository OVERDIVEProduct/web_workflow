import test from 'node:test';
import assert from 'node:assert/strict';
import { initialYjsSnapshot } from '../src/boardModules/boardPersistenceService.js';
import { splitReactFlowBoardGraph } from '../src/boardModules/reactFlowBoardGraph.js';
import { standardWorkflow, verifyStandardWorkflow } from '../../../seeds/standard-workflow.js';

const boardId = 'board-1766000000000-s14seedpersonal';

test('the projected standard fixture passes offline checks on first and repeat imports', async () => {
  const { projectedGraph } = initialYjsSnapshot(standardWorkflow(), { includeProjection: true });
  const { workflow } = splitReactFlowBoardGraph(projectedGraph);
  for (const inserted of [true, false]) {
    const stored = JSON.parse(JSON.stringify(workflow));
    assert.deepEqual(await verifyStandardWorkflow(boardId, stored, inserted),
      { verifiedWorkflows: 1, warnings: [] });
  }
});

test('custom nodes, configuration and edges are preserved and excluded from seed runs', async () => {
  const changes = [
    graph => { graph.nodes[2].type = 'httpRequest'; graph.nodes[2].data.config = { method: 'POST', url: 'https://example.invalid/orders' }; },
    graph => { graph.nodes[2].type = 'discord'; },
    graph => { graph.nodes[0].data.config.initialItems[0].value = 42; },
    graph => { graph.edges.pop(); },
  ];
  for (const change of changes) {
    const stored = standardWorkflow();
    change(stored);
    const before = structuredClone(stored);
    const report = await verifyStandardWorkflow(boardId, stored);
    assert.equal(report.verifiedWorkflows, 0);
    assert.match(report.warnings[0], /跳過試跑/);
    assert.deepEqual(stored, before);
  }
});

test('invalid storage and fresh insert mismatches still fail validation', async () => {
  for (const broken of [null, {}, { nodes: [], edges: null }]) {
    await assert.rejects(verifyStandardWorkflow(boardId, broken), /Invalid standard workflow/);
  }
  const fresh = standardWorkflow();
  fresh.nodes.pop();
  await assert.rejects(verifyStandardWorkflow(boardId, fresh, true), /does not match the fixture/);
});
