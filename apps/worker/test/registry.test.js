import test from "node:test";
import assert from "node:assert/strict";
import { nodeKinds, nodeRegistry } from "../src/nodes/registry.js";

test("node registry contains the eight workflow executors and port contracts", () => {
  assert.deepEqual(nodeKinds, [
    "manualTrigger",
    "httpRequest",
    "filter",
    "if",
    "set",
    "sort",
    "limit",
    "output",
  ]);
  for (const kind of nodeKinds) {
    const definition = nodeRegistry[kind];
    assert.equal(typeof definition.execute, "function", `${kind} executor`);
    assert.equal(typeof definition.invoke, "function", `${kind} invocation adapter`);
    assert.ok(Array.isArray(definition.inputHandles), `${kind} inputs`);
    assert.ok(Array.isArray(definition.outputHandles), `${kind} outputs`);
  }
  assert.deepEqual(nodeRegistry.manualTrigger.inputHandles, []);
  assert.deepEqual(nodeRegistry.if.outputHandles, ["true", "false"]);
  assert.deepEqual(nodeRegistry.filter.outputHandles, ["main", "discarded"]);
  assert.deepEqual(nodeRegistry.output.outputHandles, []);
});
