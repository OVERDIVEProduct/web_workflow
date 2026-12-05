import test from "node:test";
import assert from "node:assert/strict";
import { runWorkflow } from "../src/engine.js";

const node = (id, type, config = {}) => ({ id, type, data: { label: id, config } });
const edge = (id, source, target, sourceHandle = "main") => ({ id, source, target, sourceHandle });

test("all nine registered nodes process split items, cross-node HTTP mapping, branches and linked outputs", async () => {
  const requested = [];
  const workflow = {
    id: "nine-node-v4-integration",
    nodes: [
      node("trigger", "manualTrigger", { initialItems: [
        { owner: "north", records: [{ rank: 2, active: true }, { rank: 3, active: true }] },
        { owner: "south", records: [{ rank: 1, active: false }, { rank: 4, active: true }] },
      ] }),
      node("prepare", "set", { fields: [{ name: "prepared", value: true }] }),
      node("split", "splitOut", { fieldPath: "records", includeOtherFields: true }),
      node("filter", "filter", { field: "records.active", operator: "eq", value: true }),
      node("condition", "if", { field: "records.rank", operator: "gte", value: 3 }),
      node("request", "httpRequest", { url: "https://httpbin.org/anything", query: [
        { enabled: true, name: "rank", value: '{{$node["condition"].item.json.records.rank}}' },
        { enabled: true, name: "owner", value: '{{$node["prepare"].item.json.owner}}' },
      ] }),
      node("sort", "sort", { fields: [{ field: "rank", direction: "desc" }] }),
      node("limit", "limit", { count: 1, position: "first" }),
      node("output", "output"),
    ],
    edges: [
      edge("01-trigger-prepare", "trigger", "prepare"),
      edge("02-prepare-split", "prepare", "split"),
      edge("03-split-filter", "split", "filter"),
      edge("04-filter-if", "filter", "condition"),
      edge("05-if-false-request", "condition", "request", "false"),
      edge("06-if-true-request", "condition", "request", "true"),
      edge("07-request-sort", "request", "sort"),
      edge("08-sort-limit", "sort", "limit"),
      edge("09-limit-output", "limit", "output"),
    ],
  };

  const result = await runWorkflow(workflow, {
    triggerId: "trigger",
    fetchImpl: async (url) => {
      const params = new URL(url).searchParams;
      requested.push({ rank: Number(params.get("rank")), owner: params.get("owner") });
      return new Response(JSON.stringify({
        rank: Number(params.get("rank")),
        owner: params.get("owner"),
      }), { headers: { "content-type": "application/json" } });
    },
  });

  assert.equal(result.status, "success", result.error);
  const executedKinds = new Set(result.nodeRuns.map((run) => workflow.nodes.find((entry) => entry.id === run.nodeId)?.type));
  assert.deepEqual([...executedKinds].sort(), ["filter", "httpRequest", "if", "limit", "manualTrigger", "output", "set", "sort", "splitOut"].sort());
  assert.deepEqual(requested.sort((a, b) => a.rank - b.rank), [
    { rank: 2, owner: "north" },
    { rank: 3, owner: "north" },
    { rank: 4, owner: "south" },
  ]);

  const splitRun = result.nodeRuns.find((run) => run.nodeId === "split");
  assert.equal(splitRun.outputItemsByPort.main.length, 4);
  assert.deepEqual(splitRun.outputItemsByPort.main[0].lineage.map((link) => link.nodeId), ["prepare"]);
  const filterRun = result.nodeRuns.find((run) => run.nodeId === "filter");
  assert.equal(filterRun.outputItemsByPort.main.length, 3);
  assert.equal(filterRun.outputItemsByPort.discarded.length, 1);
  const conditionRun = result.nodeRuns.find((run) => run.nodeId === "condition");
  assert.deepEqual(conditionRun.outputItemsByPort.true.map((item) => item.json.records.rank), [3, 4]);
  assert.deepEqual(conditionRun.outputItemsByPort.false.map((item) => item.json.records.rank), [2]);
  assert.equal(result.nodeRuns.filter((run) => run.nodeId === "sort").length, 2);
  assert.equal(result.nodeRuns.filter((run) => run.nodeId === "limit").length, 2);

  const byRunId = new Map(result.nodeRuns.map((run) => [run.id, run]));
  const trace = (item, sourceNodeRunId) => {
    const ancestors = [byRunId.get(sourceNodeRunId)?.nodeId];
    let current = item;
    while (current?.lineage?.length) {
      const link = current.lineage[0];
      ancestors.push(link.nodeId);
      const run = byRunId.get(link.nodeRunId);
      current = run?.outputItemsByPort[link.outputPort]?.find((entry) => entry.itemId === link.itemId);
    }
    return ancestors;
  };
  const outputRuns = result.nodeRuns.filter((run) => run.nodeId === "output");
  assert.deepEqual(outputRuns.map((run) => run.inputItems[0].json.rank).sort((a, b) => a - b), [2, 4]);
  for (const run of outputRuns) {
    assert.deepEqual(trace(run.inputItems[0], run.sourceNodeRunId), ["limit", "sort", "request", "condition", "filter", "split", "prepare", "trigger"]);
  }
});
