import assert from "node:assert/strict";
import test from "node:test";
import { runNodeStep, runWorkflow, validateGraph } from "../src/engine.js";
import { createPinnedData } from "../../../packages/shared/src/pinnedData.js";

const hourly = { frequency: "hours", interval: 1, timeZone: "Asia/Taipei" };
const start = (config = hourly) => ({ id: "start", type: "scheduleTrigger", data: { config } });
const graph = node => ({
  id: "scheduled",
  nodes: [node, { id: "out", type: "output" }],
  edges: [{ id: "edge", source: "start", target: "out" }],
});

test("manual and scheduled starts are mutually exclusive, explicitly selected and reject inputs", () => {
  const triggers = [start(), { id: "start", type: "manualTrigger" }];
  for (const initial of triggers) {
    const flow = graph(initial);
    assert.deepEqual(validateGraph(flow, "start"), []);
    assert.match(validateGraph(flow, "out").join(), /valid trigger/i);
    for (const another of triggers) {
      const nodes = [...flow.nodes, { ...another, id: "other" }];
      assert.match(validateGraph({ ...flow, nodes }, "start").join(), /only one/i);
    }
    flow.nodes.push({ id: "a", type: "set" });
    flow.edges.push({ id: "bad", source: "a", target: "start" });
    assert.match(validateGraph(flow, "start").join(), /direction/);
  }
});

test("previewing one step or the full flow samples the event without reusing a pinned timestamp", async () => {
  const node = start();
  node.data.pinnedData = createPinnedData({ main: [{ json: { stale: true } }] }, "old");
  const step = await runNodeStep(node, [], { usePinnedData: true });
  const run = await runWorkflow(graph(node), { triggerId: "start", usePinnedData: true });
  assert.equal(run.status, "success", run.error);
  for (const result of [step, run.nodeRuns[0]]) {
    assert.equal(result.status, "success", result.error);
    assert.equal(result.usedPinnedData, undefined);
    assert.equal(result.outputItemsByPort.main.length, 1);
    const event = result.outputItemsByPort.main[0].json;
    assert.ok(Number.isFinite(Date.parse(event.scheduledAt)));
    assert.deepEqual(event, { scheduledAt: event.scheduledAt, timeZone: hourly.timeZone });
  }
});

test("schedule events own their timestamp and cannot reuse a previous target run", async () => {
  const flow = graph(start());
  const data = { scheduledAt: "2026-08-01T00:00:00.000Z", timeZone: hourly.timeZone };
  const expected = structuredClone(data);
  const pending = runWorkflow(flow, { triggerId: "start", triggerData: data });
  data.scheduledAt = "2026-08-01T01:00:00.000Z";
  const first = await pending;
  assert.equal(first.status, "success", first.error);
  assert.deepEqual(first.nodeRuns[0].outputItemsByPort.main[0].lineage, []);
  assert.deepEqual(first.nodeRuns[1].inputItems.map(item => item.json), [expected]);
  assert.deepEqual(first.snapshot, flow);
  const second = await runWorkflow(flow, {
    triggerId: "start", triggerData: data, targetNodeId: "out", previousRuns: [first],
  });
  assert.equal(second.nodeRuns[0].reused, undefined);
  assert.deepEqual(second.nodeRuns[1].inputItems.map(item => item.json), [data]);
});

test("real ticks bypass downstream test pins while a manual preview can still use them", async () => {
  const flow = graph(start());
  const pin = createPinnedData({ main: [{ json: { stale: true } }] }, "old");
  flow.nodes.push({ id: "set", type: "set", data: { config: { fields: [] }, pinnedData: pin } });
  flow.edges[0].target = "set";
  flow.edges.push({ id: "tail", source: "set", target: "out" });
  const options = { triggerId: "start", usePinnedData: true };
  const preview = await runWorkflow(flow, options);
  assert.equal(preview.nodeRuns[1].usedPinnedData, true);
  const triggerData = { scheduledAt: "2026-08-01T00:00:00Z", timeZone: hourly.timeZone };
  const live = await runWorkflow(flow, { ...options, triggerData });
  assert.equal(live.status, "success", live.error);
  assert.equal(live.usePinnedData, false);
  assert.equal(live.nodeRuns[1].usedPinnedData, undefined);
  assert.deepEqual(live.nodeRuns[2].inputItems[0].json, triggerData);
});

test("invalid schedule config, timestamps and zone mismatches cannot reach downstream nodes", async () => {
  const invalid = start({ ...hourly, interval: 0 });
  assert.ok(validateGraph(graph(invalid), "start").length);
  assert.equal((await runNodeStep(invalid)).status, "failed");
  for (const triggerData of [
    null, "bad", 3, [], [{}], {}, { timeZone: hourly.timeZone, scheduledAt: "not-a-date" },
    { timeZone: "UTC", scheduledAt: "2026-08-01T00:00:00Z" },
  ]) {
    const run = await runWorkflow(graph(start()), { triggerId: "start", triggerData });
    assert.equal(run.status, "failed");
    assert.equal(run.nodeRuns.length, 1);
  }
});
