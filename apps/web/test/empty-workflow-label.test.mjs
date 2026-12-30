import assert from 'node:assert/strict';
import test from 'node:test';
import * as Y from 'yjs';
import { splitReactFlowBoardGraph, mergeReactFlowBoardGraph } from '../../api/src/boardModules/reactFlowBoardGraph.js';
import { initialYjsSnapshot } from '../../api/src/boardModules/boardPersistenceService.js';
import { exportBoardTransfer, parseBoardTransfer, remapBoardGraph } from '../../api/src/boardModules/boardTransfer.js';
import { boardModuleRegistry } from '../../api/src/boardModules/moduleRegistry.js';
import { projectYjsGraph } from '../../../packages/shared/src/yjsDurability.js';
import { runWorkflow } from '../../worker/src/engine.js';

const graph = () => ({
  nodes: [
    { id: 'trigger', type: 'manualTrigger', position: { x: 0, y: 0 }, data: { label: '', config: { initialItems: [{ value: 42 }] } } },
    { id: 'set', type: 'set', position: { x: 100, y: 0 }, data: { label: '', config: { keepOtherFields: false, fields: [{ name: 'result', value: '{{$node["trigger"].item.json.value}}' }] } } },
    { id: 'output', type: 'output', position: { x: 200, y: 0 }, data: { label: '', config: {} } },
  ],
  edges: [
    { id: 'e1', source: 'trigger', target: 'set', sourceHandle: 'main' },
    { id: 'e2', source: 'set', target: 'output', sourceHandle: 'main' },
  ], groups: [],
});

test('empty workflow labels survive graph, JSON and Yjs serialization', async () => {
  const source = graph();
  const parts = splitReactFlowBoardGraph(source);
  assert.deepEqual(mergeReactFlowBoardGraph(parts.canvas, parts.workflow), source);
  const snapshot = initialYjsSnapshot(source);
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, snapshot.stateUpdate);
    assert.deepEqual(projectYjsGraph(doc), source);
  } finally { doc.destroy(); }
  const document = exportBoardTransfer({ board: { name: 'Test board' }, graph: source });
  const parsed = await parseBoardTransfer(document, boardModuleRegistry);
  assert.deepEqual(parsed.graph.nodes.map(node => node.data.label), ['', '', '']);
  const remapped = remapBoardGraph(parsed.graph);
  assert.deepEqual(remapped.nodes.map(node => node.data.label), ['', '', '']);
  const triggerId = remapped.nodes.find(node => node.type === 'manualTrigger').id;
  const setNode = remapped.nodes.find(node => node.type === 'set');
  assert.equal(setNode.data.config.fields[0].value, `{{$node[${JSON.stringify(triggerId)}].item.json.value}}`);
  const run = await runWorkflow(remapped, { triggerId });
  assert.equal(run.status, 'success');
  assert.deepEqual(run.nodeRuns.find(node => node.nodeType === 'output').inputItems.map(item => item.json), [{ result: 42 }]);
});

test('empty labels preserve node references, execution and immutable snapshots', async () => {
  const source = graph();
  const run = await runWorkflow(source, { triggerId: 'trigger' });
  assert.equal(run.status, 'success');
  assert.deepEqual(run.nodeRuns.find(node => node.nodeId === 'output').inputItems.map(item => item.json), [{ result: 42 }]);
  assert.deepEqual(run.snapshot.nodes.map(node => node.data.label), ['', '', '']);
  assert.deepEqual(source.nodes.map(node => node.data.label), ['', '', '']);
});
