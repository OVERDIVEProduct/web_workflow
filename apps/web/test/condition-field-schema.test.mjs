import test from "node:test";
import assert from "node:assert/strict";
import { buildSchema } from "../src/features/workflow/components/data-viewer/dataViewerUtils.ts";
import { canDropInputField, INPUT_FIELD_MIME, resolveInputFieldDrop } from "../src/features/workflow/nodes/shared/inputFieldDrag.ts";

test("condition field schema gives array rows explicit, scoped numeric indices", () => {
  const values = [
    { "order.total": [{ "總 金額": 7 }, { "總 金額": "8" }] },
    { "order.total": [{ "總 金額": "9" }] },
  ];
  const [field] = buildSchema(values, 0, true);
  assert.equal(field.name, "order.total");
  assert.equal(field.index, undefined);
  assert.deepEqual(field.children.map(({ name, index }) => [name, index]), [["[0]", 0], ["[1]", 1]]);
  assert.equal(field.children[0].children[0].name, "總 金額");
  assert.deepEqual(field.children[0].children[0].types, ["number", "string"]);
  assert.deepEqual(field.children[1].children[0].types, ["string"]);
  assert.equal(buildSchema(values)[0].children[0].name, "[]");
});

test("condition schema distinguishes a literal bracket key from an array index", () => {
  const [root] = buildSchema([{ a: [1] }, { a: { "[0]": "key" } }], 0, true);
  assert.deepEqual(root.children.map(({ name, index, example }) => [name, index, example]),
    [["[0]", 0, 1], ["[0]", undefined, "key"]]);
});

test("native condition drop rejects external data, cancelled drags and changed input scopes", () => {
  const scope = {};
  const field = { segments: ["order.total", 0, "總 金額"], types: ["number"] };
  const active = { scope, field, token: "1" };
  assert.equal(canDropInputField(active, scope, [INPUT_FIELD_MIME]), true);
  assert.equal(canDropInputField(active, scope, ["text/plain"]), false);
  assert.equal(canDropInputField(active, {}, [INPUT_FIELD_MIME]), false);
  assert.deepEqual(resolveInputFieldDrop(active, scope, "1"), field);
  assert.equal(resolveInputFieldDrop(active, {}, "1"), null);
  assert.equal(resolveInputFieldDrop(active, scope, ""), null);
  assert.equal(resolveInputFieldDrop(active, scope, "2"), null);
  assert.equal(resolveInputFieldDrop(null, scope, "1"), null);
});
