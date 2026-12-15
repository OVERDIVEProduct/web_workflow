import { assertExpectedVersion, validateExpectedVersion } from "./executionSnapshot.js";
import { randomUUID } from "node:crypto";
import { BoardPersistenceError, forbidden, invalidBoardId, persistenceUnavailable } from "./errors.js";
import { isBoardId } from "./mysqlBoardRepository.js";
import { mergeReactFlowBoardGraph, splitReactFlowBoardGraph } from "./reactFlowBoardGraph.js";
import * as Y from "yjs";
import { exportBoardTransfer, parseBoardTransfer, remapBoardGraph } from "./boardTransfer.js";
import { markTemplateGraph, nodeTemplateId, paidTemplate, templateMutationIssue } from '../../../../packages/shared/src/templateAccess.js';

function initialYjsSnapshot(graph) {
  const doc = new Y.Doc();
  const nodes = doc.getMap("nodes"), edges = doc.getMap("edges"), groups = doc.getMap("templateGroups");
  doc.transact(() => {
    for (const node of graph.nodes) {
      const { selected: _selected, dragging: _dragging, resizing: _resizing, position, data, ...base } = node;
      const { label, ...restData } = data;
      const record = new Y.Map();
      record.set("base", JSON.stringify({ ...base, data: restData }));
      record.set("x", position.x); record.set("y", position.y); record.set("label", label ?? "");
      nodes.set(node.id, record);
    }
    for (const edge of graph.edges) {
      const { selected: _selected, ...shared } = edge;
      edges.set(edge.id, JSON.stringify(shared));
    }
    for (const group of graph.groups ?? []) groups.set(group.id, JSON.stringify(group));
    doc.getMap("workflowMetadata").set("initialized", true);
  }, "mysql-import");
  const stateUpdate = Y.encodeStateAsUpdate(doc), stateVector = Y.encodeStateVector(doc);
  doc.destroy();
  return { stateUpdate, stateVector };
}
function parseMetadata(value) {
  if (typeof value === "string") { try { return JSON.parse(value); } catch { return {}; } }
  return value && typeof value === "object" ? value : {};
}

const MAX_MODULE_JSON_BYTES = 8 * 1024 * 1024;
function assertJsonSize(value, maxBytes = MAX_MODULE_JSON_BYTES) {
  let json;
  try { json = JSON.stringify(value); } catch { throw new BoardPersistenceError("INVALID_JSON_DATA", "Board data must be JSON serializable."); }
  if (typeof json !== "string") throw new BoardPersistenceError("INVALID_JSON_DATA", "Board data must be JSON serializable.");
  if (Buffer.byteLength(json, "utf8") > maxBytes) throw new BoardPersistenceError("BOARD_DATA_TOO_LARGE", "Board module data exceeds the 8 MB limit.", 413);
}
function freezeJson(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freezeJson(child);
  }
  return value;
}

function requireActor(actor) {
  if (!actor || (!(typeof actor.userId === "string" && actor.userId) && actor.anonymousDev !== true && !(actor.anonymousGuest === true && typeof actor.anonymousSessionId === "string" && actor.anonymousSessionId))) throw forbidden();
  return actor;
}

export class BoardPersistenceService {
  constructor({ repository, registry, yjsRepository, templateEntitlements = async () => [] }) {
    this.repository = repository; this.registry = registry; this.yjsRepository = yjsRepository;
    this.templateEntitlements = templateEntitlements;
  }

  async assertTemplateWrite(connection, actor, before, after) {
    if (![...before.nodes, ...after.nodes].some(node => paidTemplate(nodeTemplateId(node,
      [...(before.groups ?? []), ...(after.groups ?? [])])))) return;
    const unlocked = await this.templateEntitlements(connection, actor);
    const issue = templateMutationIssue(before, after, unlocked);
    if (issue) throw new BoardPersistenceError('TEMPLATE_LOCKED', '此操作需要購買對應範本解鎖。', 403);
  }

  async assertCanvasWrite(connection, boardId, actor, data) {
    const current = await this.repository.getModule(connection, boardId, 'canvas');
    const graph = value => ({ nodes: value?.objects ?? [], edges: value?.connections ?? [], groups: value?.groups ?? [] });
    await this.assertTemplateWrite(connection, actor, graph(current?.data), graph(data));
  }

  async listBoards(rawActor, { projectId } = {}) {
    const actor = requireActor(rawActor);
    if (!actor.anonymousDev && typeof actor.listBoards !== "function") throw persistenceUnavailable();
    if (!actor.anonymousDev) return actor.listBoards(projectId);
    return this.repository.transaction(async connection => this.repository.listBoards(connection, { projectId, anonymousOnly: true }));
  }

  async renameBoard(boardId, name, rawActor) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const actor = requireActor(rawActor);
    if (actor.anonymousGuest) throw forbidden();
    const normalized = typeof name === "string" ? name.trim() : "";
    if (!normalized || normalized.length > 120) throw new BoardPersistenceError("INVALID_BOARD_NAME", "Board name must contain 1 to 120 characters.");
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (typeof actor.authorizeBoard !== "function" || !(await actor.authorizeBoard(connection, boardId, "board:edit"))) throw forbidden();
      await this.repository.renameBoard(connection, boardId, normalized);
      return { id: boardId, name: normalized, revision: Number(board.revision) + 1 };
    });
  }

  async deleteBoard(boardId, rawActor) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const actor = requireActor(rawActor);
    if (actor.anonymousGuest) throw forbidden();
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (typeof actor.authorizeBoard !== "function" || !(await actor.authorizeBoard(connection, boardId, "board:delete"))) throw forbidden();
      await this.repository.softDeleteBoard(connection, boardId);
      return { id: boardId, deleted: true };
    });
  }

  async exportBoardJson(boardId, rawActor, { includePinnedData = false } = {}) {
    const loaded = await this.loadReactFlowBoardGraph(boardId, rawActor);
    const metadata = parseMetadata(loaded.board.metadata_json);
    return exportBoardTransfer({
      board: { name: loaded.board.name, settings: metadata.settings },
      graph: loaded.graph,
      includePinnedData,
    });
  }

  async importBoardJson({ projectId, document }, rawActor) {
    const actor = requireActor(rawActor);
    if (actor.anonymousGuest) throw forbidden();
    if (typeof actor.authorizeProjectCreate !== "function") throw persistenceUnavailable();
    if ((!actor.anonymousDev && !actor.personalBoard && (typeof projectId !== "string" || !projectId.trim())) || (projectId && (typeof projectId !== "string" || projectId.length > 128))) {
      throw new BoardPersistenceError("INVALID_PROJECT_ID", "A permitted target Project ID is required.");
    }
    const imported = await parseBoardTransfer(document, this.registry);
    const graph = markTemplateGraph(remapBoardGraph(imported.graph), 'imported');
    const modules = splitReactFlowBoardGraph(graph);
    assertJsonSize(graph);
    const id = "board-" + randomUUID();
    const targetProjectId = actor.anonymousDev ? null : projectId ?? null;
    return this.repository.transaction(async connection => {
      if (!(await actor.authorizeProjectCreate(connection, targetProjectId, "board:create"))) throw forbidden();
      const board = await this.repository.createBoard(connection, {
        id, projectId: targetProjectId, createdByUserId: actor.anonymousDev ? null : actor.userId, name: imported.board.name,
        metadata: imported.board.settings ? { settings: imported.board.settings } : {},
      });
      const moduleRevisions = {};
      for (const [type, data] of [["canvas", modules.canvas], ["workflow", modules.workflow]]) {
        const adapter = this.registry.validateEnvelope({
          type, schemaVersion: this.registry.get(type).currentSchemaVersion, data,
        });
        const prepared = await adapter.migrate(data, adapter.currentSchemaVersion);
        assertJsonSize(prepared);
        const saved = await adapter.import(prepared, { boardId: id, actor });
        moduleRevisions[type] = await adapter.save(id, saved.data, {
          repository: this.repository, executor: connection, expectedRevision: 0, actor,
        });
      }
      const snapshot = initialYjsSnapshot(graph);
      await this.yjsRepository.saveSnapshot(connection, {
        boardId: id, ...snapshot, expectedRevision: 0, throughUpdateSeq: 0,
      });
      return { board: { ...board, id, project_id: targetProjectId, name: imported.board.name }, boardId: id, moduleRevisions };
    });
  }

  async createBoard(input, rawActor) {
    const actor = requireActor(rawActor);
    if (actor.anonymousGuest) throw forbidden();
    if ((!actor.anonymousDev && !actor.personalBoard && (typeof input?.projectId !== "string" || !input.projectId)) || (input?.projectId && input.projectId.length > 128)) throw new BoardPersistenceError("INVALID_PROJECT_ID", "Project ID is required.");
    const name = typeof input.name === "string" && input.name.trim() ? input.name.trim() : "未命名白板";
    if (name.length > 255) throw new BoardPersistenceError("INVALID_BOARD_NAME", "Board name exceeds 255 characters.");
    assertJsonSize(input.metadata ?? {}, 64 * 1024);
    if (typeof actor.authorizeProjectCreate !== "function") throw persistenceUnavailable();
    const id = `board-${randomUUID()}`;
    const targetProjectId = actor.anonymousDev ? null : input.projectId ?? null;
    return this.repository.transaction(async connection => {
      const allowed = await actor.authorizeProjectCreate(connection, targetProjectId, "board:create");
      if (!allowed) throw forbidden();
      const board = await this.repository.createBoard(connection, {
        id, projectId: targetProjectId, createdByUserId: actor.anonymousDev ? null : actor.userId,
        name,
        metadata: input.metadata ?? {},
      });
      if (input.workflow) {
        const envelope = { type: "workflow", schemaVersion: input.workflow.schemaVersion, data: input.workflow.data };
        const adapter = this.registry.validateEnvelope(envelope);
        const data = await adapter.migrate(envelope.data, envelope.schemaVersion);
        assertJsonSize(data);
        const validation = adapter.validate(data, { schemaVersion: adapter.currentSchemaVersion });
        if (validation !== true) throw new BoardPersistenceError("INVALID_MODULE_DATA", typeof validation === "string" ? validation : "Invalid workflow data.");
        await this.repository.saveModule(connection, {
          boardId: id, type: "workflow", schemaVersion: adapter.currentSchemaVersion, data,
          expectedRevision: 0, updatedByUserId: actor.userId,
        });
      }
      return { ...board, project_id: targetProjectId, revision: input.workflow ? 2 : 1 };
    });
  }

  async createReactFlowBoard(input, rawActor) {
    const actor = requireActor(rawActor);
    if (actor.anonymousGuest) throw forbidden();
    if (!this.yjsRepository) throw persistenceUnavailable();
    if ((!actor.anonymousDev && !actor.personalBoard && (typeof input?.projectId !== "string" || !input.projectId.trim())) || (input?.projectId && input.projectId.length > 128)) {
      throw new BoardPersistenceError("INVALID_PROJECT_ID", "A permitted target Project ID is required.");
    }
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name || name.length > 120) throw new BoardPersistenceError("INVALID_BOARD_NAME", "Board name must contain 1 to 120 characters.");
    const metadata = input.metadata ?? {};
    assertJsonSize(metadata, 64 * 1024);
    const rawGraph = input.graph ?? { nodes: [], edges: [], groups: [] };
    const graph = { ...rawGraph, groups: rawGraph.groups ?? [] };
    const parts = splitReactFlowBoardGraph(graph);
    const moduleData = { canvas: parts.canvas, workflow: parts.workflow };
    const id = "board-" + randomUUID();
    const targetProjectId = actor.anonymousDev ? null : input.projectId ?? null;
    return this.repository.transaction(async connection => {
      if (typeof actor.authorizeProjectCreate !== "function") throw persistenceUnavailable();
      if (!(await actor.authorizeProjectCreate(connection, targetProjectId, "board:create"))) throw forbidden();
      await this.assertTemplateWrite(connection, actor, { nodes: [], edges: [] }, graph);
      const board = await this.repository.createBoard(connection, {
        id, projectId: targetProjectId, createdByUserId: actor.anonymousDev ? null : actor.userId, name, metadata,
      });
      const moduleRevisions = {};
      for (const type of ["canvas", "workflow"]) {
        const adapter = this.registry.get(type);
        const data = await adapter.migrate(moduleData[type], adapter.currentSchemaVersion);
        const validation = adapter.validate(data, { schemaVersion: adapter.currentSchemaVersion });
        if (validation !== true) throw new BoardPersistenceError("INVALID_MODULE_DATA", typeof validation === "string" ? validation : `Invalid ${type} data.`);
        moduleRevisions[type] = await adapter.save(id, data, {
          repository: this.repository, executor: connection, expectedRevision: 0, actor,
        });
      }
      const snapshot = initialYjsSnapshot(graph);
      await this.yjsRepository.saveSnapshot(connection, {
        boardId: id, ...snapshot, expectedRevision: 0, throughUpdateSeq: 0,
      });
      return { board: { ...board, id, project_id: targetProjectId, name }, boardId: id, moduleRevisions };
    });
  }

  async loadBoard(boardId, rawActor) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const actor = requireActor(rawActor);
    if (typeof actor.authorizeBoard !== "function") throw persistenceUnavailable();
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (!(await actor.authorizeBoard(connection, boardId, "board:read"))) throw forbidden();
      const storedModules = await this.repository.listModules(connection, boardId);
      const modules = [];
      for (const module of storedModules) {
        const adapter = this.registry.validateEnvelope(module);
        const loaded = await adapter.load(boardId, { repository: this.repository, executor: connection });
        if (loaded) modules.push({ type: module.type, schemaVersion: loaded.schemaVersion, revision: loaded.revision, data: loaded.data });
      }
      return { board, modules };
    });
  }

  // Read the projection and the complete journal under the same board lock.
  // Legacy boards without a journal need one stable initial snapshot before
  // any client receives their document (no new user edit or revision bump).
  async loadCollaborationState(boardId, rawActor, { pageSize = 1000 } = {}) {
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 10000) throw new TypeError("Invalid recovery page size");
    if (!isBoardId(boardId)) throw invalidBoardId();
    if (!this.yjsRepository) throw persistenceUnavailable();
    const actor = requireActor(rawActor);
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (typeof actor.authorizeBoard !== "function" || !(await actor.authorizeBoard(connection, boardId, "board:read"))) throw forbidden();
      const modules = [];
      for (const module of await this.repository.listModules(connection, boardId)) {
        const adapter = this.registry.validateEnvelope(module);
        const loaded = await adapter.load(boardId, { repository: this.repository, executor: connection });
        if (loaded) modules.push({ type: module.type, schemaVersion: loaded.schemaVersion, revision: loaded.revision, data: loaded.data });
      }
      const byType = new Map(modules.map(module => [module.type, module.data]));
      const graph = mergeReactFlowBoardGraph(byType.get("canvas") ?? { objects: [], connections: [], groups: [] }, byType.get("workflow") ?? { nodes: [], edges: [] });
      let snapshot = await this.yjsRepository.loadSnapshot(connection, boardId);
      const updates = [];
      let cursor = Number(snapshot?.throughUpdateSeq ?? 0);
      for (;;) {
        const page = await this.yjsRepository.listUpdatesAfter(connection, boardId, cursor, pageSize);
        for (const row of page) {
          const seq = Number(row.updateSeq);
          if (!Number.isSafeInteger(seq) || seq <= cursor) throw new Error("Invalid Yjs recovery cursor");
          cursor = seq; updates.push(row);
        }
        if (page.length < pageSize) break;
      }
      if (!snapshot && !updates.length) {
        const initial = initialYjsSnapshot(graph);
        const revision = await this.yjsRepository.saveSnapshot(connection, { boardId, ...initial, expectedRevision: 0, throughUpdateSeq: 0 });
        snapshot = { ...initial, revision, throughUpdateSeq: 0 };
      }
      return { board, graph, modules, snapshot, updates };
    });
  }

  async saveModule(boardId, envelope, expectedRevision, rawActor) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const actor = requireActor(rawActor);
    if (typeof actor.authorizeBoard !== "function") throw persistenceUnavailable();
    const adapter = this.registry.validateEnvelope(envelope);
    const prepared = await adapter.migrate(envelope.data, envelope.schemaVersion);
    assertJsonSize(prepared);
    const validation = adapter.validate(prepared, { schemaVersion: adapter.currentSchemaVersion });
    if (validation !== true) throw new BoardPersistenceError("INVALID_MODULE_DATA", typeof validation === "string" ? validation : `Invalid data for module ${envelope.type}.`);
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (!(await actor.authorizeBoard(connection, boardId, "board:edit"))) throw forbidden();
      const current = await this.repository.getModule(connection, boardId, envelope.type);
      const moduleRevision = current?.revision ?? 0;
      if (moduleRevision !== expectedRevision) throw new BoardPersistenceError("REVISION_CONFLICT", "Board module changed; reload before saving.", 409);
      if (envelope.type === 'canvas') await this.assertCanvasWrite(connection, boardId, actor, prepared);
      const nextRevision = await adapter.save(boardId, prepared, {
        repository: this.repository, executor: connection, expectedRevision, actor,
      });
      return { moduleRevision: nextRevision, boardRevision: Number(board.revision) + 1 };
    });
  }

  async saveModules(boardId, envelopes, expectedRevisions, rawActor) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    if (!Array.isArray(envelopes) || !envelopes.length || !expectedRevisions || typeof expectedRevisions !== "object") {
      throw new BoardPersistenceError("INVALID_MODULE_BATCH", "A module batch and expected revisions are required.");
    }
    const actor = requireActor(rawActor);
    if (typeof actor.authorizeBoard !== "function") throw persistenceUnavailable();
    const types = new Set();
    const prepared = [];
    for (const envelope of envelopes) {
      const adapter = this.registry.validateEnvelope(envelope);
      if (types.has(envelope.type)) throw new BoardPersistenceError("INVALID_MODULE_BATCH", `Duplicate module in batch: ${envelope.type}.`);
      types.add(envelope.type);
      const data = await adapter.migrate(envelope.data, envelope.schemaVersion);
      assertJsonSize(data);
      const validation = adapter.validate(data, { schemaVersion: adapter.currentSchemaVersion });
      if (validation !== true) throw new BoardPersistenceError("INVALID_MODULE_DATA", typeof validation === "string" ? validation : `Invalid data for module ${envelope.type}.`);
      const expectedRevision = expectedRevisions[envelope.type];
      if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
        throw new BoardPersistenceError("INVALID_MODULE_REVISION", `Expected revision is required for ${envelope.type}.`);
      }
      prepared.push({ adapter, type: envelope.type, data, expectedRevision });
    }
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (!(await actor.authorizeBoard(connection, boardId, "board:edit"))) throw forbidden();
      const revisions = {};
      for (const item of prepared) if (item.type === 'canvas') await this.assertCanvasWrite(connection, boardId, actor, item.data);
      for (const item of prepared) {
        const current = await this.repository.getModule(connection, boardId, item.type);
        if ((current?.revision ?? 0) !== item.expectedRevision) {
          throw new BoardPersistenceError("REVISION_CONFLICT", `Board module ${item.type} changed; reload before saving.`, 409);
        }
      }
      for (const item of prepared) {
        revisions[item.type] = await item.adapter.save(boardId, item.data, {
          repository: this.repository, executor: connection, expectedRevision: item.expectedRevision, actor,
        });
      }
      return { moduleRevisions: revisions, boardRevision: Number(board.revision) + prepared.length };
    });
  }

  async persistCollaborativeUpdate(boardId, update, envelopes, expectedRevisions, rawActor) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    if (!this.yjsRepository?.findUpdate || !this.yjsRepository?.appendUpdate) throw persistenceUnavailable();
    if (!(update instanceof Uint8Array) || update.byteLength === 0) {
      throw new BoardPersistenceError("INVALID_YJS_UPDATE", "A non-empty Yjs update is required.");
    }
    if (!Array.isArray(envelopes) || !envelopes.length || !expectedRevisions || typeof expectedRevisions !== "object") {
      throw new BoardPersistenceError("INVALID_MODULE_BATCH", "A module batch and expected revisions are required.");
    }
    const actor = requireActor(rawActor);
    if (typeof actor.authorizeBoard !== "function") throw persistenceUnavailable();
    const types = new Set();
    const prepared = [];
    for (const envelope of envelopes) {
      const adapter = this.registry.validateEnvelope(envelope);
      if (types.has(envelope.type)) throw new BoardPersistenceError("INVALID_MODULE_BATCH", `Duplicate module in batch: ${envelope.type}.`);
      types.add(envelope.type);
      const data = await adapter.migrate(envelope.data, envelope.schemaVersion);
      assertJsonSize(data);
      const validation = adapter.validate(data, { schemaVersion: adapter.currentSchemaVersion });
      if (validation !== true) throw new BoardPersistenceError("INVALID_MODULE_DATA", typeof validation === "string" ? validation : `Invalid data for module ${envelope.type}.`);
      const expectedRevision = expectedRevisions[envelope.type];
      if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
        throw new BoardPersistenceError("INVALID_MODULE_REVISION", `Expected revision is required for ${envelope.type}.`);
      }
      prepared.push({ adapter, type: envelope.type, data, expectedRevision });
    }
    if (!types.has("canvas") || !types.has("workflow")) {
      throw new BoardPersistenceError("INVALID_MODULE_BATCH", "A collaborative write must include both Canvas and Workflow projections.");
    }

    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (!(await actor.authorizeBoard(connection, boardId, "board:edit"))) throw forbidden();

      // An identical journal entry means the previous transaction committed
      // both its module projections and update. Return its receipt so the room
      // can safely retry apply/broadcast after a process-local failure.
      const existing = await this.yjsRepository.findUpdate(connection, boardId, update);
      if (existing) {
        const moduleRevisions = {};
        for (const item of prepared) {
          const current = await this.repository.getModule(connection, boardId, item.type);
          moduleRevisions[item.type] = current?.revision ?? 0;
        }
        return {
          ...existing,
          boardId,
          moduleRevisions,
          boardRevision: Number(board.revision),
          duplicate: true,
        };
      }

      for (const item of prepared) {
        const current = await this.repository.getModule(connection, boardId, item.type);
        if ((current?.revision ?? 0) !== item.expectedRevision) {
          throw new BoardPersistenceError("REVISION_CONFLICT", `Board module ${item.type} changed; reload before saving.`, 409);
        }
      }
      const moduleRevisions = {};
      for (const item of prepared) {
        if (item.type === 'canvas') await this.assertCanvasWrite(connection, boardId, actor, item.data);
        moduleRevisions[item.type] = await item.adapter.save(boardId, item.data, {
          repository: this.repository,
          executor: connection,
          expectedRevision: item.expectedRevision,
          actor,
        });
      }
      const receipt = await this.yjsRepository.appendUpdate(connection, boardId, update);
      return {
        ...receipt,
        boardId,
        moduleRevisions,
        boardRevision: Number(board.revision) + prepared.length,
      };
    });
  }

  async saveReactFlowBoardGraph(boardId, graph, expectedRevisions, actor) {
    const modules = splitReactFlowBoardGraph(graph);
    return this.saveModules(boardId, [
      { type: "canvas", schemaVersion: this.registry.get("canvas").currentSchemaVersion, data: modules.canvas },
      { type: "workflow", schemaVersion: this.registry.get("workflow").currentSchemaVersion, data: modules.workflow },
    ], expectedRevisions, actor);
  }

  async loadReactFlowBoardGraph(boardId, actor) {
    const loaded = await this.loadBoard(boardId, actor);
    const modules = new Map(loaded.modules.map(module => [module.type, module]));
    const canvas = modules.get("canvas")?.data ?? { objects: [], connections: [], groups: [] };
    const workflow = modules.get("workflow")?.data ?? { nodes: [], edges: [] };
    return { board: loaded.board, graph: mergeReactFlowBoardGraph(canvas, workflow), modules: loaded.modules };
  }

  async linkLegacyWorkflow(boardId, workflowId, rawActor) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    if (typeof workflowId !== "string" || !workflowId || workflowId.length > 128) {
      throw new BoardPersistenceError("INVALID_WORKFLOW_ID", "Workflow ID is invalid.");
    }
    const actor = requireActor(rawActor);
    if (typeof actor.authorizeBoard !== "function") throw persistenceUnavailable();
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (!(await actor.authorizeBoard(connection, boardId, "board:edit"))) throw forbidden();
      await this.repository.linkWorkflow(connection, boardId, workflowId);
      await connection.execute("UPDATE boards SET revision = revision + 1 WHERE id = ?", [boardId]);
      return { boardId, workflowId, boardRevision: Number(board.revision) + 1 };
    });
  }

  // Polling and history authorize the current board without loading the graph.
  async assertWorkflowExecutionAccess(boardId, rawActor) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const actor = requireActor(rawActor);
    if (typeof actor.authorizeBoard !== "function") throw persistenceUnavailable();
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (!(await actor.authorizeBoard(connection, boardId, "workflow:execute"))) throw forbidden();
    });
  }

  async loadWorkflowExecutionSnapshot(boardId, rawActor, expectedVersion) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const actor = requireActor(rawActor);
    if (typeof actor.authorizeBoard !== "function") throw persistenceUnavailable();
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (!(await actor.authorizeBoard(connection, boardId, "workflow:execute"))) throw forbidden();
      const workflow = await this.repository.getWorkflow(connection, boardId);
      if (!workflow) throw new BoardPersistenceError("WORKFLOW_NOT_FOUND", "Workflow was not found.", 404);
      if (expectedVersion !== undefined) assertExpectedVersion({ boardRevision: Number(board.revision), workflowRevision: Number(workflow.revision) }, validateExpectedVersion(expectedVersion));
      const modules = splitReactFlowBoardGraph(workflow.data);
      return {
        workflowId: workflow.id ?? boardId,
        boardId,
        boardRevision: Number(board.revision),
        workflowRevision: Number(workflow.revision),
        graph: freezeJson(structuredClone(modules.workflow)),
      };
    });
  }

  async appendYjsUpdate(boardId, update, rawActor) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    if (!this.yjsRepository) throw persistenceUnavailable();
    const actor = requireActor(rawActor);
    if (typeof actor.authorizeBoard !== "function") throw persistenceUnavailable();
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (!(await actor.authorizeBoard(connection, boardId, "board:edit"))) throw forbidden();
      return this.yjsRepository.appendUpdate(connection, boardId, update);
    });
  }

  async saveYjsSnapshot(boardId, snapshot, rawActor) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    if (!this.yjsRepository) throw persistenceUnavailable();
    const actor = requireActor(rawActor);
    if (typeof actor.authorizeBoard !== "function") throw persistenceUnavailable();
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (!(await actor.authorizeBoard(connection, boardId, "board:edit"))) throw forbidden();
      return this.yjsRepository.saveSnapshot(connection, { ...snapshot, boardId });
    });
  }

  async loadYjsRecovery(boardId, rawActor, { afterUpdateSeq = 0, limit = 1000 } = {}) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    if (!this.yjsRepository) throw persistenceUnavailable();
    const actor = requireActor(rawActor);
    if (typeof actor.authorizeBoard !== "function") throw persistenceUnavailable();
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (!(await actor.authorizeBoard(connection, boardId, "board:read"))) throw forbidden();
      const snapshot = afterUpdateSeq === 0 ? await this.yjsRepository.loadSnapshot(connection, boardId) : null;
      const cursor = snapshot ? Number(snapshot.throughUpdateSeq) : afterUpdateSeq;
      const updates = await this.yjsRepository.listUpdatesAfter(connection, boardId, cursor, limit);
      return { snapshot, updates };
    });
  }
}
