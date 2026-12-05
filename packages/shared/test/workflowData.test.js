import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_ITEM_LINEAGE_REFERENCES,
  validateItemLinkReference,
  validateWorkflowItem,
  validateWorkflowItems,
} from "../src/workflowData.js";

const reference = {
  workflowId: "workflow-1",
  runId: "run-1",
  nodeRunId: "node-run-1",
  nodeId: "node-1",
  outputPort: "main",
  itemId: "item-1",
};

test("legacy workflow items remain valid without linking metadata", () => {
  assert.equal(validateWorkflowItem({ json: { value: 1 } }), true);
  assert.equal(validateWorkflowItems([{ json: { value: 1 } }]), true);
});

test("workflow item accepts stable identity and direct source references", () => {
  assert.equal(validateItemLinkReference(reference), true);
  assert.equal(validateWorkflowItem({
    json: { value: 2 },
    itemId: "item-2",
    lineage: [reference],
  }), true);
});

test("workflow item rejects malformed or incomplete linking metadata", () => {
  assert.equal(validateWorkflowItem({ json: {}, itemId: "" }), false);
  assert.equal(validateWorkflowItem({ json: {}, lineage: [] }), false);
  assert.equal(validateWorkflowItem({ json: {}, itemId: "item-1", lineage: [
    { ...reference, nodeRunId: undefined },
  ] }), false);
  assert.equal(validateItemLinkReference({ ...reference, outputPort: "x".repeat(129) }), false);
});

test("workflow item bounds direct lineage references", () => {
  assert.equal(MAX_ITEM_LINEAGE_REFERENCES, 64);
  assert.equal(validateWorkflowItem({
    json: {},
    itemId: "item-1",
    lineage: Array.from({ length: MAX_ITEM_LINEAGE_REFERENCES }, (_, index) => ({
      ...reference,
      itemId: `item-${index}`,
    })),
  }), true);
  assert.equal(validateWorkflowItem({
    json: {},
    itemId: "item-1",
    lineage: Array.from({ length: MAX_ITEM_LINEAGE_REFERENCES + 1 }, () => reference),
  }), false);
});

test("workflow item lists retain item count validation", () => {
  assert.equal(validateWorkflowItems([{ json: {} }, { json: {} }], 1), false);
  assert.equal(validateWorkflowItems([{ json: {} }, { json: {}, itemId: "i2" }], 2), true);
});
