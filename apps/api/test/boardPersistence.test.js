import test from "node:test";
import assert from "node:assert/strict";
import { BoardPersistenceService, boardModuleRegistry, createBoardModuleRegistry, createBoardYjsPersistencePipeline, mergeReactFlowBoardGraph, splitReactFlowBoardGraph } from "../src/boardModules/index.js";
import { nodeKinds } from "../../worker/src/nodes/registry.js";

const boardId = "2418a7db-fb5d-4b84-9b17-080bf14e4cf0";
const canvas = objects => ({ objects });

class MemoryRepository {
  boards = new Map();
  modules = new Map();
  workflows = new Map();
  failAfterWrite = false;

  async transaction(work) {
    const before = structuredClone({ boards: this.boards, modules: this.modules, workflows: this.workflows });
    try { return await work({}); }
    catch (error) {
      this.boards = before.boards;
      this.modules = before.modules;
      this.workflows = before.workflows;
      throw error;
    }
  }
  async createBoard(_connection, board) { this.boards.set(board.id, { ...board, revision: 1 }); return { id: board.id, revision: 1 }; }
  async lockBoard(_connection, id) { const board = this.boards.get(id); return board && !board.deletedAt ? structuredClone(board) : null; }
  async listBoards(_connection, { projectId } = {}) { return [...this.boards.values()].filter(board => !board.deletedAt && (!projectId || board.projectId === projectId)).map(board => structuredClone(board)); }
  async renameBoard(_connection, id, name) { const board = this.boards.get(id); if (!board || board.deletedAt) return false; board.name = name; board.revision += 1; return true; }
  async softDeleteBoard(_connection, id) { const board = this.boards.get(id); if (!board || board.deletedAt) return false; board.deletedAt = new Date(); board.revision += 1; return true; }
  async listModules(connection, id) {
    const result = [...(this.modules.get(id)?.entries() ?? [])].map(([type, value]) => ({ type, ...structuredClone(value) }));
    const workflow = await this.getWorkflow(connection, id);
    if (workflow) result.push({ type: "workflow", ...workflow });
    return result;
  }
  async getModule(_connection, id, type) {
    return type === "workflow" ? this.getWorkflow(null, id) : structuredClone(this.modules.get(id)?.get(type) ?? null);
  }
  async getWorkflow(_connection, id) { return structuredClone(this.workflows.get(id) ?? null); }
  async saveModule(_connection, { boardId: id, type, schemaVersion, data, expectedRevision, updatedByUserId }) {
    const table = type === "workflow" ? this.workflows : this.modules;
    const row = type === "workflow" ? table.get(id) : table.get(id)?.get(type);
    const revision = row?.revision ?? 0;
    if (revision !== expectedRevision) {
      const error = new Error("Revision conflict"); error.code = "REVISION_CONFLICT"; error.status = 409; throw error;
    }
    const next = { schemaVersion, revision: revision + 1, data: structuredClone(data), updatedByUserId };
    if (type === "workflow") table.set(id, next);
    else {
      if (!table.has(id)) table.set(id, new Map());
      table.get(id).set(type, next);
    }
    this.boards.get(id).revision++;
    if (this.failAfterWrite) throw new Error("simulated storage failure");
    return next.revision;
  }
}

const allowActor = {
  userId: "user-1",
  async authorizeProjectCreate(_connection, _projectId, action) { return action === "board:create"; },
  async authorizeBoard(_connection, _boardId, action) { return action === "board:read" || action === "board:edit" || action === "workflow:execute"; },
};
const denyActor = { ...allowActor, async authorizeBoard() { return false; } };

function service(repository = new MemoryRepository(), yjsRepository) {
  return { repository, service: new BoardPersistenceService({ repository, registry: boardModuleRegistry, yjsRepository }) };
}

test("registry rejects duplicate modules and malformed or unsupported envelopes", () => {
  const canvasAdapter = boardModuleRegistry.get("canvas");
  assert.throws(() => createBoardModuleRegistry([canvasAdapter, canvasAdapter]), /Duplicate board module type/);
  assert.throws(() => boardModuleRegistry.validateEnvelope({ type: "canvas", schemaVersion: 2, data: canvas([]) }), error => error.code === "UNSUPPORTED_MODULE_VERSION");
  assert.throws(() => boardModuleRegistry.validateEnvelope({ type: "canvas", schemaVersion: 1, data: {} }), error => error.code === "INVALID_MODULE_DATA");
});

test("creates one board and binds its workflow to the same ID", async () => {
  const { repository, service: persistence } = service();
  const created = await persistence.createBoard({ projectId: "project-1", name: "Board", workflow: { schemaVersion: 1, data: { nodes: [], edges: [] } } }, allowActor);
  assert.match(created.id, /^board-[0-9a-f-]{36}$/i);
  assert.equal(repository.workflows.has(created.id), true);
  assert.equal(repository.boards.get(created.id).revision, 2);
});

test("anonymous development creates an unowned board without inventing a member identity", async () => {
  const repository = new MemoryRepository();
  const snapshots = [];
  const { service: persistence } = service(repository, { async saveSnapshot(_connection, value) { snapshots.push(value); } });
  const actor = {
    userId: null, anonymousDev: true,
    async authorizeProjectCreate(_connection, projectId) { return projectId === null; },
    async authorizeBoard() { return true; },
  };
  const result = await persistence.createReactFlowBoard({
    projectId: "ignored-client-project", name: "Shared dev", graph: { nodes: [], edges: [], groups: [] },
  }, actor);
  assert.equal(repository.boards.get(result.boardId).createdByUserId, null);
  assert.equal(repository.boards.get(result.boardId).projectId, null);
  assert.equal(result.board.project_id, null);
  assert.equal(snapshots.length, 1);
});

test("React Flow creation rejects team-only targets and forwards team/project pairing to authorization", async () => {
  const repository = new MemoryRepository();
  const { service: persistence } = service(repository, { async saveSnapshot() {} });
  let authorizedPair;
  const actor = { ...allowActor, async authorizeProjectCreate(_connection, projectId, action, teamId) { authorizedPair = { projectId, action, teamId }; return teamId === "team-1"; } };
  await assert.rejects(persistence.createReactFlowBoard({ team_id: "team-1", name: "Invalid", graph: { nodes: [], edges: [] } }, actor), error => error.code === "INVALID_PROJECT_ID");
  assert.equal(repository.boards.size, 0);
  await assert.rejects(persistence.createReactFlowBoard({ teamId: "other-team", projectId: "project-1", name: "Mismatch", graph: { nodes: [], edges: [] } }, actor), error => error.status === 403);
  assert.deepEqual(authorizedPair, { projectId: "project-1", action: "board:create", teamId: "other-team" });
  assert.equal(repository.boards.size, 0);
});

test("anonymous server board list, rename, and soft delete never hard-delete board modules", async () => {
  const repository = new MemoryRepository();
  const { service: persistence } = service(repository, { async saveSnapshot() {} });
  const actor = {
    userId: null, anonymousDev: true,
    async authorizeBoard(_connection, _id, action) { return ["board:read", "board:edit", "board:delete"].includes(action); },
  };
  await persistence.createReactFlowBoard({ name: "Before", graph: { nodes: [], edges: [], groups: [] } }, {
    ...actor, async authorizeProjectCreate(_connection, projectId) { return projectId === null; },
  });
  const id = [...repository.boards.keys()][0];
  const moduleCountBefore = repository.modules.get(id).size;
  assert.equal((await persistence.listBoards(actor)).length, 1);
  await persistence.renameBoard(id, "After", actor);
  assert.equal(repository.boards.get(id).name, "After");
  await persistence.deleteBoard(id, actor);
  assert.equal((await persistence.listBoards(actor)).length, 0);
  assert.equal(repository.modules.get(id).size, moduleCountBefore);
  await assert.rejects(persistence.loadBoard(id, actor), error => error.status === 404);
});

test("creates a Canvas/Workflow Board and initializes Yjs in the same transaction", async () => {
  const snapshots = [];
  const { repository, service: persistence } = service(undefined, {
    async saveSnapshot(_connection, snapshot) { snapshots.push(snapshot); return 1; },
  });
  const graph = {
    nodes: [
      { id: "note-create", type: "stickyNote", position: { x: 1, y: 2 }, data: { label: "New board" } },
      { id: "trigger-create", type: "manualTrigger", position: { x: 3, y: 4 }, data: { label: "Start", config: {} } },
    ],
    edges: [{ id: "cross-create", source: "note-create", target: "trigger-create" }],
    groups: [],
  };
  const result = await persistence.createReactFlowBoard({ projectId: "project-1", name: "Created board", graph }, allowActor);
  assert.match(result.boardId, /^board-[0-9a-f-]{36}$/i);
  assert.deepEqual(result.moduleRevisions, { canvas: 1, workflow: 1 });
  assert.deepEqual((await persistence.loadReactFlowBoardGraph(result.boardId, allowActor)).graph, graph);
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].boardId, result.boardId);
  assert.ok(snapshots[0].stateUpdate instanceof Uint8Array);
  assert.ok(snapshots[0].stateUpdate.byteLength > 0);
});

test("failed initial Yjs snapshot rolls back a newly created Board and modules", async () => {
  const repository = new MemoryRepository();
  const persistence = new BoardPersistenceService({
    repository, registry: boardModuleRegistry,
    yjsRepository: { async saveSnapshot() { throw new Error("snapshot failed"); } },
  });
  await assert.rejects(persistence.createReactFlowBoard({ projectId: "project-1", name: "Rollback" }, allowActor), /snapshot failed/);
  assert.equal(repository.boards.size, 0);
  assert.equal(repository.modules.size, 0);
  assert.equal(repository.workflows.size, 0);
});

test("rejects invalid IDs, missing ACL contracts, denied users and unknown module versions", async () => {
  const { service: persistence } = service();
  await assert.rejects(persistence.loadBoard("not-a-board", allowActor), error => error.code === "INVALID_BOARD_ID");
  await assert.rejects(persistence.loadBoard(boardId, { userId: "u" }), error => error.code === "BOARD_PERSISTENCE_UNAVAILABLE");
  await assert.rejects(persistence.createBoard({ projectId: "p" }, { userId: "u", authorizeProjectCreate: async () => false }), error => error.code === "BOARD_FORBIDDEN");
  await assert.rejects(persistence.saveModule(boardId, { type: "future", schemaVersion: 1, data: {} }, 0, allowActor), error => error.code === "UNKNOWN_MODULE");
  await assert.rejects(persistence.saveModule(boardId, { type: "canvas", schemaVersion: 2, data: canvas([]) }, 0, allowActor), error => error.code === "UNSUPPORTED_MODULE_VERSION");
});

test("rejects malformed canvas and workflow graphs", async () => {
  const { repository, service: persistence } = service();
  await persistence.createBoard({ projectId: "project-1" }, allowActor);
  const id = [...repository.boards.keys()][0];
  await assert.rejects(persistence.saveModule(id, { type: "canvas", schemaVersion: 1, data: { objects: "bad" } }, 0, allowActor), error => error.code === "INVALID_MODULE_DATA");
  await assert.rejects(persistence.saveModule(id, { type: "workflow", schemaVersion: 1, data: { nodes: [], edges: "bad" } }, 0, allowActor), error => error.code === "INVALID_MODULE_DATA");
});

test("different modules and boards remain isolated; stale revisions conflict", async () => {
  const { repository, service: persistence } = service();
  const first = await persistence.createBoard({ projectId: "project-1" }, allowActor);
  const second = await persistence.createBoard({ projectId: "project-1" }, allowActor);
  await persistence.saveModule(first.id, { type: "canvas", schemaVersion: 1, data: canvas([{ id: "c1" }]) }, 0, allowActor);
  await persistence.saveModule(first.id, { type: "workflow", schemaVersion: 1, data: { nodes: [], edges: [] } }, 0, allowActor);
  await persistence.saveModule(second.id, { type: "canvas", schemaVersion: 1, data: canvas([{ id: "c2" }]) }, 0, allowActor);
  const loadedFirst = await persistence.loadBoard(first.id, allowActor);
  const loadedSecond = await persistence.loadBoard(second.id, allowActor);
  assert.deepEqual(loadedFirst.modules.map(module => module.type).sort(), ["canvas", "workflow"]);
  assert.deepEqual(loadedSecond.modules.map(module => module.type), ["canvas"]);
  await assert.rejects(persistence.saveModule(first.id, { type: "canvas", schemaVersion: 1, data: canvas([]) }, 0, allowActor), error => error.code === "REVISION_CONFLICT");
  assert.equal(repository.modules.get(second.id).get("canvas").data.objects[0].id, "c2");
});

test("authorization failure and transaction failure leave no persisted success", async () => {
  const repository = new MemoryRepository();
  const persistence = new BoardPersistenceService({ repository, registry: boardModuleRegistry });
  const board = await persistence.createBoard({ projectId: "project-1" }, allowActor);
  await assert.rejects(persistence.saveModule(board.id, { type: "canvas", schemaVersion: 1, data: canvas([]) }, 0, denyActor), error => error.code === "BOARD_FORBIDDEN");
  repository.failAfterWrite = true;
  await assert.rejects(persistence.saveModule(board.id, { type: "canvas", schemaVersion: 1, data: canvas([{ id: "rollback" }]) }, 0, allowActor), /simulated storage failure/);
  repository.failAfterWrite = false;
  assert.equal(repository.modules.has(board.id), false);
  assert.equal(repository.boards.get(board.id).revision, 1);
});

test("missing board is rejected before module persistence", async () => {
  const { service: persistence } = service();
  await assert.rejects(persistence.saveModule(boardId, { type: "canvas", schemaVersion: 1, data: canvas([]) }, 0, allowActor), error => error.code === "BOARD_NOT_FOUND");
});

test("React Flow graph round-trips while canvas objects and workflow execution remain separate", async () => {
  const graph = {
    nodes: [
      { id: "note-1", type: "stickyNote", position: { x: 20, y: 30 }, style: { width: 180, height: 160 }, data: { label: "**Markdown**", config: { kind: "shape", shapeIndex: 3 } } },
      { id: "http-1", type: "httpRequest", position: { x: 260, y: 30 }, data: { label: "Request", config: { url: "https://example.test" }, pinnedData: { items: [{ json: { fixture: true } }] } } },
      { id: "if-1", type: "if", position: { x: 500, y: 30 }, data: { label: "Condition", config: { conditions: [] } } },
    ],
    edges: [
      { id: "visual-link", source: "note-1", target: "http-1", type: "arrow", data: { label: "related" } },
      { id: "flow-link", source: "http-1", target: "if-1", sourceHandle: "main", targetHandle: "main" },
    ],
    groups: [{ id: "group-1", name: "Template", nodeIds: ["note-1", "http-1"], edgeIds: ["visual-link"] }],
  };
  const split = splitReactFlowBoardGraph(graph);
  assert.deepEqual(mergeReactFlowBoardGraph(split.canvas, split.workflow), graph);

  const { repository, service: persistence } = service();
  const board = await persistence.createBoard({ projectId: "project-1" }, allowActor);
  const saved = await persistence.saveReactFlowBoardGraph(board.id, graph, { canvas: 0, workflow: 0 }, allowActor);
  assert.deepEqual(saved.moduleRevisions, { canvas: 1, workflow: 1 });
  assert.deepEqual(repository.modules.get(board.id).get("canvas").data.objects, [graph.nodes[0]]);
  assert.deepEqual(repository.workflows.get(board.id).data, { nodes: graph.nodes.slice(1), edges: [graph.edges[1]] });
  const loaded = await persistence.loadReactFlowBoardGraph(board.id, allowActor);
  assert.deepEqual(loaded.graph, graph);
});

test("React Flow module batch rejects stale revisions without partially updating either module", async () => {
  const { repository, service: persistence } = service();
  const board = await persistence.createBoard({ projectId: "project-1" }, allowActor);
  const graph = { nodes: [], edges: [], groups: [] };
  await assert.rejects(persistence.saveReactFlowBoardGraph(board.id, graph, { canvas: 0, workflow: 1 }, allowActor), error => error.code === "REVISION_CONFLICT");
  assert.equal(repository.modules.has(board.id), false);
  assert.equal(repository.workflows.has(board.id), false);
  assert.equal(repository.boards.get(board.id).revision, 1);
});

test("React Flow module batch rolls back both module writes when persistence fails", async () => {
  const repository = new MemoryRepository();
  const persistence = new BoardPersistenceService({ repository, registry: boardModuleRegistry });
  const board = await persistence.createBoard({ projectId: "project-1" }, allowActor);
  repository.failAfterWrite = true;
  await assert.rejects(persistence.saveReactFlowBoardGraph(board.id, { nodes: [], edges: [], groups: [] }, { canvas: 0, workflow: 0 }, allowActor), /simulated storage failure/);
  assert.equal(repository.modules.has(board.id), false);
  assert.equal(repository.workflows.has(board.id), false);
  assert.equal(repository.boards.get(board.id).revision, 1);
});

test("all registered Worker nodes, pin data, expression references and handles survive Workflow round-trip", async () => {
  const nodes = nodeKinds.map((type, index) => ({
    id: `node-${type}`, type, position: { x: index * 220, y: index * 30 },
    data: { label: `${type} label`, config: type === "discord"
      ? { content: "{{ $json.value }}", connectionId: "015f13f1-c586-4a88-93f5-3be705f32158" }
      : { expression: "{{ $json.value }}", sourceNodeId: "node-httpRequest" },
      ...(type === "httpRequest" ? { pinnedData: { items: [{ json: { value: 42 } }] } } : {}) },
  }));
  const edges = nodes.slice(0, -1).map((node, index) => ({
    id: `edge-${index}`, source: node.id, target: nodes[index + 1].id,
    sourceHandle: index === 5 ? "true" : "main", targetHandle: "input",
    data: { itemLinking: { mode: "paired", sourceNodeId: node.id } },
  }));
  const graph = { nodes, edges, groups: [{ id: "g", name: "All steps", nodeIds: nodes.map(node => node.id), edgeIds: edges.map(edge => edge.id) }] };
  const { service: persistence } = service();
  const board = await persistence.createBoard({ projectId: "project-1" }, allowActor);
  await persistence.saveReactFlowBoardGraph(board.id, graph, { canvas: 0, workflow: 0 }, allowActor);
  const loaded = await persistence.loadReactFlowBoardGraph(board.id, allowActor);
  assert.deepEqual(loaded.graph, graph);
  const snapshot = await persistence.loadWorkflowExecutionSnapshot(board.id, allowActor);
  assert.equal(snapshot.workflowId, board.id);
  assert.equal(snapshot.workflowRevision, 1);
  assert.deepEqual(snapshot.graph.nodes, nodes);
  assert.deepEqual(snapshot.graph.edges, edges);
  assert.equal(Object.isFrozen(snapshot.graph), true);
  assert.equal(Object.isFrozen(snapshot.graph.nodes[0].data.config), true);
  assert.deepEqual(snapshot.graph.nodes.find(node => node.type === "httpRequest").data.pinnedData, nodes[1].data.pinnedData);
  assert.throws(() => { snapshot.graph.nodes[0].data.label = "mutated execution copy"; }, TypeError);
  const nextSnapshot = await persistence.loadWorkflowExecutionSnapshot(board.id, allowActor);
  assert.equal(nextSnapshot.graph.nodes[0].data.label, nodes[0].data.label,
    "Mutating a dispatched execution copy must not change the persisted Workflow definition.");
});

test("unknown React Flow node types are rejected rather than classified as Workflow", () => {
  assert.throws(() => splitReactFlowBoardGraph({
    nodes: [{ id: "custom", type: "futureChart", position: { x: 0, y: 0 }, data: {} }], edges: [],
  }), error => error.code === "UNKNOWN_NODE_TYPE");
});

test("Yjs persistence requires board authorization and returns snapshot plus journal tail", async () => {
  const stored = new Map();
  const yjsRepository = {
    async appendUpdate(_connection, id, update) {
      if (!stored.has(id)) stored.set(id, []);
      const list = stored.get(id);
      list.push({ updateSeq: list.length + 1, updateData: Buffer.from(update) });
      return { updateSeq: list.length, duplicate: false };
    },
    async saveSnapshot(_connection, snapshot) { return snapshot.expectedRevision + 1; },
    async loadSnapshot(_connection, id) { return { revision: 1, throughUpdateSeq: 1, stateUpdate: Buffer.from([1]) }; },
    async listUpdatesAfter(_connection, id, seq) { return (stored.get(id) ?? []).filter(row => row.updateSeq > seq); },
  };
  const { repository, service: persistence } = service(undefined, yjsRepository);
  const board = await persistence.createBoard({ projectId: "project-1" }, allowActor);
  assert.deepEqual(await persistence.appendYjsUpdate(board.id, new Uint8Array([2]), allowActor), { updateSeq: 1, duplicate: false });
  await assert.rejects(persistence.appendYjsUpdate(board.id, new Uint8Array([3]), denyActor), error => error.code === "BOARD_FORBIDDEN");
  const recovered = await persistence.loadYjsRecovery(board.id, allowActor);
  assert.equal(recovered.snapshot.revision, 1);
  assert.equal(recovered.updates.length, 0);
  const cursorRecovery = await persistence.loadYjsRecovery(board.id, allowActor, { afterUpdateSeq: 0 });
  assert.equal(cursorRecovery.snapshot.throughUpdateSeq, 1);
  assert.equal(repository.boards.has(board.id), true);
});

test("collaborative pipeline commits Canvas, Workflow and Yjs journal before apply and broadcast", async () => {
  const journal = new Map();
  const yjsRepository = {
    async findUpdate(_connection, id, update) {
      const key = `${id}:${Buffer.from(update).toString("hex")}`;
      const updateSeq = journal.get(key);
      return updateSeq ? { updateSeq, duplicate: true } : null;
    },
    async appendUpdate(_connection, id, update) {
      const key = `${id}:${Buffer.from(update).toString("hex")}`;
      const updateSeq = journal.size + 1;
      journal.set(key, updateSeq);
      return { updateSeq, duplicate: false };
    },
  };
  const repository = new MemoryRepository();
  const persistence = new BoardPersistenceService({ repository, registry: boardModuleRegistry, yjsRepository });
  const board = await persistence.createBoard({ projectId: "project-1" }, allowActor);
  const graph = {
    nodes: [
      { id: "note", type: "stickyNote", position: { x: 0, y: 0 }, data: { label: "persist together" } },
      { id: "trigger", type: "manualTrigger", position: { x: 100, y: 0 }, data: { config: { initialItems: [{}] } } },
    ],
    edges: [{ id: "cross", source: "note", target: "trigger" }],
    groups: [{ id: "group", name: "both", nodeIds: ["note", "trigger"], edgeIds: ["cross"] }],
  };
  const parts = splitReactFlowBoardGraph(graph);
  const modules = [
    { type: "canvas", schemaVersion: 1, data: parts.canvas },
    { type: "workflow", schemaVersion: 1, data: parts.workflow },
  ];
  const expectedRevisions = { canvas: 0, workflow: 0 };
  const events = [];
  const pipeline = createBoardYjsPersistencePipeline(persistence, {
    async apply({ boardId, receipt }) {
      events.push("apply");
      assert.equal(receipt.durable, true);
      const stored = await persistence.loadReactFlowBoardGraph(boardId, allowActor);
      assert.deepEqual(stored.graph, graph);
      assert.equal(journal.size, 1);
    },
    async broadcast({ receipt }) {
      events.push("broadcast");
      assert.equal(receipt.durable, true);
    },
  });
  const update = new Uint8Array([12, 34, 56]);
  await assert.rejects(pipeline.submit({
    boardId: board.id,
    update: new Uint8Array([9, 9]),
    modules,
    expectedRevisions: { canvas: 0, workflow: 4 },
    actor: allowActor,
  }), error => error.name === "YjsPersistencePipelineError" && error.stage === "persist" &&
      error.cause?.code === "REVISION_CONFLICT" && !error.durable && !error.applied);
  assert.equal(journal.size, 0);
  assert.equal(repository.modules.has(board.id), false);
  assert.equal(repository.workflows.has(board.id), false);
  assert.deepEqual(events, []);

  const first = await pipeline.submit({ boardId: board.id, update, modules, expectedRevisions, actor: allowActor });
  assert.equal(first.duplicate, false);
  assert.deepEqual(first.moduleRevisions, { canvas: 1, workflow: 1 });
  assert.deepEqual(events, ["apply", "broadcast"]);

  // Replaying the durable update repairs apply/broadcast without stale-revision writes.
  const retry = await pipeline.submit({ boardId: board.id, update, modules, expectedRevisions, actor: allowActor });
  assert.equal(retry.duplicate, true);
  assert.equal(journal.size, 1);
  assert.deepEqual(events, ["apply", "broadcast", "apply", "broadcast"]);
});

test("collaborative Yjs journal failure rolls back both module projections and prevents apply", async () => {
  const repository = new MemoryRepository();
  const yjsRepository = {
    async findUpdate() { return null; },
    async appendUpdate() { throw new Error("simulated journal failure"); },
  };
  const persistence = new BoardPersistenceService({ repository, registry: boardModuleRegistry, yjsRepository });
  const board = await persistence.createBoard({ projectId: "project-1" }, allowActor);
  const events = [];
  const pipeline = createBoardYjsPersistencePipeline(persistence, {
    async apply() { events.push("apply"); },
    async broadcast() { events.push("broadcast"); },
  });
  await assert.rejects(pipeline.submit({
    boardId: board.id,
    update: new Uint8Array([1]),
    modules: [
      { type: "canvas", schemaVersion: 1, data: { objects: [], connections: [], groups: [] } },
      { type: "workflow", schemaVersion: 1, data: { nodes: [], edges: [] } },
    ],
    expectedRevisions: { canvas: 0, workflow: 0 },
    actor: allowActor,
  }), error => error.name === "YjsPersistencePipelineError" && error.stage === "persist" && !error.durable && !error.applied);
  assert.equal(repository.modules.has(board.id), false);
  assert.equal(repository.workflows.has(board.id), false);
  assert.equal(repository.boards.get(board.id).revision, 1);
  assert.deepEqual(events, []);
});

test("S5: expected Revision is checked under the board lock, and old immutable snapshots remain unchanged", async () => {
  const { service: persistence } = service();
  const board = await persistence.createBoard({ projectId: 'project-1' }, allowActor);
  const graph = { nodes: [{id:'t',type:'manualTrigger',position:{x:0,y:0},data:{label:'Trigger',config:{initialItems:[{value:1}]}}}], edges:[], groups:[] };
  await persistence.saveReactFlowBoardGraph(board.id, graph, {canvas:0,workflow:0}, allowActor);
  const first = await persistence.loadWorkflowExecutionSnapshot(board.id, allowActor);
  const expectedVersion = {boardRevision:first.boardRevision,workflowRevision:first.workflowRevision};
  const selected = await persistence.loadWorkflowExecutionSnapshot(board.id, allowActor, expectedVersion);
  graph.nodes[0].data.config.initialItems[0].value = 2;
  await persistence.saveReactFlowBoardGraph(board.id, graph, {canvas:1,workflow:1}, allowActor);
  await assert.rejects(persistence.loadWorkflowExecutionSnapshot(board.id, allowActor, expectedVersion), error => error.status === 409 && error.code === 'EXECUTION_REVISION_CONFLICT');
  await assert.rejects(persistence.loadWorkflowExecutionSnapshot(board.id, denyActor, expectedVersion), error => error.status === 403);
  assert.equal(selected.graph.nodes[0].data.config.initialItems[0].value,1);
  const newest = await persistence.loadWorkflowExecutionSnapshot(board.id, allowActor);
  assert.equal(newest.graph.nodes[0].data.config.initialItems[0].value,2);
  assert.ok(newest.workflowRevision > selected.workflowRevision);
});

test('S6: polling/history ACL checks board existence and execute permission without loading Workflow Graph', async () => {
  const { repository, service: persistence } = service();
  const created = await persistence.createBoard({ projectId: 'project-1', name: 'Board', workflow: { schemaVersion: 1, data: { nodes: [], edges: [] } } }, allowActor);
  repository.getWorkflow = async () => { throw Error('Polling must not load graph'); };
  await persistence.assertWorkflowExecutionAccess(created.id, allowActor);
  await assert.rejects(persistence.assertWorkflowExecutionAccess(created.id, denyActor), error => error.status === 403);
  repository.boards.get(created.id).deletedAt = new Date();
  await assert.rejects(persistence.assertWorkflowExecutionAccess(created.id, allowActor), error => error.status === 404);
});

test('S11 import creates a distinct personal board and initial Yjs snapshot without changing the source', async () => {
  const snapshots=[];
  const {repository,service:persistence}=service(undefined,{async saveSnapshot(_connection,snapshot){snapshots.push(snapshot);}});
  const actor={...allowActor,personalBoard:true,authorizeProjectCreate:async (_connection,projectId)=>projectId===null};
  const graph={nodes:[{id:'note',type:'stickyNote',position:{x:0,y:0},data:{label:'start'}},{id:'start',type:'manualTrigger',position:{x:40,y:0},data:{label:'Start',config:{}}}],edges:[{id:'edge',source:'note',target:'start'}],groups:[{id:'group',name:'start',nodeIds:['note','start'],edgeIds:['edge']}]};
  const original=await persistence.createReactFlowBoard({name:'Original',graph},actor);
  const exported=await persistence.exportBoardJson(original.boardId,actor);
  const copy=await persistence.importBoardJson({document:exported},actor);
  assert.notEqual(copy.boardId,original.boardId);assert.equal(repository.boards.get(copy.boardId).createdByUserId,actor.userId);
  assert.deepEqual((await persistence.loadReactFlowBoardGraph(original.boardId,actor)).graph,graph);
  const loaded=(await persistence.loadReactFlowBoardGraph(copy.boardId,actor)).graph;
  assert.notEqual(loaded.nodes[1].id,'start');assert.equal(loaded.nodes[0].data.label,'start');assert.equal(loaded.groups[0].name,'start');assert.equal(loaded.edges[0].target,loaded.nodes[1].id);
  assert.equal(snapshots.length,2);assert.equal(snapshots[1].boardId,copy.boardId);assert.deepEqual(copy.moduleRevisions,{canvas:1,workflow:1});
  await assert.rejects(persistence.importBoardJson({document:exported}, {...actor,authorizeProjectCreate:async()=>false}),{code:'BOARD_FORBIDDEN'});
  assert.equal(repository.boards.size,2);
});

test('board JSON export requires edit access while viewer can still read the board', async () => {
  const { service: persistence } = service();
  const created = await persistence.createBoard({ projectId: 'project-1', name: 'Shared board' }, allowActor);
  const checkedActions = [];
  const viewer = {
    ...allowActor,
    async authorizeBoard(_connection, _boardId, action) {
      checkedActions.push(action);
      return action === 'board:read';
    },
  };
  await persistence.loadReactFlowBoardGraph(created.id, viewer);
  await assert.rejects(persistence.exportBoardJson(created.id, viewer), { code: 'BOARD_FORBIDDEN', status: 403 });
  assert.deepEqual(checkedActions, ['board:read', 'board:edit']);
  assert.equal((await persistence.exportBoardJson(created.id, allowActor)).format, 'overdrive.board');
});

test('S11 import rolls back new board and modules if initial snapshot fails', async () => {
  const {repository,service:persistence}=service(undefined,{async saveSnapshot(){throw Error('snapshot failed');}});
  const {exportBoardTransfer}=await import('../src/boardModules/boardTransfer.js');
  const document=exportBoardTransfer({board:{name:'Rollback import'},graph:{nodes:[],edges:[],groups:[]}});
  await assert.rejects(persistence.importBoardJson({projectId:'project-1',document},allowActor),/snapshot failed/);
  assert.equal(repository.boards.size,0);assert.equal(repository.modules.size,0);assert.equal(repository.workflows.size,0);
});

test("comment readiness, journal cutover and writes use the locked collaboration transaction", async () => {
  const repository = new MemoryRepository();
  const events = [];
  let ready = null;
  let lookupError;
  let duplicate = null;
  let tx;
  const transaction = repository.transaction.bind(repository);
  repository.transaction = work => transaction(async connection => {
    tx = connection;
    try {
      return await work(connection);
    } finally { tx = undefined; }
  });
  const lockBoard = repository.lockBoard.bind(repository);
  repository.lockBoard = async (connection, id) => {
    assert.equal(connection, tx);
    events.push("lock");
    return lockBoard(connection, id);
  };
  const persistence = new BoardPersistenceService({
    repository, registry: boardModuleRegistry,
    yjsRepository: {
      async getCommittedWatermark(connection) {
        assert.equal(connection, tx);
        return 4;
      },
      async findUpdate(connection) {
        assert.equal(connection, tx);
        events.push("dedupe");
        return duplicate;
      },
      async appendUpdate(connection) {
        assert.equal(connection, tx);
        events.push("journal");
        return { updateSeq: 4, duplicate: false };
      },
    },
    async readCommentProjectionState(connection) {
      assert.equal(connection, tx);
      events.push("state");
      if (lookupError) throw lookupError;
      return ready;
    },
  });
  const { id } = await persistence.createBoard({ projectId: "project-1" }, allowActor);
  const parts = splitReactFlowBoardGraph({ nodes: [], edges: [], groups: [] });
  const modules = ["canvas", "workflow"].map(type => ({ type, schemaVersion: 1, data: parts[type] }));
  const write = (revision, change, principal = allowActor) => persistence.persistCollaborativeUpdate(
    id, new Uint8Array([1]), modules, { canvas: revision, workflow: revision }, principal, change,
  );
  persistence.commentRepository.applyChanges = async (connection, boardId, before, after, options) => {
    assert.equal(connection, tx);
    assert.equal(boardId, id);
    assert.deepEqual([before, after], [[], ["projected"]]);
    assert.equal(options.verifiedAuthors.size, 0);
    events.push("comments");
  };
  const commentChange = {
    boardRevision: 3, throughUpdateSeq: 3, verifiedAuthors: new Map(),
    project() { events.push("project"); return { before: [], after: ["projected"] }; },
  };

  // Editing a board alone must not grant the owner-only resolution action.
  await assert.rejects(write(0, { ...commentChange, requiresOwner: true }), { code: "BOARD_FORBIDDEN" });
  assert.deepEqual(events.splice(0), ["lock"]);
  await write(0, commentChange);
  assert.deepEqual(events.splice(0), ["lock", "dedupe", "state", "journal"]);
  ready = { boardRevision: 3, throughUpdateSeq: 3 };
  lookupError = Error("readiness lookup failed");
  await assert.rejects(write(1, commentChange), lookupError);
  assert.deepEqual(events.splice(0), ["lock", "dedupe", "state"]);
  assert.equal(repository.boards.get(id).revision, 3);
  lookupError = undefined;
  duplicate = { updateSeq: 3, duplicate: true };
  assert.equal((await write(1, commentChange)).commentJournal, "pre-activation");
  assert.deepEqual(events.splice(0), ["lock", "dedupe", "state"]);
  duplicate = null;
  await assert.rejects(write(1, { ...commentChange, boardRevision: 1 }), { code: "REVISION_CONFLICT" });
  assert.deepEqual(events.splice(0), ["lock", "dedupe", "state"]);
  await assert.rejects(write(1, { ...commentChange, requiresOwner: true }), { code: "BOARD_FORBIDDEN" });
  assert.deepEqual(events.splice(0), ["lock"]);
  const actions = [];
  await write(1, { ...commentChange, requiresOwner: true }, {
    ...allowActor,
    async authorizeBoard(connection, target, action) {
      assert.equal(connection, tx);
      assert.equal(target, id);
      actions.push(action);
      return true;
    },
  });
  assert.deepEqual(actions, ["board:edit", "board:delete"]);
  assert.deepEqual(events.splice(0), ["lock", "dedupe", "state", "journal", "project", "comments"]);
  assert.equal(repository.boards.get(id).revision, 5);
  await assert.rejects(write(2), { code: "COLLABORATIVE_WRITE_REQUIRED" });
  assert.deepEqual(events.splice(0), ["lock", "dedupe", "state"]);
  await write(2, null);
  assert.deepEqual(events, ["lock", "dedupe", "state", "journal"]);
});

test("new template stores matching modules and Yjs before activating comments in the same transaction", async () => {
  for (const scenario of ["success", "activation-error", "snapshot-mismatch"]) {
    const repository = new MemoryRepository();
    let activeConnection;
    let snapshot;
    let activation;
    const transaction = repository.transaction.bind(repository);
    repository.transaction = work => transaction(async connection => {
      activeConnection = connection;
      connection.execute = async () => [[{ rows_total: 0 }]];
      try { return await work(connection); }
      catch (error) { snapshot = undefined; throw error; }
      finally { activeConnection = undefined; }
    });
    const persistence = new BoardPersistenceService({
      repository, registry: boardModuleRegistry,
      yjsRepository: {
        async saveSnapshot(connection, value) {
          assert.equal(connection, activeConnection);
          snapshot = { ...value, revision: 1 };
        },
        async loadSnapshot(connection) {
          assert.equal(connection, activeConnection);
          if (scenario === "snapshot-mismatch") return { ...snapshot, stateVector: Uint8Array.of(0) };
          return snapshot;
        },
        async listUpdatesAfter(connection) {
          assert.equal(connection, activeConnection);
          return [];
        },
      },
      async activateCommentProjection(connection, id, baseline) {
        assert.equal(connection, activeConnection);
        assert.equal(snapshot.boardId, id);
        assert.equal(repository.modules.get(id).get("canvas").revision, 1);
        assert.equal(repository.workflows.get(id).revision, 1);
        if (scenario === "activation-error") throw new Error("activation insert failed");
        activation = baseline;
      },
    });
    const graph = {
      nodes: [
        { id: "start", type: "manualTrigger", position: { x: 10, y: 20 }, data: { label: "Start", config: {} } },
        { id: "note", type: "stickyNote", selected: true, position: { x: 0, y: 0 }, data: { templateGeometry: { width: 100, height: 50 } } },
      ],
      edges: [{ id: "edge", source: "start", target: "note", selected: true }],
      groups: [{ id: "group", name: "Template", nodeIds: ["start", "note"], edgeIds: ["edge"] }],
    };
    if (scenario !== "success") {
      const { exportBoardTransfer } = await import("../src/boardModules/boardTransfer.js");
      const document = exportBoardTransfer({ board: { name: "Rollback" }, graph });
      await assert.rejects(persistence.importBoardJson({ projectId: "project-1", document }, allowActor),
        scenario === "activation-error" ? /activation insert failed/ : { code: "COMMENT_PROJECTION_NOT_READY" });
      assert.deepEqual([repository.boards.size, repository.modules.size, repository.workflows.size], [0, 0, 0]);
      assert.equal(snapshot, undefined);
    } else {
      const { exportBoardTransfer } = await import("../src/boardModules/boardTransfer.js");
      const document = exportBoardTransfer({ board: { name: "Official copy" }, graph });
      const { boardId: copyId } = await persistence.importBoardJson({ projectId: "project-1", document }, allowActor);
      const copy = (await persistence.loadReactFlowBoardGraph(copyId, allowActor)).graph;
      const note = copy.nodes.find(node => node.type === "stickyNote");
      assert.equal(note.data.label, "");
      assert.equal(note.data.templateGrouped, true);
      assert.equal(note.selected, undefined);
      assert.ok(copy.groups[0].nodeIds.includes(note.id));
      assert.deepEqual(activation, { boardRevision: 3, throughUpdateSeq: 0 });
      activation = undefined;
    }
    const creation = persistence.createReactFlowBoard({ name: "Template", projectId: "project-1", graph }, allowActor);
    if (scenario !== "success") {
      await assert.rejects(creation, scenario === "activation-error"
        ? /activation insert failed/
        : { code: "COMMENT_PROJECTION_NOT_READY" });
      assert.deepEqual([repository.boards.size, repository.modules.size, repository.workflows.size], [0, 0, 0]);
      assert.equal(snapshot, undefined);
      assert.equal(activation, undefined);
    } else {
      const { boardId: id } = await creation;
      assert.deepEqual(activation, { boardRevision: 3, throughUpdateSeq: 0 });
      const stored = (await persistence.loadReactFlowBoardGraph(id, allowActor)).graph;
      assert.deepEqual(stored.groups, graph.groups);
      assert.deepEqual(stored.edges, [{ id: "edge", source: "start", target: "note" }]);
      assert.equal(stored.nodes.find(node => node.id === "note").data.label, "");
      assert.equal(stored.nodes.find(node => node.id === "note").data.templateGrouped, true);
      assert.equal(stored.nodes.find(node => node.id === "start").data.label, "Start");
      assert.equal(graph.nodes[1].data.label, undefined);
      assert.equal(graph.nodes[1].selected, true);
    }
  }
});
