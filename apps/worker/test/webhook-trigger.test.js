import assert from "node:assert/strict";
import test from "node:test";
import { runNodeStep, runWorkflow, validateGraph } from "../src/engine.js";
import { createPinnedData } from "../../../packages/shared/src/pinnedData.js";
import { retryDelay } from "../src/nodes/httpRequest/webhookRetry.js";

const webhook = { method: "POST" };
const start = (type, config) => ({ id: "start", type, data: { config } });
const graph = node => ({
  id: "events",
  nodes: [node, { id: "out", type: "output" }],
  edges: [{ id: "edge", source: "start", target: "out" }],
});

const schedule = { frequency: "hours", interval: 1, timeZone: "Asia/Taipei" };

test("manual, Webhook and schedule triggers are mutually exclusive and reject inbound connections", () => {
  const triggers = [start("manualTrigger", {}), start("webhookTrigger", webhook), start("scheduleTrigger", schedule)];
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

function httpFlow(method = "GET", timeout = 5000, trigger = start("webhookTrigger", webhook)) {
  const flow = graph(trigger);
  flow.nodes.push({ id: "read", type: "httpRequest",
    data: { config: { url: "https://httpbin.org/test-only", method, timeout } } });
  flow.edges[0].target = "read";
  flow.edges.push({ id: "result", source: "read", target: "out" });
  return flow;
}
const received = { triggerId: "start", triggerData: { method: "POST", body: {} } };

test("Webhook reads back off for bounded transient failures without rerunning the workflow", async () => {
  assert.equal(retryDelay(0), 250);
  assert.equal(retryDelay(1), 500);
  assert.equal(retryDelay(2), null);
  assert.equal(retryDelay(0, "1.5"), 1500);
  assert.equal(retryDelay(0, "3"), null);
  assert.equal(retryDelay(0, "bad"), null);
  assert.equal(retryDelay(0, "Mon, 11 Oct 2021 10:00:00 GMT"), 250);
  let calls = 0;
  const signals = new Set();
  const result = await runWorkflow(httpFlow(), { ...received, fetchImpl: async (url, options) => {
    signals.add(options.signal);
    calls++;
    if (calls === 1) throw Object.assign(Error("reset"), { code: "ECONNRESET" });
    if (calls === 2) return new Response(null, { status: 503 });
    return Response.json({ count: 1 });
  } });
  assert.equal(calls, 3);
  assert.equal(signals.size, 1);
  assert.equal(result.status, "success", result.error);
  assert.deepEqual(result.nodeRuns.map(node => node.nodeId), ["start", "read", "out"]);
  assert.deepEqual(result.nodeRuns[2].inputItems[0].json, { count: 1 });
});

test("retry never extends HTTP timeout, repeats unsafe writes, handles manual requests or retries permanent errors", async () => {
  for (const [flow, options, status, after] of [
    [httpFlow("POST"), received, 503], [httpFlow("PUT"), received, 429],
    [httpFlow(), received, 400], [httpFlow(), received, 429, "60"],
    [httpFlow(), { triggerId: "start" }, 502],
    [httpFlow("GET", 5000, start("manualTrigger", {})), { triggerId: "start" }, 504],
    [httpFlow("GET", 5000, start("scheduleTrigger", schedule)), {
      triggerId: "start", triggerData: { scheduledAt: "2026-01-01T00:00:00Z", timeZone: schedule.timeZone },
    }, 503],
    [httpFlow("GET", 1000), received, 429, "2"],
  ]) {
    let calls = 0;
    const result = await runWorkflow(flow, { ...options, fetchImpl: async () => {
      calls++;
      return new Response(null, { status, headers: after ? { "Retry-After": after } : {} });
    } });
    assert.equal(calls, 1);
    assert.equal(result.status, "failed");
    if (after === "2") assert.match(result.error, /timed out/);
  }
});

test("a cancelled Webhook HEAD stops before the next read", async () => {
  const controller = new AbortController();
  let calls = 0;
  const result = await runWorkflow(httpFlow("HEAD"), { ...received, signal: controller.signal, fetchImpl: async () => {
    calls++;
    setTimeout(() => controller.abort(), 10);
    return new Response(null, { status: 429 });
  } });
  assert.equal(result.status, "cancelled");
  assert.equal(calls, 1);
});
