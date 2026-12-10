import test from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { BoardCollaborationRooms } from "../src/boardModules/boardCollaboration.js";

const boardId = "board-00000000-4100-4000-8000-000000000001";
const actor = { userId: "isolated-test-user", authorizeBoard: async () => true };

function noteUpdate() {
  const doc = new Y.Doc();
  const node = new Y.Map();
  node.set("base", JSON.stringify({ type: "stickyNote", data: {} }));
  node.set("x", 64); node.set("y", 96); node.set("label", "persistent note");
  doc.getMap("nodes").set("canvas-note-1", node);
  const update = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return update;
}

test("Yjs room loads MySQL projections and commits module projections before fan-out", async () => {
  const order = [];
  const service = {
    async loadBoard() { return { id: boardId }; },
    async loadReactFlowBoardGraph() {
      return { board: { revision: 1 }, graph: { nodes: [], edges: [], groups: [] }, modules: [
        { type: "canvas", revision: 0 }, { type: "workflow", revision: 0 },
      ] };
    },
    async loadYjsRecovery() { return { snapshot: null, updates: [] }; },
    async persistCollaborativeUpdate(id, update, modules, revisions, principal) {
      assert.equal(id, boardId);
      assert.equal(typeof principal.authorizeBoard, "function");
      order.push("mysql-commit");
      assert.equal(modules.find(module => module.type === "canvas").data.objects[0].data.label, "persistent note");
      assert.deepEqual(revisions, { canvas: 0, workflow: 0 });
      return { updateSeq: 1, duplicate: false, moduleRevisions: { canvas: 1, workflow: 1 }, boardRevision: 3 };
    },
  };
  const rooms = new BoardCollaborationRooms(service, {
    snapshotInterval: 99,
    onBroadcast: ({ graph }) => {
      order.push("broadcast");
      assert.equal(graph.nodes[0].data.label, "persistent note");
    },
  });
  try {
    const room = await rooms.open(boardId, actor);
    const result = await rooms.submitUpdate(boardId, room, noteUpdate(), actor);
    assert.deepEqual(order, ["mysql-commit", "broadcast"]);
    assert.equal(result.durable, true);
    assert.equal(room.revisions.canvas, 1);
    assert.equal(room.doc.getMap("nodes").has("canvas-note-1"), true);
  } finally { rooms.close(); }
});

test("Yjs room leaves its authoritative document untouched after a persistence failure", async () => {
  let broadcasts = 0;
  const service = {
    async loadReactFlowBoardGraph() {
      return { board: { revision: 1 }, graph: { nodes: [], edges: [], groups: [] }, modules: [
        { type: "canvas", revision: 0 }, { type: "workflow", revision: 0 },
      ] };
    },
    async loadYjsRecovery() { return { snapshot: null, updates: [] }; },
    async persistCollaborativeUpdate() { throw Object.assign(new Error("DB offline"), { code: "ECONNREFUSED" }); },
  };
  const rooms = new BoardCollaborationRooms(service, { onBroadcast: () => broadcasts++ });
  try {
    const room = await rooms.open(boardId, actor);
    await assert.rejects(rooms.submitUpdate(boardId, room, noteUpdate(), actor), error => error.code === "YJS_PERSISTENCE_PIPELINE_FAILED");
    assert.equal(room.doc.getMap("nodes").size, 0);
    assert.equal(broadcasts, 0);
  } finally { rooms.close(); }
});

test("REST board saves use the same revisioned Yjs pipeline and make identical retries harmless", async () => {
  const writes = [];
  const service = {
    async loadBoard() { return { id: boardId }; },
    async loadReactFlowBoardGraph() {
      return { board: { revision: 1 }, graph: { nodes: [], edges: [], groups: [] }, modules: [
        { type: "canvas", revision: 0 }, { type: "workflow", revision: 0 },
      ] };
    },
    async loadYjsRecovery() { return { snapshot: null, updates: [] }; },
    async persistCollaborativeUpdate(id, update, modules, revisions) {
      writes.push({ id, modules, revisions });
      return { updateSeq: writes.length, duplicate: false, moduleRevisions: { canvas: writes.length, workflow: writes.length }, boardRevision: writes.length + 1 };
    },
  };
  const rooms = new BoardCollaborationRooms(service, { snapshotInterval: 99 });
  const graph = {
    nodes: [{ id: "shape-1", type: "stickyNote", position: { x: 1, y: 2 }, data: { label: "REST note", config: { kind: "shape" } } }],
    edges: [], groups: [],
  };
  try {
    const first = await rooms.saveGraph(boardId, graph, { canvas: 0, workflow: 0 }, actor);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].modules.find(module => module.type === "canvas").data.objects[0].data.label, "REST note");
    assert.equal(first.moduleRevisions.canvas, 1);
    const retry = await rooms.saveGraph(boardId, graph, { canvas: 0, workflow: 0 }, actor);
    assert.equal(writes.length, 1);
    assert.equal(retry.unchanged, true);
  } finally { rooms.close(); }
});

test("soft-deleting a board terminates its room and prevents reopening it", async () => {
  const service = {
    async loadReactFlowBoardGraph() {
      return { board: { revision: 1 }, graph: { nodes: [], edges: [], groups: [] }, modules: [
        { type: "canvas", revision: 0 }, { type: "workflow", revision: 0 },
      ] };
    },
    async loadYjsRecovery() { return { snapshot: null, updates: [] }; },
    async persistCollaborativeUpdate() { throw new Error("No update expected after deletion."); },
  };
  const rooms = new BoardCollaborationRooms(service);
  const room = await rooms.open(boardId, actor);
  rooms.closeBoard(boardId);
  assert.equal(room.connections.size, 0);
  await assert.rejects(rooms.open(boardId, actor), error => error.status === 404);
  rooms.close();
});
