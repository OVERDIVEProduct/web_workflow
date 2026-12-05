import assert from "node:assert/strict";
import test from "node:test";
import { validateConditionConfig } from "../../../packages/shared/src/conditionConfig.js";
import { runNodeStep, runWorkflow } from "../src/engine.js";

const node = (id, type, config) => ({ id, type, data: { config } });
const items = (...values) => values.map((value) => ({ json: { value } }));
const left = { kind: "path", segments: ["order.total", 0, "金額"] };
const literal = (value) => ({ kind: "literal", value });
const typed = (condition) => ({
  conditionVersion: 2,
  combine: "and",
  typeValidation: "strict",
  ignoreCase: false,
  conditions: [condition],
});

test("V3.2 contract accepts each comparison type and JSON round trips", () => {
  const rules = [
    { type: "string", operator: "contains", left, right: literal("{{ literal }}") },
    { type: "number", operator: "gte", left, right: literal(100) },
    { type: "dateTime", operator: "before", left, right: literal("2026-12-02T00:00:00Z") },
    { type: "boolean", operator: "isFalse", left },
    { type: "array", operator: "lengthEq", left, right: literal(2) },
    { type: "object", operator: "notEmpty", left: { kind: "expression", value: "{{$json}}" } },
  ];
  for (const rule of rules) {
    const settings = JSON.parse(JSON.stringify(typed(rule)));
    assert.equal(validateConditionConfig(settings), null);
  }
});

test("V3.2 contract rejects invalid versions, modes, and operand shapes", () => {
  const rule = { type: "number", operator: "eq", left, right: literal(1) };
  for (const patch of [
    { conditionVersion: 3 },
    { combine: "xor" },
    { typeValidation: "automatic" },
    { ignoreCase: "false" },
    { conditions: [] },
  ]) {
    assert.notEqual(validateConditionConfig({ ...typed(rule), ...patch }), null);
  }
  for (const patch of [
    { type: "constructor" },
    { operator: "toString" },
    { operator: "empty" },
    { right: undefined },
    { left: { kind: "path", segments: ["value", -1] } },
    { left: { kind: "expression", value: " " } },
  ]) {
    assert.notEqual(validateConditionConfig(typed({ ...rule, ...patch })), null);
  }
});

test("legacy Filter and IF retain defaults and empty-array fallback", async () => {
  const input = [...items(null, "", [], {}, 0, false, "4", 2), { json: {} }];
  const cases = [
    [undefined, input.slice(2, 8), [input[0], input[1], input[8]]],
    [{ conditions: [], field: "value", operator: "gt", value: 2 }, [input[6]],
      input.filter((_, index) => index !== 6)],
  ];
  for (const [config, kept, dropped] of cases) {
    for (const [type, ports] of [
      ["filter", { main: kept, discarded: dropped }],
      ["if", { true: kept, false: dropped }],
    ]) {
      if (config) assert.equal(validateConditionConfig(config), null);
      const result = await runNodeStep(node("condition", type, config), input);
      assert.equal(result.status, "success");
      assert.deepEqual(result.outputItemsByPort, ports);
    }
  }
});

test("legacy short circuit and unary RHS error retain their ordering", async () => {
  const invalid = { field: "value", operator: "empty", value: "{{$unsupported}}" };
  for (const type of ["filter", "if"]) {
    const config = {
      combine: "or",
      conditions: [{ field: "value", operator: "eq", value: 1 }, invalid],
    };
    assert.equal((await runNodeStep(node("condition", type, config), items(1))).status, "success");
    const result = await runNodeStep(node("condition", type, config), items(0));
    assert.equal(result.status, "failed");
    assert.equal(result.error, "Unsupported expression: $unsupported");
    assert.deepEqual(result.outputItemsByPort, {});
  }
});

test("legacy workflow JSON retains nested paths, RHS expressions and branch order", async () => {
  const initialItems = [
    { order: { lines: [{ price: "3" }] }, minimum: 2, tag: "fixed" },
    { order: { lines: [{ price: 1 }] }, minimum: 2, tag: "fixed" },
    { order: { lines: [{ price: 4 }] }, minimum: 2, tag: "other" },
  ];
  const graph = JSON.parse(JSON.stringify({
    id: "legacy",
    nodes: [
      node("trigger", "manualTrigger", { initialItems }),
      node("filter", "filter", {
        conditions: [{ field: "{{$json.order.lines[0].price}}", operator: "gt", value: "{{$json.minimum}}" }],
      }),
      node("if", "if", { field: "$json.tag", operator: "eq", value: "{{$run.id}}" }),
    ],
    edges: [
      { id: "first", source: "trigger", target: "filter" },
      { id: "second", source: "filter", target: "if" },
    ],
  }));
  const result = await runWorkflow(graph, { triggerId: "trigger", runId: "fixed" });
  assert.equal(result.status, "success");
  assert.deepEqual(result.nodeRuns.map((entry) => entry.nodeId), ["trigger", "filter", "if"]);
  const [triggerRun, filterRun, ifRun] = result.nodeRuns;
  const triggerItems = triggerRun.outputItemsByPort.main;
  assert.deepEqual(filterRun.outputItemsByPort.main.map((entry) => entry.json), [initialItems[0], initialItems[2]]);
  assert.deepEqual(filterRun.outputItemsByPort.discarded.map((entry) => entry.json), [initialItems[1]]);
  assert.deepEqual(ifRun.outputItemsByPort.true.map((entry) => entry.json), [initialItems[0]]);
  assert.deepEqual(ifRun.outputItemsByPort.false.map((entry) => entry.json), [initialItems[2]]);
  assert.deepEqual(filterRun.outputItemsByPort.main.map((entry) => entry.lineage[0].itemId),
    [triggerItems[0].itemId, triggerItems[2].itemId]);
  assert.deepEqual(filterRun.outputItemsByPort.discarded.map((entry) => entry.lineage[0].itemId),
    [triggerItems[1].itemId]);
  assert.deepEqual(ifRun.outputItemsByPort.true.map((entry) => entry.lineage[0].itemId),
    [filterRun.outputItemsByPort.main[0].itemId]);
  assert.deepEqual(ifRun.outputItemsByPort.false.map((entry) => entry.lineage[0].itemId),
    [filterRun.outputItemsByPort.main[1].itemId]);
  assert.deepEqual(result.snapshot, graph);
});
