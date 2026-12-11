import test from 'node:test';
import assert from 'node:assert/strict';
import { annotationSides, annotationHandleId, canConnectAnnotations, withoutAnnotations } from '../src/features/workflow/annotationConnections.ts';
import { splitReactFlowBoardGraph, mergeReactFlowBoardGraph } from '../../api/src/boardModules/reactFlowBoardGraph.js';

const node = (id, kind, data = {}) => ({ id, type: 'stickyNote', position: { x: 0, y: 0 }, data: { label: id, config: { kind }, ...data } });
const connect = (source, target, from = 'right', to = 'left') => ({ source: source.id, target: target.id,
  sourceHandle: annotationHandleId(source, 'source', from), targetHandle: annotationHandleId(target, 'target', to) });

test('all annotation kinds and shape indexes support every source/target side, including ungrouped templates', () => {
  const nodes = [node('sticky', 'sticky'), node('text', 'text'),
    ...Array.from({ length: 20 }, (_, shapeIndex) => ({ ...node(`shape-${shapeIndex}`, 'shape'), data: { label: '', config: { kind: 'shape', shapeIndex } } })),
    ...['sticky', 'text', 'shape'].map(kind => node(`template-${kind}`, kind, { templateGeometry: { width: 160, height: 160 } }))];
  for (const source of nodes) for (const target of nodes.filter(n => n !== source))
    for (const from of annotationSides) for (const to of annotationSides)
      assert.equal(canConnectAnnotations(connect(source, target, from, to), nodes, []), true, `${source.id}:${from} -> ${target.id}:${to}`);
});

test('reject self, duplicate, missing, hidden, locked, grouped, workflow and invalid port connections', () => {
  const a = node('a', 'sticky'), b = node('b', 'text');
  const edge = { id: 'edge', ...connect(a, b) };
  assert.equal(canConnectAnnotations(connect(a, a), [a], []), false);
  assert.equal(canConnectAnnotations(connect(a, b), [a, b], [edge]), false);
  assert.equal(canConnectAnnotations(connect(a, b), [a], []), false);
  for (const changed of [{ ...b, hidden: true }, { ...b, connectable: false },
    { ...b, data: { ...b.data, templateGrouped: true } }, { ...b, type: 'httpRequest' }]) {
    assert.equal(canConnectAnnotations(connect(a, changed), [a, changed], []), false);
    assert.equal(canConnectAnnotations(connect(changed, a), [a, changed], []), false);
  }
  assert.equal(canConnectAnnotations({ ...connect(a, b), sourceHandle: 'main' }, [a, b], []), false);
  assert.equal(canConnectAnnotations(connect(a, b, 'top'), [a, b], [edge]), true);
});

test('allow branches, convergence and cycles while preserving learning map restrictions', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(id => node(id, 'shape'));
  const edges = [{ id: 'ab', ...connect(a, b) }, { id: 'bc', ...connect(b, c) }];
  assert.equal(canConnectAnnotations(connect(c, a), [a, b, c], edges), true);
  assert.equal(canConnectAnnotations(connect(a, c), [a, b, c], edges), true);
  const cell = node('cell', 'shape', { templateGeometry: { width: 160, height: 160 }, learningCell: { column: 0, order: 0 } });
  assert.equal(canConnectAnnotations(connect(a, cell), [a, cell], []), true);
  assert.equal(canConnectAnnotations(connect(cell, a), [a, cell], []), true);
  assert.equal(canConnectAnnotations(connect(a, cell, 'right', 'top'), [a, cell], []), false);
  assert.equal(canConnectAnnotations(connect(cell, a, 'bottom'), [a, cell], []), false);
  cell.data.learningCell.order = 1;
  assert.equal(canConnectAnnotations(connect(a, cell), [a, cell], []), false);
});

test('canvas connections survive storage module round trip and never enter execution', () => {
  const a = node('a', 'sticky'), b = node('b', 'text');
  const nodes = [a, b, { id: 'trigger', type: 'manualTrigger', position: { x: 0, y: 0 }, data: {} },
    { id: 'output', type: 'output', position: { x: 0, y: 0 }, data: {} }];
  const edges = [{ id: 'ab', ...connect(a, b), type: 'overdrive', style: { strokeWidth: 3 }, data: { arrowEnd: 1 } },
    { id: 'ba', ...connect(b, a) }, { id: 'run', source: 'trigger', target: 'output', sourceHandle: 'main' }];
  const graph = { nodes, edges, groups: [] };
  const modules = splitReactFlowBoardGraph(graph);
  assert.deepEqual(modules.canvas.connections, edges.slice(0, 2));
  assert.deepEqual(modules.workflow.edges, [edges[2]]);
  const restored = mergeReactFlowBoardGraph(...[modules.canvas, modules.workflow].map(value => JSON.parse(JSON.stringify(value))));
  assert.deepEqual(restored, graph);
  assert.deepEqual(withoutAnnotations(restored), { nodes: nodes.slice(2), edges: [edges[2]] });
});
