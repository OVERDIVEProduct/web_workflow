import test from "node:test";
import assert from "node:assert/strict";
import { runWorkflow } from "../src/engine.js";

const node = (id, type, config = {}) => ({ id, type, data: { config } });
const edge = (source, target, sourceHandle = "main") => ({
  id: `${source}-${target}-${sourceHandle}`,
  source,
  target,
  sourceHandle,
});
const graph = (nodes, edges) => ({ id: "lineage-workflow", nodes, edges });
const execute = (document, options = {}) =>
  runWorkflow(document, { triggerId: "trigger", ...options });

const only = (run, nodeId) => {
  const entries = run.nodeRuns.filter((entry) => entry.nodeId === nodeId);
  assert.equal(entries.length, 1);
  return entries[0];
};

test("Manual Trigger, Set, Sort and Limit create direct item lineage without changing JSON", async () => {
  const result = await execute(graph(
    [
      node("trigger", "manualTrigger", { initialItems: [{ value: 2 }, { value: 1 }] }),
      node("set", "set", { fields: [{ name: "doubled", value: "{{$json.value}}" }] }),
      node("sort", "sort", { field: "value", direction: "asc" }),
      node("limit", "limit", { count: 1 }),
      node("output", "output"),
    ],
    [edge("trigger", "set"), edge("set", "sort"), edge("sort", "limit"), edge("limit", "output")],
  ));

  assert.equal(result.status, "success");
  const trigger = only(result, "trigger");
  const set = only(result, "set");
  const sort = only(result, "sort");
  const limit = only(result, "limit");
  const output = only(result, "output");

  const triggerItems = trigger.outputItemsByPort.main;
  assert.equal(new Set(triggerItems.map((item) => item.itemId)).size, 2);
  assert.deepEqual(triggerItems.map((item) => item.lineage), [[], []]);
  assert.deepEqual(set.outputItemsByPort.main.map((item) => item.json), [
    { value: 2, doubled: 2 },
    { value: 1, doubled: 1 },
  ]);
  assert.deepEqual(set.outputItemsByPort.main.map((item) => item.lineage[0].itemId),
    triggerItems.map((item) => item.itemId));
  assert.deepEqual(sort.outputItemsByPort.main.map((item) => item.json.value), [1, 2]);
  assert.deepEqual(sort.outputItemsByPort.main.map((item) => item.lineage[0].itemId),
    [set.outputItemsByPort.main[1].itemId, set.outputItemsByPort.main[0].itemId]);
  assert.equal(limit.outputItemsByPort.main[0].lineage[0].nodeRunId, sort.id);
  assert.equal(output.inputItems[0].itemId, limit.outputItemsByPort.main[0].itemId);
});

test("Filter and IF preserve item identity separately across output ports", async () => {
  const result = await execute(graph(
    [
      node("trigger", "manualTrigger", { initialItems: [{ value: 1 }, { value: 2 }, { value: 3 }] }),
      node("filter", "filter", { field: "value", operator: "gt", value: 1 }),
      node("if", "if", { field: "value", operator: "gt", value: 2 }),
      node("discarded", "output"),
      node("true", "output"),
      node("false", "output"),
    ],
    [
      edge("trigger", "filter"),
      edge("filter", "if"),
      edge("filter", "discarded", "discarded"),
      edge("if", "true", "true"),
      edge("if", "false", "false"),
    ],
  ));

  assert.equal(result.status, "success");
  const trigger = only(result, "trigger");
  const filter = only(result, "filter");
  const branch = only(result, "if");
  const discarded = only(result, "discarded");
  const trueOutput = only(result, "true");
  const falseOutput = only(result, "false");
  assert.equal(filter.outputItemsByPort.main[0].lineage[0].outputPort, "main");
  assert.equal(filter.outputItemsByPort.discarded[0].lineage[0].outputPort, "main");
  assert.equal(branch.outputItemsByPort.true[0].lineage[0].itemId,
    filter.outputItemsByPort.main[1].itemId);
  assert.equal(branch.outputItemsByPort.false[0].lineage[0].itemId,
    filter.outputItemsByPort.main[0].itemId);
  assert.equal(discarded.sourceEdgeId, "filter-discarded-discarded");
  assert.equal(discarded.inputItems[0].itemId, filter.outputItemsByPort.discarded[0].itemId);
  assert.equal(discarded.inputItems[0].lineage[0].outputPort, "main");
  assert.equal(trueOutput.sourceEdgeId, "if-true-true");
  assert.equal(trueOutput.inputItems[0].itemId, branch.outputItemsByPort.true[0].itemId);
  assert.equal(trueOutput.inputItems[0].lineage[0].outputPort, "main");
  assert.equal(falseOutput.sourceEdgeId, "if-false-false");
  assert.equal(falseOutput.inputItems[0].itemId, branch.outputItemsByPort.false[0].itemId);
  assert.equal(falseOutput.inputItems[0].lineage[0].outputPort, "main");
  assert.ok(trigger.outputItemsByPort.main.every((item) => item.itemId));
});

test("HTTP response items link to the exact input item, including one-to-many responses", async () => {
  const result = await execute(graph(
    [
      node("trigger", "manualTrigger", { initialItems: [{ request: 1 }, { request: 2 }] }),
      node("http", "httpRequest", { url: "https://httpbin.org/anything" }),
      node("output", "output"),
    ],
    [edge("trigger", "http"), edge("http", "output")],
  ), {
    fetchImpl: async () => new Response(JSON.stringify([{ response: "a" }, { response: "b" }])),
  });

  assert.equal(result.status, "success");
  const trigger = only(result, "trigger");
  const http = only(result, "http");
  const outputs = http.outputItemsByPort.main;
  assert.equal(outputs.length, 4);
  assert.deepEqual(outputs.map((item) => item.lineage[0].itemId), [
    trigger.outputItemsByPort.main[0].itemId,
    trigger.outputItemsByPort.main[0].itemId,
    trigger.outputItemsByPort.main[1].itemId,
    trigger.outputItemsByPort.main[1].itemId,
  ]);
  assert.ok(outputs.every((item) => item.lineage[0].nodeRunId === trigger.id));
  assert.deepEqual(only(result, "output").inputItems.map((item) => item.itemId),
    outputs.map((item) => item.itemId));
});

test("multiple incoming routes still execute independently with route-specific lineage", async () => {
  const result = await execute(graph(
    [
      node("trigger", "manualTrigger", { initialItems: [{ value: 1 }, { value: 2 }] }),
      node("set", "set", { fields: [{ name: "path", value: "set" }] }),
      node("sort", "sort", { field: "value", direction: "desc" }),
      node("output", "output"),
    ],
    [edge("trigger", "set"), edge("trigger", "sort"), edge("set", "output"), edge("sort", "output")],
  ));

  const outputRuns = result.nodeRuns.filter((entry) => entry.nodeId === "output");
  assert.equal(outputRuns.length, 2);
  assert.deepEqual(outputRuns.map((entry) => entry.sourceNodeRunId), [
    only(result, "set").id,
    only(result, "sort").id,
  ]);
  assert.deepEqual(outputRuns.map((entry) => entry.inputItems[0].lineage[0].nodeRunId), [
    only(result, "trigger").id,
    only(result, "trigger").id,
  ]);
});

test("reused node outputs preserve their original run reference", async () => {
  const document = graph(
    [
      node("trigger", "manualTrigger", { initialItems: [{ value: 1 }] }),
      node("set", "set", { fields: [{ name: "copy", value: "{{$json.value}}" }] }),
      node("output", "output"),
    ],
    [edge("trigger", "set"), edge("set", "output")],
  );
  const first = await execute(document);
  const second = await execute(document, { targetNodeId: "output", previousRuns: [first] });
  const setRun = only(second, "set");
  const outputRun = only(second, "output");

  assert.equal(setRun.reused, true);
  assert.equal(setRun.runId, first.id);
  assert.equal(outputRun.inputItems[0].itemId, setRun.outputItemsByPort.main[0].itemId);
  assert.equal(outputRun.sourceNodeRunId, setRun.id);
});
