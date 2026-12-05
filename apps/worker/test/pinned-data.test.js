import test from "node:test";
import assert from "node:assert/strict";
import { runWorkflow } from "../src/engine.js";
import { runNodeStep } from "../src/nodeStepExecution.js";

const workflow = () => ({
  id: "pinned-data-test",
  nodes: [
    { id: "trigger", type: "manualTrigger", data: { config: { initialItems: [{ live: true }] } } },
    { id: "set", type: "set", data: {
      config: { fields: [{ name: "live", remove: true }] },
      pinnedData: { version: 1, outputItemsByPort: { main: [{ json: { pinned: true } }] }, sourceRunId: "old-run", pinnedAt: "2026-12-04T00:00:00.000Z" },
    } },
    { id: "pass", type: "set", data: { config: { fields: [] } } },
    { id: "output", type: "output", data: { config: {} } },
  ],
  edges: [
    { id: "trigger-set", source: "trigger", target: "set" },
    { id: "set-pass", source: "set", target: "pass" },
    { id: "pass-output", source: "pass", target: "output" },
  ],
});

test("workflow tests replay pinned data while normal engine runs execute the node", async () => {
  const production = await runWorkflow(workflow(), { triggerId: "trigger" });
  assert.deepEqual(production.nodeRuns.at(-1).inputItems[0].json, {});

  const testRun = await runWorkflow(workflow(), { triggerId: "trigger", usePinnedData: true });
  const setRun = testRun.nodeRuns.find((run) => run.nodeId === "set");
  assert.deepEqual(setRun.outputItemsByPort.main.map((item) => item.json), [{ pinned: true }]);
  assert.ok(setRun.outputItemsByPort.main[0].itemId);
  assert.deepEqual(setRun.outputItemsByPort.main[0].lineage, undefined);
  const passRun = testRun.nodeRuns.find((run) => run.nodeId === "pass");
  assert.deepEqual(passRun.outputItemsByPort.main.map((item) => item.json), [{ pinned: true }]);
  assert.equal(passRun.outputItemsByPort.main[0].lineage[0].nodeId, "set");
});

test("changing pinned output invalidates that node and the downstream reuse path", async () => {
  const graph = workflow();
  const first = await runWorkflow(graph, { triggerId: "trigger", usePinnedData: true });
  graph.nodes.find((node) => node.id === "set").data.pinnedData.outputItemsByPort.main[0].json = { pinned: "updated" };
  const second = await runWorkflow(graph, {
    triggerId: "trigger",
    targetNodeId: "output",
    previousRuns: [first],
    usePinnedData: true,
  });
  assert.equal(second.status, "success");
  assert.notEqual(second.nodeRuns.find((run) => run.nodeId === "set").reused, true);
  assert.deepEqual(second.nodeRuns.find((run) => run.nodeId === "pass").outputItemsByPort.main[0].json, { pinned: "updated" });
});

test("single-node test can replay pinned data and produces new item identifiers", async () => {
  const node = workflow().nodes[1];
  const result = await runNodeStep(node, [{ json: { live: true } }], { usePinnedData: true });
  assert.equal(result.status, "success");
  assert.deepEqual(result.outputItemsByPort.main.map((item) => item.json), [{ pinned: true }]);
  assert.ok(result.outputItemsByPort.main[0].itemId);
});

test("pinned IF data preserves every output port and its branch routing", async () => {
  const graph = {
    id: "pinned-if-test",
    nodes: [
      { id: "trigger", type: "manualTrigger", data: { config: { initialItems: [{ live: true }] } } },
      { id: "if", type: "if", data: { config: {}, pinnedData: {
        version: 1,
        outputItemsByPort: {
          true: [{ json: { branch: "pinned-true" } }],
          false: [{ json: { branch: "pinned-false" } }],
        },
      } } },
      { id: "true-output", type: "output", data: { config: {} } },
      { id: "false-output", type: "output", data: { config: {} } },
    ],
    edges: [
      { id: "to-if", source: "trigger", target: "if" },
      { id: "if-true", source: "if", sourceHandle: "true", target: "true-output" },
      { id: "if-false", source: "if", sourceHandle: "false", target: "false-output" },
    ],
  };
  const result = await runWorkflow(graph, { triggerId: "trigger", usePinnedData: true });
  assert.equal(result.status, "success");
  assert.deepEqual(result.nodeRuns.find((run) => run.nodeId === "true-output").inputItems.map((item) => item.json), [{ branch: "pinned-true" }]);
  assert.deepEqual(result.nodeRuns.find((run) => run.nodeId === "false-output").inputItems.map((item) => item.json), [{ branch: "pinned-false" }]);
});

test("invalid or oversized pinned data fails closed", async () => {
  const invalid = workflow();
  invalid.nodes[1].data.pinnedData.outputItemsByPort = { invalid: [{ json: {} }] };
  const invalidRun = await runWorkflow(invalid, { triggerId: "trigger", usePinnedData: true });
  assert.equal(invalidRun.status, "failed");
  assert.match(invalidRun.nodeRuns.find((run) => run.nodeId === "set").error, /不支援的輸出端口/);

  const oversized = workflow();
  oversized.nodes[1].data.pinnedData.outputItemsByPort.main[0].json.payload = "x".repeat(300_000);
  const oversizedRun = await runWorkflow(oversized, { triggerId: "trigger", usePinnedData: true });
  assert.equal(oversizedRun.status, "failed");
  assert.match(oversizedRun.nodeRuns.find((run) => run.nodeId === "set").error, /大小不可超過/);
});

test("pinned data survives workflow JSON round trips and has a workflow-wide size bound", async () => {
  const saved = JSON.parse(JSON.stringify(workflow()));
  assert.equal(saved.nodes[1].data.pinnedData.version, 1);
  assert.deepEqual(saved.nodes[1].data.pinnedData.outputItemsByPort.main[0].json, { pinned: true });

  const oversized = workflow();
  oversized.nodes.push(...["set2", "set3"].map((id) => ({ id, type: "set", data: {
    config: { fields: [] },
    pinnedData: { version: 1, outputItemsByPort: { main: [{ json: { payload: "x".repeat(300_000) } }] } },
  } })));
  await assert.rejects(
    () => runWorkflow(oversized, { triggerId: "trigger", usePinnedData: true }),
    /釘選資料總大小不可超過/,
  );
});
