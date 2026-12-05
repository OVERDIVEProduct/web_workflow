import test from "node:test";
import assert from "node:assert/strict";
import { executeSplitOut } from "../src/nodes/splitOut/execute.js";
import { runWorkflow } from "../src/engine.js";

test("Split Out emits one item per array value and replaces the nested field while retaining other data", () => {
  const input = [{ itemId: "parent-1", json: { orderId: "a", order: { lines: [{ sku: "x" }, { sku: "y" }] } } }];
  const result = executeSplitOut({ fieldPath: "order.lines" }, input);
  assert.deepEqual(result.main.map((item) => item.json), [
    { orderId: "a", order: { lines: { sku: "x" } } },
    { orderId: "a", order: { lines: { sku: "y" } } },
  ]);
  assert.deepEqual(input[0].json.order.lines, [{ sku: "x" }, { sku: "y" }]);
});

test("Split Out handles empty arrays, primitive values and excluding sibling fields", () => {
  assert.deepEqual(executeSplitOut({ fieldPath: "items" }, [{ json: { items: [] } }]).main, []);
  assert.deepEqual(executeSplitOut({ fieldPath: "items", includeOtherFields: false }, [
    { json: { items: ["a", 2, null, { value: "object" }] } },
  ]).main.map((item) => item.json), [
    { value: "a" }, { value: 2 }, { value: null }, { value: "object" },
  ]);
});

test("Split Out rejects missing, non-array and unsafe field paths", () => {
  assert.throws(() => executeSplitOut({ fieldPath: "items" }, [{ json: { items: "not an array" } }]), /不是陣列/);
  assert.throws(() => executeSplitOut({ fieldPath: "missing" }, [{ json: {} }]), /不是陣列/);
  assert.throws(() => executeSplitOut({ fieldPath: "items.__proto__.polluted" }, []), /欄位路徑無效/);
});

test("Split Out enforces the output cap", () => {
  assert.throws(() => executeSplitOut({ fieldPath: "items" }, [{ json: { items: [1, 2, 3] } }], 2), /輸出超過 2 筆/);
});

test("Split Out integrates through the registry and retains one-to-many item lineage", async () => {
  const workflow = {
    id: "split-out-integration",
    nodes: [
      { id: "trigger", type: "manualTrigger", data: { config: { initialItems: [
        { group: "a", values: [{ n: 1 }, { n: 2 }] },
        { group: "b", values: [{ n: 3 }] },
      ] } } },
      { id: "split", type: "splitOut", data: { config: { fieldPath: "values" } } },
      { id: "output", type: "output", data: { config: {} } },
    ],
    edges: [
      { id: "e1", source: "trigger", target: "split" },
      { id: "e2", source: "split", target: "output" },
    ],
  };
  const result = await runWorkflow(workflow, { triggerId: "trigger" });
  assert.equal(result.status, "success");
  const split = result.nodeRuns.find((run) => run.nodeId === "split");
  const output = result.nodeRuns.find((run) => run.nodeId === "output");
  assert.deepEqual(split.outputItemsByPort.main.map((item) => item.json), [
    { group: "a", values: { n: 1 } },
    { group: "a", values: { n: 2 } },
    { group: "b", values: { n: 3 } },
  ]);
  assert.equal(new Set(split.outputItemsByPort.main.map((item) => item.itemId)).size, 3);
  assert.deepEqual(split.outputItemsByPort.main.map((item) => item.lineage[0].itemId), [
    split.inputItems[0].itemId,
    split.inputItems[0].itemId,
    split.inputItems[1].itemId,
  ]);
  assert.equal(output.inputItems.length, 3);
});
