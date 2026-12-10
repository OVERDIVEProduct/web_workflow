import assert from "node:assert/strict";
import test from "node:test";
import { boardModuleRegistry } from "../src/boardModules/moduleRegistry.js";
import { exportBoardTransfer, parseBoardTransfer, remapBoardGraph } from "../src/boardModules/boardTransfer.js";

const graph = {
  nodes: [
    { id: "note-a", type: "stickyNote", position: { x: 1, y: 2 }, data: { label: "Note", config: { kind: "sticky" } } },
    { id: "trigger-a", type: "manualTrigger", position: { x: 40, y: 20 }, data: { label: "Start", config: {} } },
    { id: "http-a", type: "httpRequest", position: { x: 100, y: 20 }, data: { label: "HTTP", config: { url: "https://dummyjson.com/products" }, pinnedData: { json: [{ token: "secret-value" }] } } },
  ],
  edges: [
    { id: "edge-flow", source: "trigger-a", target: "http-a", sourceHandle: "main", targetHandle: "input" },
    { id: "edge-cross", source: "note-a", target: "trigger-a", type: "overdrive" },
  ],
  groups: [{ id: "group-a", name: "Group", nodeIds: ["trigger-a", "http-a"], edgeIds: ["edge-flow"] }],
};

test("server transfer export omits pin data by default and validates module references", async () => {
  const document = exportBoardTransfer({ board: { name: "Board" }, graph });
  assert.equal(document.modules.workflow.data.nodes[1].data.pinnedData, undefined);
  assert.equal(document.references.length, 1);
  const parsed = await parseBoardTransfer(document, boardModuleRegistry);
  assert.deepEqual(parsed.graph.nodes.map(node => node.id), graph.nodes.map(node => node.id));
  assert.equal(parsed.graph.edges.length, 2);
});

test("server transfer export supports explicit pins and sanitizes credentials", () => {
  const unsafe = structuredClone(graph);
  unsafe.nodes[2].data.config = {
    url: "https://user:password@example.test/path?api_key=secret",
    headers: [{ name: "Authorization", value: "Bearer abc.def" }, { name: "Accept", value: "application/json" }],
  };
  const text = JSON.stringify(exportBoardTransfer({ board: { name: "Board" }, graph: unsafe, includePinnedData: true }));
  for (const secret of ["user:password", "api_key", "Bearer", "secret-value"]) assert.equal(text.includes(secret), false);
});

test("server transfer parser rejects unknown modules, invalid cross references and sensitive fields", async () => {
  const doc = exportBoardTransfer({ board: { name: "Board" }, graph });
  const unknown = structuredClone(doc); unknown.modules.extra = { version: 1, data: {} };
  await assert.rejects(parseBoardTransfer(unknown, boardModuleRegistry), /未知或缺少/);
  const refs = structuredClone(doc); refs.references = [];
  await assert.rejects(parseBoardTransfer(refs, boardModuleRegistry), /跨模組參照/);
  const sensitive = structuredClone(doc); sensitive.modules.workflow.data.nodes[0].data.config.password = "do-not-store";
  await assert.rejects(parseBoardTransfer(sensitive, boardModuleRegistry), /敏感/);
});

test("server import remapping regenerates every scoped ID while retaining references", () => {
  const remapped = remapBoardGraph(graph);
  assert.notEqual(remapped.nodes[0].id, graph.nodes[0].id);
  assert.notEqual(remapped.edges[0].id, graph.edges[0].id);
  assert.notEqual(remapped.groups[0].id, graph.groups[0].id);
  assert.equal(remapped.groups[0].nodeIds[0], remapped.nodes[1].id);
  assert.equal(remapped.edges[1].source, remapped.nodes[0].id);
});
