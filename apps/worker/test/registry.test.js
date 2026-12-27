import test from "node:test";
import assert from "node:assert/strict";
import { nodeKinds, nodeRegistry } from "../src/nodes/registry.js";

test("node registry contains all workflow executors and port contracts", () => {
  assert.deepEqual(nodeKinds, [
    "manualTrigger",
    "httpRequest",
    "filter",
    "if",
    "set",
    "sort",
    "limit",
    "splitOut",
    "output",
    "webhookTrigger",
    "scheduleTrigger",
    "discord",
  ]);
  for (const kind of nodeKinds) {
    const definition = nodeRegistry[kind];
    assert.equal(typeof definition.execute, "function", `${kind} executor`);
    assert.equal(typeof definition.invoke, "function", `${kind} invocation adapter`);
    assert.ok(Array.isArray(definition.inputHandles), `${kind} inputs`);
    assert.ok(Array.isArray(definition.outputHandles), `${kind} outputs`);
  }
  for (const type of ["manualTrigger", "webhookTrigger", "scheduleTrigger"]) {
    assert.deepEqual(nodeRegistry[type].inputHandles, []);
    assert.deepEqual(nodeRegistry[type].outputHandles, ["main"]);
  }
  assert.deepEqual(nodeRegistry.if.outputHandles, ["true", "false"]);
  assert.deepEqual(nodeRegistry.filter.outputHandles, ["main"]);
  assert.deepEqual(nodeRegistry.filter.resultPorts, ["main", "discarded"]);
  assert.deepEqual(nodeRegistry.output.outputHandles, []);
  assert.deepEqual(nodeRegistry.splitOut.inputHandles, ["input"]);
  assert.deepEqual(nodeRegistry.splitOut.outputHandles, ["main"]);
  assert.deepEqual(nodeRegistry.discord.inputHandles, ["input"]);
  assert.deepEqual(nodeRegistry.discord.outputHandles, ["main"]);
});
