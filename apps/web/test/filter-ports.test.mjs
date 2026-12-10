import test from "node:test";
import assert from "node:assert/strict";
import { FILTER_OUTPUT_HANDLES, FILTER_RESULT_PORTS, connectableResultPorts, legacyFilterEdges, removeLegacyFilterEdges } from "../../../packages/shared/src/filterPorts.js";
import { sampleOperand } from "../src/features/workflow/nodes/shared/conditionInput.ts";
import { exportBoardJson, parseBoardJson, remapImportedGraph } from "../src/features/workflow/api/boardTransfer.ts";

test("S1: upstream choices exclude inspection-only Discarded, IF keeps both branches", () => {
  assert.deepEqual(FILTER_OUTPUT_HANDLES, ["main"]);
  assert.deepEqual(FILTER_RESULT_PORTS, ["main", "discarded"]);
  assert.deepEqual(connectableResultPorts({ main: [], discarded: [] }), ["main"]);
  assert.deepEqual(connectableResultPorts({ true: [], false: [] }), ["true", "false"]);
});

test("S1: preview agrees with worker for default Filter reference and rejects Discarded", () => {
  const kept = { itemId: "k", json: { value: 8 } }, dropped = { itemId: "d", json: { value: 1 } };
  const context = { items: [kept], sourceNodeRunId: "r", nodeRuns: [{ id: "r", nodeId: "filter", outputItemsByPort: { main: [kept], discarded: [dropped] } }] };
  const sample = text => sampleOperand({ kind: "expression", value: text }, [kept], context);
  assert.deepEqual(sample('{{$node["filter"].first().json.value}}'), { available: true, value: 8 });
  assert.deepEqual(sample('{{$node["filter"].all().json.value}}'), { available: true, value: [8] });
  assert.deepEqual(sample('{{$node["filter"].item("main").json.value}}'), { available: true, value: 8 });
  assert.deepEqual(sample('{{$node["filter"].first("discarded").json.value}}'), { available: false });
});

test("S1: legacy workflow JSON roundtrip and import ID remap preserve obsolete connection for explicit repair", () => {
  const graph = { nodes: [
    { id: "f", type: "filter", position: { x: 0, y: 0 }, data: { config: {}, pinnedData: { version: 1, outputItemsByPort: { main: [], discarded: [{ json: { value: 1 } }] } } } },
    { id: "o", type: "output", position: { x: 1, y: 0 }, data: { config: {} } },
  ], edges: [{ id: "old", source: "f", target: "o", sourceHandle: "discarded" }], groups: [{ id: "g", name: "Group", nodeIds: ["f", "o"], edgeIds: ["old"] }] };
  const parsed = parseBoardJson(JSON.stringify(exportBoardJson({ boardName: "S1", graph, includePinnedData: true }))).graph;
  assert.deepEqual(parsed.edges, graph.edges);
  assert.deepEqual(parsed.nodes[0].data.pinnedData, graph.nodes[0].data.pinnedData);
  const remapped = remapImportedGraph(parsed);
  assert.equal(legacyFilterEdges(remapped.nodes, remapped.edges).length, 1);
  assert.equal(remapped.groups[0].edgeIds[0], remapped.edges[0].id);
});


test("S1: explicit repair removes only obsolete Filter edges and matching group references", () => {
  const graph = { nodes: [{ id: "f", type: "filter" }, { id: "i", type: "if" }, { id: "o", type: "output" }], edges: [
    { id: "main", source: "f", target: "i", sourceHandle: "main" },
    { id: "legacy", source: "f", target: "o", sourceHandle: "discarded" },
    { id: "false", source: "i", target: "o", sourceHandle: "false" },
  ], groups: [{ id: "g", nodeIds: ["f", "i", "o"], edgeIds: ["main", "legacy", "false"] }] };
  const original = structuredClone(graph);
  const repaired = removeLegacyFilterEdges(graph);
  assert.deepEqual(graph, original);
  assert.deepEqual(repaired.nodes, original.nodes);
  assert.deepEqual(repaired.edges.map(e => e.id), ["main", "false"]);
  assert.deepEqual(repaired.groups[0].edgeIds, ["main", "false"]);
  assert.deepEqual(repaired.groups[0].nodeIds, original.groups[0].nodeIds);
});
