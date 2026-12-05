import test from "node:test";
import assert from "node:assert/strict";
import { runWorkflow } from "../src/engine.js";

const node = (id, type, config = {}) => ({ id, type, data: { config } });
const edge = (source, target, sourceHandle = "main") => ({
  id: `${source}-${target}-${sourceHandle}`, source, target, sourceHandle,
});

test("cross-node item, first, last and all selectors resolve with stable node IDs", async () => {
  const workflow = {
    id: "cross-node-values",
    nodes: [
      node("trigger", "manualTrigger", { initialItems: [{ value: 3, 'odd"key': 11 }, { value: 7, 'odd"key': 13 }] }),
      node("source", "set", { fields: [{ name: "source", value: "{{$json.value}}" }] }),
      node("consumer", "set", { fields: [
        { name: "related", value: '{{$node["source"].item.json.source}}' },
        { name: "first", value: '{{$node["source"].first().json.source}}' },
        { name: "last", value: '{{$node["source"].last().json.source}}' },
        { name: "all", value: '{{$node["source"].all().json.source}}' },
        { name: "quotedKey", value: '{{$node["source"].item.json["odd\\\"key"]}}' },
      ] }),
      node("output", "output"),
    ],
    edges: [edge("trigger", "source"), edge("source", "consumer"), edge("consumer", "output")],
  };
  const result = await runWorkflow(workflow, { triggerId: "trigger" });
  assert.equal(result.status, "success", result.error);
  const consumer = result.nodeRuns.find((entry) => entry.nodeId === "consumer");
  assert.deepEqual(consumer.outputItemsByPort.main.map(({ json }) => json), [
    { value: 3, 'odd"key': 11, source: 3, related: 3, first: 3, last: 7, all: [3, 7], quotedKey: 11 },
    { value: 7, 'odd"key': 13, source: 7, related: 7, first: 3, last: 7, all: [3, 7], quotedKey: 13 },
  ]);
});

test("cross-node conditions use the related item and explicit branch port", async () => {
  const workflow = {
    id: "cross-node-branches",
    nodes: [
      node("trigger", "manualTrigger", { initialItems: [{ value: 3 }, { value: 7 }] }),
      node("branch", "if", { field: "value", operator: "gt", value: 5 }),
      node("consumer", "set", { fields: [
        { name: "related", value: '{{$node["branch"].item.json.value}}' },
        { name: "trueValues", value: '{{$node["branch"].all("true").json.value}}' },
      ] }),
      node("output", "output"),
    ],
    edges: [edge("trigger", "branch"), edge("branch", "consumer", "true"), edge("consumer", "output")],
  };
  const result = await runWorkflow(workflow, { triggerId: "trigger" });
  assert.equal(result.status, "success", result.error);
  const consumer = result.nodeRuns.find((entry) => entry.nodeId === "consumer");
  assert.deepEqual(consumer.outputItemsByPort.main.map(({ json }) => json), [
    { value: 7, related: 7, trueValues: [7] },
  ]);
});

test("HTTP parameters resolve cross-node expressions for each correlated input", async () => {
  const requested = [];
  const result = await runWorkflow({
    id: "cross-node-http",
    nodes: [
      node("trigger", "manualTrigger", { initialItems: [{ region: "north" }, { region: "south" }] }),
      node("source", "set", { fields: [{ name: "region", value: "{{$json.region}}" }] }),
      node("http", "httpRequest", { url: "https://httpbin.org/anything", query: [
        { enabled: true, name: "region", value: '{{$node["source"].item.json.region}}' },
      ] }),
      node("output", "output"),
    ],
    edges: [edge("trigger", "source"), edge("source", "http"), edge("http", "output")],
  }, {
    triggerId: "trigger",
    fetchImpl: async (url) => {
      requested.push(new URL(url).searchParams.get("region"));
      return new Response(JSON.stringify({ ok: true }));
    },
  });
  assert.equal(result.status, "success", result.error);
  assert.deepEqual(requested, ["north", "south"]);
});

test("unrelated nodes, ambiguous multi-output selectors and unsafe expressions fail closed", async () => {
  const workflow = {
    id: "cross-node-safety",
    nodes: [
      node("trigger", "manualTrigger", { initialItems: [{ value: 1 }] }),
      node("branch", "if", { field: "value", operator: "gt", value: 0 }),
      node("consumer", "set", { fields: [{ name: "all", value: '{{$node["branch"].all().json.value}}' }] }),
    ],
    edges: [edge("trigger", "branch"), edge("branch", "consumer", "true")],
  };
  const ambiguous = await runWorkflow(workflow, { triggerId: "trigger" });
  assert.equal(ambiguous.status, "failed");
  assert.match(ambiguous.error, /Select an output port/);

  workflow.nodes[2].data.config.fields[0].value = '{{$node["missing"].item.json.value}}';
  const unrelated = await runWorkflow(workflow, { triggerId: "trigger" });
  assert.equal(unrelated.status, "failed");
  assert.match(unrelated.error, /No related item/);

  workflow.nodes[2].data.config.fields[0].value = '{{$node["branch"].item.json.constructor}}';
  const unsafePath = await runWorkflow(workflow, { triggerId: "trigger" });
  assert.equal(unsafePath.status, "failed");
});
