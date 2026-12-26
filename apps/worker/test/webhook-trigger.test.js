import assert from "node:assert/strict";
import test from "node:test";
import { runNodeStep, runWorkflow, validateGraph } from "../src/engine.js";
import { createPinnedData } from "../../../packages/shared/src/pinnedData.js";

const webhook = { method: "POST" };
const start = (type, config) => ({ id: "start", type, data: { config } });
const graph = node => ({
  id: "events",
  nodes: [node, { id: "out", type: "output" }],
  edges: [{ id: "edge", source: "start", target: "out" }],
});

test("manual and Webhook triggers are mutually exclusive, selected explicitly and reject inbound connections", () => {
  const triggers = [start("manualTrigger", {}), start("webhookTrigger", webhook)];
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

test("manual execution previews a sample event without opening an endpoint", async () => {
  for (const method of ["GET", "POST"]) {
    const node = start("webhookTrigger", { method });
    const step = await runNodeStep(node);
    const run = await runWorkflow(graph(node), { triggerId: "start" });
    assert.equal(run.status, "success", run.error);
    for (const result of [step, run.nodeRuns[0]]) {
      assert.equal(result.status, "success", result.error);
      assert.equal(result.outputItemsByPort.main.length, 1);
      const event = result.outputItemsByPort.main[0].json;
      assert.ok(Number.isFinite(Date.parse(event.receivedAt)));
      assert.deepEqual(event, { method, body: method === "GET" ? null : {}, query: {}, headers: {}, receivedAt: event.receivedAt });
    }
  }
});

test("real events own their data, ignore pins and avoid stale cached input on targeted re-runs", async () => {
  for (const method of ["GET", "POST"]) {
    const node = start("webhookTrigger", { method });
    node.data.pinnedData = createPinnedData({ main: [{ json: { stale: true } }] }, "old");
    const flow = graph(node);
    const options = { triggerId: node.id, usePinnedData: true };
    const data = { method, body: method === "POST" ? { station: "A" } : null, query: { filter: ["1", "2"] }, headers: {} };
    const expected = structuredClone(data);
    const pending = runWorkflow(flow, { ...options, triggerData: data });
    data.query.filter[0] = "B";
    const first = await pending;
    assert.equal(first.status, "success", first.error);
    const [source, output] = first.nodeRuns;
    assert.equal(source.usedPinnedData, undefined);
    assert.deepEqual(source.outputItemsByPort.main[0].lineage, []);
    assert.deepEqual(output.inputItems.map(item => item.json), [expected]);
    assert.deepEqual(first.snapshot, flow);
    const second = await runWorkflow(flow, { ...options, triggerData: data, targetNodeId: "out", previousRuns: [first] });
    assert.equal(second.nodeRuns[0].reused, undefined);
    assert.deepEqual(second.nodeRuns[1].inputItems.map(item => item.json), [data]);
    const step = await runNodeStep(node, [], { triggerData: data, usePinnedData: true });
    assert.equal(step.usedPinnedData, undefined);
    assert.deepEqual(step.outputItemsByPort.main, [{ json: data }]);
  }
});

test("invalid event config and malformed runtime data cannot reach downstream nodes", async () => {
  for (const method of ["DELETE", "PUT", "PATCH", "get", undefined]) {
    const node = start("webhookTrigger", { method });
    assert.ok(validateGraph(graph(node), "start").length);
    assert.equal((await runNodeStep(node)).status, "failed");
  }
  for (const triggerData of [null, "bad", 3, [], [{}], {}, { method: "GET" }]) {
    const run = await runWorkflow(graph(start("webhookTrigger", webhook)), { triggerId: "start", triggerData });
    assert.equal(run.status, "failed");
    assert.equal(run.nodeRuns.length, 1);
  }
});
