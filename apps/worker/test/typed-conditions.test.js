import assert from "node:assert/strict";
import test from "node:test";
import { runNodeStep, runWorkflow } from "../src/engine.js";

const path = (...segments) => ({ kind: "path", segments });
const literal = (value) => ({ kind: "literal", value });
const expression = (value) => ({ kind: "expression", value });
const rule = (type, operator, right) => ({
  type, operator, left: path("value"), ...(right === undefined ? {} : { right: literal(right) }),
});
const config = (conditions, options = {}) => ({
  conditionVersion: 2, combine: "and", typeValidation: "strict", ignoreCase: false,
  conditions, ...options,
});
const node = (id, type, config) => ({ id, type, data: { config } });
const step = (settings, values, type = "filter") => runNodeStep(
  node("typed", type, settings), values, { runId: "fixed" },
);
const item = (value) => ({ json: { value } });

test("typed comparisons cover string, number, date, boolean and array operators", async () => {
  for (const [type, value, right, passing, failing] of [
    ["string", "abc", "abc", ["eq","contains","startsWith","endsWith"], ["ne","notContains","notStartsWith","notEndsWith"]],
    ["number", 5, 5, ["eq","gte","lte"], ["ne","gt","lt"]],
    ["dateTime", "2024-02-29T12:00:00+08:00", "2024-02-29T04:00:00Z", ["eq","beforeOrEqual","afterOrEqual"], ["ne","before","after"]],
    ["boolean", false, undefined, ["isFalse"], ["isTrue"]],
    ["boolean", true, true, ["eq"], ["ne"]],
    ["array", [1, 2], 2, ["contains","lengthEq","lengthGte","lengthLte"],
      ["notContains","lengthNe","lengthGt","lengthLt"]],
    ["array", [1], "1", ["notContains"], ["contains"]],
  ]) {
    for (const operator of [...passing, ...failing]) {
      const valueItem = item(value);
      const result = await step(config([rule(type, operator, right)]), [valueItem]);
      assert.equal(result.status, "success", result.error);
      assert.deepEqual(result.outputItemsByPort.main, passing.includes(operator) ? [valueItem] : [],
        `${type} ${operator}`);
    }
  }
});

test("typed presence, emptiness and negated comparisons distinguish missing and empty data", async () => {
  for (const [type, value, empty] of [
    ["number", null, true], ["number", 0, false], ["boolean", false, false],
    ["string", "", true], ["string", " ", false], ["array", [], true], ["object", {}, true],
    ["array", [null], false], ["object", { a: null }, false],
    ["dateTime", "2000-02-29T00:00Z", false],
  ]) {
    for (const [operator, passes] of [
      ["exists", value !== null], ["notExists", value === null],
      ["empty", empty], ["notEmpty", !empty],
    ]) {
      const result = await step(config([rule(type, operator)]), [item(value)]);
      assert.equal(result.status, "success", result.error);
      assert.equal(result.outputItemsByPort.main.length, Number(passes));
    }
  }
  for (const condition of [rule("boolean", "isFalse"), rule("number", "ne", 1),
    rule("string", "notContains", "x"), rule("array", "notContains", 1)]) {
    const result = await step(config([condition]), [{ json: {} }, item(null)], "if");
    assert.deepEqual(result.outputItemsByPort, { true: [], false: [{ json: {} }, item(null)] });
  }
});

test("typed loose conversion is bounded and preserves original data", async () => {
  for (const [type, operator, value, right] of [
    ["number", "eq", " +4.2e1 ", 42], ["boolean", "isFalse", " False ", undefined],
    ["boolean", "isTrue", 1, undefined], ["string", "eq", true, "true"],
    ["dateTime", "eq", 0, "1970-01-01T00:00:00Z"],
    ["array", "contains", '["ALPHA"]', "alpha"], ["object", "empty", "{}", undefined],
    ["number", "empty", "  ", undefined],
  ]) {
    const input = item(value);
    const result = await step(config([rule(type, operator, right)], {
      typeValidation: "loose", ignoreCase: true,
    }), [input]);
    assert.equal(result.status, "success", result.error);
    assert.deepEqual(result.outputItemsByPort.main, [input]);
  }
  for (const [type, operator, value, right, mode] of [
    ["number", "eq", "42", 42, "strict"], ["number", "eq", "", 0, "loose"],
    ["number", "eq", "0x2a", 42, "loose"], ["number", "eq", "1e999", 0, "loose"],
    ["boolean", "isTrue", "yes", undefined, "loose"],
    ["dateTime", "eq", "2023-02-29T00:00:00Z", "2023-03-01T00:00Z", "strict"],
    ["dateTime", "notEmpty", "2024-01-01T00:00", undefined, "strict"],
    ["object", "empty", "[]", undefined, "loose"],
  ]) {
    const result = await step(config([rule(type, operator, right)], {
      typeValidation: mode,
    }), [item(value)]);
    assert.equal(result.status, "failed");
    assert.match(result.error, /Item 1, condition 1, left \(expected /);
  }
});

test("typed short circuit, structural validation and error indices", async () => {
  const invalid = { ...rule("number", "eq", 1), right: expression("{{$unsupported}}") };
  const passing = rule("number", "eq", 1);
  const skipped = await step(config([passing, invalid], { combine: "or" }), [item(1)], "if");
  assert.deepEqual(skipped.outputItemsByPort.true, [item(1)]);
  const fail = await step(config([passing, invalid], { combine: "or" }), [item(1), item(2)], "if");
  assert.equal(fail.status, "failed");
  assert.match(fail.error, /Item 2, condition 2, right \(expected number\): Unsupported expression/);
  assert.deepEqual(fail.outputItemsByPort, {});
  const and = await step(config([passing, invalid]), [item(2)]);
  assert.deepEqual(and.outputItemsByPort.discarded, [item(2)]);
  const malformed = await step(config([passing, { ...invalid, operator: "regex" }]), []);
  assert.equal(malformed.error, "Condition 2: invalid operator");
  const version = await step(config([passing], { conditionVersion: 3 }), []);
  assert.equal(version.error, "Unsupported condition version");
  const length = await step(config([rule("array", "lengthEq", -1)]), [item([])]);
  assert.match(length.error, /right \(expected number\): array length must be a nonnegative integer/);
});

test("typed operands preserve literal keys, expression types, and per-item workflow routing", async () => {
  const input = [
    { "order.total": [{ 金額: 7 }], threshold: 5, tag: "id-fixed", literal: "{{ text }}" },
    { "order.total": [{ 金額: 4 }], threshold: 5, tag: "id-fixed", literal: "{{ text }}" },
    { "order.total": [{ 金額: 8 }], threshold: 5, tag: "other", literal: "{{ text }}" },
  ];
  const graph = {
    id: "typed",
    nodes: [
      node("t", "manualTrigger", { initialItems: input }),
      node("f", "filter", config([
        { type: "number", operator: "gt", left: path("order.total", 0, "金額"), right: expression("{{$json.threshold}}") },
        { type: "string", operator: "eq", left: path("literal"), right: literal("{{ text }}") },
        { type: "object", operator: "notExists", left: path("constructor") },
      ])),
      node("i", "if", config([
        { type: "string", operator: "eq", left: path("tag"), right: expression("id-{{$run.id}}") },
      ])),
    ],
    edges: [
      { id: "first", source: "t", target: "f" },
      { id: "second", source: "f", target: "i" },
    ],
  };
  const result = await runWorkflow(graph, { triggerId: "t", runId: "fixed" });
  assert.equal(result.status, "success", result.error);
  assert.deepEqual(result.nodeRuns.map((entry) => entry.nodeId), ["t", "f", "i"]);
  const [triggerRun, filterRun, ifRun] = result.nodeRuns;
  const triggerItems = triggerRun.outputItemsByPort.main;
  assert.deepEqual(filterRun.outputItemsByPort.main.map((entry) => entry.json), [input[0], input[2]]);
  assert.deepEqual(filterRun.outputItemsByPort.discarded.map((entry) => entry.json), [input[1]]);
  assert.deepEqual(ifRun.outputItemsByPort.true.map((entry) => entry.json), [input[0]]);
  assert.deepEqual(ifRun.outputItemsByPort.false.map((entry) => entry.json), [input[2]]);
  assert.deepEqual(filterRun.outputItemsByPort.main.map((entry) => entry.lineage[0].itemId),
    [triggerItems[0].itemId, triggerItems[2].itemId]);
  assert.deepEqual(filterRun.outputItemsByPort.discarded.map((entry) => entry.lineage[0].itemId),
    [triggerItems[1].itemId]);
  assert.deepEqual(ifRun.outputItemsByPort.true.map((entry) => entry.lineage[0].itemId),
    [filterRun.outputItemsByPort.main[0].itemId]);
  assert.deepEqual(ifRun.outputItemsByPort.false.map((entry) => entry.lineage[0].itemId),
    [filterRun.outputItemsByPort.main[1].itemId]);
});
