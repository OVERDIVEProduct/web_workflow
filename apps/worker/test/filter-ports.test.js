import test from "node:test";
import assert from "node:assert/strict";
import { runWorkflow, runNodeStep, validateGraph } from "../src/engine.js";
import { legacyFilterEdges } from "../../../packages/shared/src/filterPorts.js";
const node = (id, type, config = {}) => ({ id, type, data: { config } });
const edge = (id, source, target, sourceHandle = "main") => ({ id, source, target, sourceHandle });
const make = () => ({ id: "s1", nodes: [
  node("trigger", "manualTrigger", { initialItems: [{ value: 1 }, { value: 8 }, { value: 6 }] }),
  node("filter", "filter", { field: "value", operator: "gt", value: 5 }),
  node("branch", "if", { field: "value", operator: "gt", value: 7 }),
  node("yes", "output"), node("no", "output"),
], edges: [edge("a", "trigger", "filter"), edge("b", "filter", "branch"), edge("c", "branch", "yes", "true"), edge("d", "branch", "no", "false")] });
const run = (g, options = {}) => runWorkflow(g, { triggerId: "trigger", ...options });
const values = items => items.map(item => item.json.value);
const get = (result, id) => result.nodeRuns.find(entry => entry.nodeId === id);

test("S1: Filter only routes Kept, retains Discarded and IF still routes both branches", async () => {
  const result = await run(make());
  assert.equal(result.status, "success");
  assert.deepEqual(values(get(result, "filter").outputItemsByPort.main), [8, 6]);
  assert.deepEqual(values(get(result, "filter").outputItemsByPort.discarded), [1]);
  assert.deepEqual(values(get(result, "branch").inputItems), [8, 6]);
  assert.deepEqual(values(get(result, "yes").inputItems), [8]);
  assert.deepEqual(values(get(result, "no").inputItems), [6]);
});

test("S1: legacy Filter routes fail before execution without mutating graph, even for partial runs", async () => {
  for (const handle of ["discarded", "true", "false"]) {
    const graph = make(); graph.nodes.push(node("legacy", "output")); graph.edges.push(edge("old", "filter", "legacy", handle));
    const before = structuredClone(graph);
    assert.deepEqual(legacyFilterEdges(graph.nodes, graph.edges).map(e => e.id), ["old"]);
    assert.match(validateGraph(graph, "trigger").join(";"), /Filter 舊版不相容連線 old/);
    await assert.rejects(run(graph), /Filter 舊版不相容連線 old/);
    await assert.rejects(run(graph, { targetNodeId: "branch" }), /Filter 舊版不相容連線 old/);
    assert.deepEqual(graph, before);
  }
});

test("S1: zero Kept items do not execute downstream, but all rejected items remain inspectable", async () => {
  const graph = make(); graph.nodes[1].data.config.value = 99;
  const result = await run(graph);
  assert.equal(result.status, "success");
  assert.deepEqual(get(result, "filter").outputItemsByPort.main, []);
  assert.deepEqual(values(get(result, "filter").outputItemsByPort.discarded), [1, 8, 6]);
  assert.equal(get(result, "branch"), undefined);
});

test("S1: legacy Filter pin retains both result categories and only Main routes", async () => {
  const graph = make(); graph.nodes[1].data.pinnedData = { version: 1, outputItemsByPort: { main: [{ json: { value: 10 } }], discarded: [{ json: { value: 2 } }] } };
  const pinned = await run(graph, { usePinnedData: true });
  assert.equal(pinned.status, "success", pinned.error);
  assert.deepEqual(values(get(pinned, "filter").outputItemsByPort.discarded), [2]);
  assert.deepEqual(values(get(pinned, "branch").inputItems), [10]);
  const step = await runNodeStep(graph.nodes[1], [], { usePinnedData: true });
  assert.equal(step.status, "success"); assert.deepEqual(values(step.outputItemsByPort.discarded), [2]);
  const normal = await run(graph); assert.deepEqual(values(get(normal, "filter").outputItemsByPort.main), [8, 6]);
  delete graph.nodes[1].data.pinnedData.outputItemsByPort.main;
  const invalid = await run(graph, { usePinnedData: true });
  assert.equal(invalid.status, "failed"); assert.match(invalid.error, /必須包含 Main/);
});

test("S1: Filter cross-node default selectors resolve Main; explicit Discarded fails clearly", async () => {
  const graph = make(); graph.nodes.push(node("set", "set", { fields: [
    { name: "first", value: '{{$node["filter"].first().json.value}}' },
    { name: "last", value: '{{$node["filter"].last().json.value}}' },
    { name: "all", value: '{{$node["filter"].all().json.value}}' },
    { name: "related", value: '{{$node["filter"].item("main").json.value}}' },
  ] })); graph.edges.push(edge("e", "filter", "set"));
  const result = await run(graph); assert.equal(result.status, "success", result.error);
  assert.deepEqual(get(result, "set").outputItemsByPort.main.map(x => x.json), [
    { value: 8, first: 8, last: 6, all: [8, 6], related: 8 }, { value: 6, first: 8, last: 6, all: [8, 6], related: 6 },
  ]);
  for (const selector of ["first", "last", "all", "item"]) {
    graph.nodes.at(-1).data.config.fields[0].value = `{{$node["filter"].${selector}("discarded").json.value}}`;
    const bad = await run(graph); assert.equal(bad.status, "failed"); assert.match(bad.error, /Discarded 僅供檢視/);
  }
});
