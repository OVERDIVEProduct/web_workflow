import test from "node:test";
import assert from "node:assert/strict";
import { validateConditionConfig } from "../../../packages/shared/src/conditionConfig.js";
import { runNodeStep } from "../../worker/src/engine.js";
import { chooseConditionOperator, conditionValidationMessage, emptyOperandHistory, formatFieldExpression, inferFieldType, mapConditionLeft, parseConditionExpression, parseFieldExpression, parseFixedValue, rememberOperand, sampleOperand, travelOperandHistory } from "../src/features/workflow/nodes/shared/conditionInput.ts";
import { newConditionConfig } from "../src/features/workflow/nodes/shared/typedConditionForm.ts";

const literal = value => ({ kind: "literal", value });
const path = (...segments) => ({ kind: "path", segments });
const reference = (segments, types) => ({ segments, types });

test("fixed text requires no JSON quoting and preserves expression-like text literally", () => {
  assert.deepEqual(parseFixedValue("大安區", "string"), literal("大安區"));
  assert.deepEqual(parseFixedValue('"A"', "string"), literal('"A"'));
  assert.deepEqual(parseFixedValue("{{ $json.price }}", "string"), literal("{{ $json.price }}"));
  assert.deepEqual(parseFixedValue("", "string"), literal(""));
});

test("fixed numbers and booleans keep JSON types; incomplete or invalid input stays a draft", () => {
  for (const [text, value] of [["100", 100], ["-1.25", -1.25], ["1e2", 100], ["0", 0]])
    assert.deepEqual(parseFixedValue(text, "number"), literal(value));
  for (const text of ["", "-", "1.", "1e", "Infinity", "0x10", "1e999"])
    assert.equal(parseFixedValue(text, "number").kind, "invalid");
  assert.deepEqual(parseFixedValue("true", "boolean"), literal(true));
  assert.deepEqual(parseFixedValue("false", "boolean"), literal(false));
  assert.equal(parseFixedValue("yes", "boolean").kind, "invalid");
  assert.deepEqual(parseFixedValue("[1,2]", "array"), literal([1, 2]));
  assert.equal(parseFixedValue("{}", "array").kind, "invalid");
  assert.equal(parseFixedValue("[1]", "scalar").kind, "invalid");
  assert.deepEqual(parseFixedValue("null", "scalar"), literal(null));
});

test("display expressions preserve unusual keys and distinguish numeric indices", () => {
  assert.equal(formatFieldExpression(["price"]), "{{ $json.price }}");
  assert.equal(formatFieldExpression(["order.total", 0, "總 金額"]), '{{ $json["order.total"][0]["總 金額"] }}');
  assert.equal(formatFieldExpression(["arr", "0"]), '{{ $json.arr["0"] }}');
  assert.equal(formatFieldExpression([]), "");
});

test("preview reads first input safely and distinguishes missing, null, zero and false", () => {
  const items = [{ json: JSON.parse('{"nested":{"order.total":[0,false,null]},"price":350,"__proto__":{"own":7}}') }];
  for (const [operand, value] of [[path("nested", "order.total", 0), 0], [path("nested", "order.total", 1), false], [path("nested", "order.total", 2), null], [path("missing"), undefined], [path("__proto__", "own"), 7], [path("constructor"), undefined], [{ kind: "expression", value: "{{ $json.price }}" }, 350]])
    assert.deepEqual(sampleOperand(operand, items), { available: true, value });
  assert.equal(sampleOperand({ kind: "expression", value: "{{ $('other').item.json.price }}" }, items).available, false);
  assert.equal(sampleOperand(path("price"), []).available, false);
});

test("new condition maps a numeric field without requiring JSON; existing comparison is preserved", () => {
  const fresh = newConditionConfig();
  assert.match(validateConditionConfig(fresh), /invalid left operand/);
  const mapped = mapConditionLeft(fresh.conditions[0], reference(["price"], ["number"]));
  assert.deepEqual(mapped, { type: "number", operator: "eq", left: path("price"), right: literal(0) });
  assert.equal(validateConditionConfig({ ...fresh, conditions: [mapped] }), null);
  const configured = { type: "dateTime", operator: "after", left: path("created"), right: literal("2026-01-01T00:00:00Z") };
  assert.deepEqual(mapConditionLeft(configured, reference(["updated"], ["string"])), { ...configured, left: path("updated") });
  assert.equal(inferFieldType(["number", "null"]), "number");
  assert.equal(inferFieldType(["number", "string"]), undefined);
});

test("operator selection preserves legacy right values and resets incompatible typed literals", () => {
  const old = { type: "", operator: "gt", left: { kind: "expression", value: "{{$json.price}}" }, right: literal(100) };
  assert.deepEqual(chooseConditionOperator(old, "number", "gt").right, literal(100));
  const typed = chooseConditionOperator(old, "number", "gt");
  assert.deepEqual(chooseConditionOperator(typed, "number", "lte").right, literal(100));
  assert.deepEqual(chooseConditionOperator(typed, "string", "contains").right, literal(""));
  assert.equal(Object.hasOwn(chooseConditionOperator(typed, "number", "exists"), "right"), false);
  assert.match(conditionValidationMessage("Condition 2: invalid left operand"), /條件 2.*左運算元/);
});

test("mapped and typed UI configuration executes real Filter and IF worker paths", async () => {
  const items = [50, 150, 300].map((price, i) => ({ json: { price, name: ["商品 A", "商品 B", "商品 C"][i] } }));
  const base = newConditionConfig();
  const rule = mapConditionLeft(base.conditions[0], reference(["price"], ["number"]));
  const comparison = { ...chooseConditionOperator(rule, "number", "gt"), right: parseFixedValue("100", "number") };
  const config = { ...base, conditions: [comparison] };
  const filter = await runNodeStep({ id: "filter", type: "filter", data: { config } }, items);
  assert.equal(filter.status, "success", filter.error);
  assert.deepEqual(filter.outputItemsByPort, { main: items.slice(1), discarded: items.slice(0, 1) });
  const ifNode = await runNodeStep({ id: "if", type: "if", data: { config } }, items);
  assert.equal(ifNode.status, "success", ifNode.error);
  assert.deepEqual(ifNode.outputItemsByPort, { true: items.slice(1), false: items.slice(0, 1) });
});

test("S5.7 mapped paths remain editable and round-trip special keys safely", () => {
  for (const segments of [["price"], ["items", 0, "price"], ["order.total", "0", "總 金額"], ["quote\"", "back\\slash", "line\nfeed", "}}"], ["__proto__", "constructor"], [0], [""]]) {
    const expression = formatFieldExpression(segments);
    assert.deepEqual(parseFieldExpression(expression), segments);
    assert.deepEqual(parseConditionExpression(expression), path(...segments));
  }
  assert.deepEqual(parseConditionExpression("{{ $json.stock }}"), path("stock"));
  assert.deepEqual(parseConditionExpression('{{ $json["stock.level"] }}'), path("stock.level"));
  const source = { nodeId: "source-node", outputPort: "true" };
  const crossNodeExpression = formatFieldExpression(["order.total", "odd\"key"], source);
  assert.equal(crossNodeExpression, '{{ $node["source-node"].item("true").json["order.total"]["odd\\"key"] }}');
  assert.deepEqual(parseConditionExpression(crossNodeExpression), { kind: "expression", value: crossNodeExpression });
  const mapped = mapConditionLeft({ type: "number", operator: "gt", left: path("price"), right: literal(0) }, {
    segments: ["order.total"], types: ["number"], source,
  });
  assert.deepEqual(mapped.left, { kind: "expression", value: '{{ $node["source-node"].item("true").json["order.total"] }}' });
});

test("S5.7 invalid or cleared expressions stay invalid drafts, not literal text", () => {
  for (const text of ["", "  ", "{{", "{{ $json.price", "{{ $json. }}", "{{ $json.price + 1 }}", "{{ $json[9007199254740992] }}", "{{ $json[-1] }}", '{{ $json["bad\\x"] }}', "{{ $('other').item.json.price }}", "not an expression"]) {
    const operand = parseConditionExpression(text);
    assert.deepEqual(operand, { kind: "invalid", source: "path", text });
    const base = newConditionConfig();
    assert.match(validateConditionConfig({ ...base, conditions: [{ type: "number", operator: "gt", left: operand, right: literal(100) }] }), /invalid left operand/);
    assert.match(validateConditionConfig({ ...base, conditions: [{ type: "number", operator: "gt", left: path("price"), right: operand }] }), /invalid right operand/);
    assert.equal(sampleOperand(operand, [{ json: { price: 150 } }]).available, false);
  }
});

test("S5.7 existing supported root and interpolation expressions remain usable", () => {
  for (const text of ["{{ $json }}", "{{ $run.id }}", "Product {{ $json.name }}", "{{ $json.name }}: {{ $json.price }}"])
    assert.deepEqual(parseConditionExpression(text), { kind: "expression", value: text });
  assert.deepEqual(parseFixedValue("", "string"), literal(""));
  for (const type of ["number", "boolean", "dateTime", "array", "object", "json"])
    assert.equal(parseFixedValue("", type).kind, "invalid");
});

test("S3 accepts safe cross-node selectors while rejecting executable syntax", () => {
  for (const expression of [
    '{{ $node["node-1"].item.json.price }}',
    '{{ $node["node-1"].first().json["order.total"] }}',
    '{{ $node["node-1"].item.json["odd\\"key"] }}',
    '{{ $node["if-node"].all("true").json.price }}',
  ]) assert.deepEqual(parseConditionExpression(expression), { kind: "expression", value: expression });
  for (const expression of [
    '{{ $node["node-1"].item.json.constructor }}',
    '{{ $node["node-1"].item.json.price + 1 }}',
    '{{ $node["node-1"].all().map(item => item.json) }}',
  ]) assert.equal(parseConditionExpression(expression).kind, "invalid");
});

test("S3 expression preview reads only related successful run data", () => {
  const sourceItems = [{ json: { value: 2, 'odd"key': 8 }, itemId: "source-item-1" }, { json: { value: 4, 'odd"key': 9 }, itemId: "source-item-2" }];
  const branchItem = {
    json: { accepted: true }, itemId: "branch-item",
    lineage: [{ workflowId: "wf", runId: "run", nodeRunId: "source-run", nodeId: "source", outputPort: "main", itemId: "source-item-1" }],
  };
  const branchRun = { id: "branch-run", nodeId: "branch", outputItemsByPort: { true: [branchItem], false: [] } };
  const context = {
    items: [branchItem], sourceNodeRunId: branchRun.id,
    nodeRuns: [branchRun, { id: "source-run", nodeId: "source", outputItemsByPort: { main: sourceItems } }],
  };
  assert.deepEqual(sampleOperand({ kind: "expression", value: '{{ $node["source"].item.json.value }}' }, [branchItem], context), { available: true, value: 2 });
  assert.deepEqual(sampleOperand({ kind: "expression", value: '{{ $node["source"].item.json["odd\\"key"] }}' }, [branchItem], context), { available: true, value: 8 });
  assert.deepEqual(sampleOperand({ kind: "expression", value: '{{ $node["source"].all().json.value }}' }, [branchItem], context), { available: true, value: [2, 4] });
  assert.equal(sampleOperand({ kind: "expression", value: '{{ $node["missing"].item.json.value }}' }, [branchItem], context).available, false);
});

test("S5.7 undo and redo restore path, blank draft and edited text without evaluating JS", () => {
  const a = { operand: path("price"), text: "{{ $json.price }}" };
  const b = { operand: parseConditionExpression(""), text: "" };
  const c = { operand: path("stock"), text: "{{$json.stock}}" };
  let history = rememberOperand(emptyOperandHistory(), a);
  history = rememberOperand(history, b);
  let moved = travelOperandHistory(history, c, false);
  assert.deepEqual(moved.edit, b);
  moved = travelOperandHistory(moved.history, b, false);
  assert.deepEqual(moved.edit, a);
  moved = travelOperandHistory(moved.history, a, true);
  assert.deepEqual(moved.edit, b);
  moved = travelOperandHistory(moved.history, b, true);
  assert.deepEqual(moved.edit, c);
  assert.equal(travelOperandHistory(moved.history, c, true), null);
  assert.equal(rememberOperand(history, c).future.length, 0);
});

test("S5.7 edited left and right special-key paths work in real Filter and IF", async () => {
  const items = [{ json: { "price.current": 50, "limit value": 100 } }, { json: { "price.current": 150, "limit value": 100 } }];
  const config = { ...newConditionConfig(), conditions: [{ type: "number", operator: "gt", left: parseConditionExpression('{{ $json["price.current"] }}'), right: parseConditionExpression('{{ $json["limit value"] }}') }] };
  assert.equal(validateConditionConfig(config), null);
  assert.deepEqual(sampleOperand(config.conditions[0].left, items), { available: true, value: 50 });
  for (const [type, yes, no] of [["filter", "main", "discarded"], ["if", "true", "false"]]) {
    const node = { id: type, type, data: { config } };
    const result = await runNodeStep(node, items);
    assert.equal(result.status, "success", result.error);
    assert.deepEqual(result.outputItemsByPort, { [yes]: items.slice(1), [no]: items.slice(0, 1) });
    const cleared = { ...config, conditions: [{ ...config.conditions[0], right: parseConditionExpression("") }] };
    const rejected = await runNodeStep({ ...node, data: { config: cleared } }, items);
    assert.equal(rejected.status, "failed");
    assert.match(rejected.error, /invalid right operand/);
  }
});


test('condition validation messages translate known forms without changing unknown errors', () => {
  const cases = ['invalid type', 'invalid operator', 'invalid left operand', 'invalid right operand', 'unexpected right operand'];
  for (const reason of cases) {
    const raw = `Condition 3: ${reason}`;
    assert.match(conditionValidationMessage(raw, 'zh-TW'), /^條件 3：/);
    assert.equal(conditionValidationMessage(raw, 'en'), raw);
  }
  const unknown = 'Condition 3: API replied with user data';
  assert.equal(conditionValidationMessage(unknown, 'zh-TW'), unknown);
});
