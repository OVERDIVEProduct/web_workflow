import { checkBoardName } from '../resourceNames.js';
import { isDeepStrictEqual } from "node:util";
import { assertExpectedVersion, validateExpectedVersion } from "./executionSnapshot.js";
import { createHash, randomUUID } from "node:crypto";
import { BoardPersistenceError, forbidden, invalidBoardId, persistenceUnavailable } from "./errors.js";
import { isBoardId } from "./mysqlBoardRepository.js";
import { mergeReactFlowBoardGraph, splitReactFlowBoardGraph } from "./reactFlowBoardGraph.js";
import * as Y from "yjs";
import { MysqlCommentRepository } from "./mysqlCommentRepository.js";
import { addCommentHistoryUpdate, beginCommentHistoryDigest } from "./commentHistoryEvidence.js";
import { commentColumns, compareCommentRows, projectComments } from "./commentProjection.js";
import { projectYjsGraph } from "../../../../packages/shared/src/yjsDurability.js";
import { exportBoardTransfer, parseBoardTransfer, remapBoardGraph } from "./boardTransfer.js";
import { markTemplateGraph, nodeTemplateId, paidTemplate, templateMutationIssue } from '../../../../packages/shared/src/templateAccess.js';

export function initialYjsSnapshot(graph, { includeProjection = false } = {}) {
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
  try {
    return { stateUpdate, stateVector, ...(includeProjection ? { projectedGraph: projectYjsGraph(doc) } : {}) };
  } finally { doc.destroy(); }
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
  constructor({ repository, registry, yjsRepository, templateEntitlements = async () => [], readCommentProjectionState, activateCommentProjection, journal }) {
    this.journal = journal;
    this.repository = repository;
    this.registry = registry;
    this.yjsRepository = yjsRepository;
    this.templateEntitlements = templateEntitlements;
    this.readCommentProjectionState = readCommentProjectionState;
    this.activateCommentProjection = activateCommentProjection;
    this.commentRepository = new MysqlCommentRepository();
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

  async #readProjectionState(connection, boardId, board) {
    if (!this.readCommentProjectionState) return null;
    const state = await this.readCommentProjectionState(connection, boardId);
    if (state !== null && (
      !Number.isSafeInteger(state?.boardRevision) || state.boardRevision < 1 ||
      state.boardRevision > Number(board.revision) ||
      !Number.isSafeInteger(state.throughUpdateSeq) || state.throughUpdateSeq < 0
    )) {
      throw new BoardPersistenceError("COMMENT_PROJECTION_STATE_INVALID", "Invalid durable comment projection state.", 503);
    }
    return state;
  }

  async #requireCollaborativeWrite(connection, boardId, board) {
    if (await this.#readProjectionState(connection, boardId, board)) {
      throw new BoardPersistenceError("COLLABORATIVE_WRITE_REQUIRED", "This board requires the locked collaborative write path.", 409);
    }
  }

  async #activateNewBoard(connection, boardId) {
    const board = await this.repository.lockBoard(connection, boardId);
    const canvas = await this.repository.getModule(connection, boardId, "canvas");
    const workflow = await this.repository.getModule(connection, boardId, "workflow");
    const snapshot = await this.yjsRepository.loadSnapshot(connection, boardId);
    const journal = await this.yjsRepository.listUpdatesAfter(connection, boardId, 0, 1);
    const counts = await this.commentRepository.countComments(connection, boardId);
    const fresh = board && Number(board.revision) === 3 && canvas?.revision === 1 && workflow?.revision === 1 &&
      snapshot && Number(snapshot.revision) === 1 && Number(snapshot.throughUpdateSeq) === 0 &&
      journal.length === 0 && counts.rows === 0;
    if (!fresh) throw new BoardPersistenceError("COMMENT_PROJECTION_NOT_READY", "Initial board state could not be verified.", 409);

    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, new Uint8Array(snapshot.stateUpdate));
      const storedGraph = mergeReactFlowBoardGraph(canvas.data, workflow.data);
      // Module storage partitions nodes and edges by type. Compare each
      // collection by ID while preserving the order of references inside groups.
      const byId = ({ nodes, edges, groups }) =>
        [nodes, edges, groups].map(items => new Map(items.map(item => [item.id, item])));
      if (doc.store.pendingStructs || doc.store.pendingDs ||
          !doc.getMap("workflowMetadata").get("initialized") ||
          !Buffer.from(Y.encodeStateVector(doc)).equals(Buffer.from(snapshot.stateVector)) ||
          !isDeepStrictEqual(byId(projectYjsGraph(doc)), byId(storedGraph)) ||
          projectComments(boardId, doc).length !== 0) {
        throw new BoardPersistenceError("COMMENT_PROJECTION_NOT_READY", "Initial snapshot could not be verified.", 409);
      }
      await this.activateCommentProjection(connection, boardId, { boardRevision: Number(board.revision), throughUpdateSeq: 0 });
    } finally { doc.destroy(); }
  }
  async recordMetadata(db,actor,id,action,before,detail) { if(!actor.anonymousDev&&!actor.anonymousGuest)await this.journal?.append(db,{actor,id,type:"board",action,before,detail}); }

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
      const before=actor.anonymousDev?null:await this.journal?.capture(connection,'board',boardId);
      if (!board.direct_team_id) await checkBoardName(connection, board.project_id, board.owner_user_id, normalized, board.id);
      await this.repository.renameBoard(connection, boardId, normalized);
      await this.recordMetadata(connection,actor,boardId,'board.renamed',before,{nameChanged:true});
      return { id: boardId, name: normalized, revision: Number(board.revision) + 1 };
    }, { nameWrite: true });
  }

  async updateBoardSettings(boardId, input, rawActor) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const actor = requireActor(rawActor);
    if (actor.anonymousGuest) throw forbidden();
    const name = typeof input?.name === 'string' ? input.name.trim() : '';
    const description = typeof input?.description === 'string' ? input.description : null;
    const priority = input?.priority ?? null;
    if (!name || name.length > 120 || description === null || description.length > 400 || ![null, 'high', 'medium', 'low'].includes(priority)) throw new BoardPersistenceError('INVALID_BOARD_SETTINGS', 'Board settings are invalid.');
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError('BOARD_NOT_FOUND', 'Board was not found.', 404);
      if (typeof actor.authorizeBoard !== 'function' || !(await actor.authorizeBoard(connection, boardId, 'board:edit'))) throw forbidden();
      if (!board.direct_team_id) await checkBoardName(connection, board.project_id, board.owner_user_id, name, board.id);
      await this.repository.updateBoardSettings(connection, boardId, name, description, priority);
      return { id: boardId, name, description, priority, revision: Number(board.revision) + 1 };
    }, { nameWrite: true });
  }

  async deleteBoard(boardId, rawActor) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const actor = requireActor(rawActor);
    if (actor.anonymousGuest) throw forbidden();
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (typeof actor.authorizeBoard !== "function" || !(await actor.authorizeBoard(connection, boardId, "board:delete"))) throw forbidden();
      const before=actor.anonymousDev?null:await this.journal?.capture(connection,'board',boardId);
      await this.repository.softDeleteBoard(connection, boardId);
      await this.repository.revokeAutomation?.(connection, boardId);
      await this.recordMetadata(connection,actor,boardId,'board.deleted',before);
      return { id: boardId, deleted: true };
    });
  }

  async exportBoardJson(boardId, rawActor, { includePinnedData = false } = {}) {
    const loaded = await this.loadReactFlowBoardGraph(boardId, rawActor, "board:edit");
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
    for (const node of graph.nodes) node.data.label ??= "";
    assertJsonSize(graph);
    // Store the same durable graph as template creation. UI selection flags
    // are transient and Yjs derives the grouped state and optional label.
    const { projectedGraph, ...snapshot } = initialYjsSnapshot(graph, {
      includeProjection: Boolean(this.activateCommentProjection),
    });
    if (projectedGraph && ["nodes", "edges", "groups"].some(key =>
      projectedGraph[key].length !== graph[key].length)) {
      throw new BoardPersistenceError("INVALID_BOARD_TRANSFER", "Graph projection would lose board data.", 422);
    }
    if (projectedGraph) assertJsonSize(projectedGraph);
    const modules = splitReactFlowBoardGraph(projectedGraph ?? graph);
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
      await this.yjsRepository.saveSnapshot(connection, {
        boardId: id, ...snapshot, expectedRevision: 0, throughUpdateSeq: 0,
      });
      if (this.activateCommentProjection) await this.#activateNewBoard(connection, id);
      await this.recordMetadata(connection,actor,id,'board.imported',null);
      return { board: { ...board, id, project_id: targetProjectId, name: imported.board.name }, boardId: id, moduleRevisions };
    }, { nameWrite: true });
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
      await this.recordMetadata(connection,actor,id,'board.created',null);
      return { ...board, project_id: targetProjectId, revision: input.workflow ? 2 : 1 };
    }, { nameWrite: true });
  }

  async createReactFlowBoard(input, rawActor) {
    const actor = requireActor(rawActor);
    if (actor.anonymousGuest) throw forbidden();
    if (!this.yjsRepository) throw persistenceUnavailable();
    const requestedTeamId = input?.teamId ?? input?.team_id;
    const requestedProjectId = input?.projectId ?? input?.project_id;
    if (requestedTeamId != null && (typeof requestedTeamId !== "string" || !requestedTeamId.trim() || requestedProjectId == null || actor.anonymousDev)) {
      throw new BoardPersistenceError("INVALID_PROJECT_ID", "團隊白板必須指定所屬專案。");
    }
    if (requestedProjectId != null && (typeof requestedProjectId !== "string" || !requestedProjectId.trim())) {
      throw new BoardPersistenceError("INVALID_PROJECT_ID", "請選擇有效專案。");
    }
    if ((!actor.anonymousDev && !actor.personalBoard && (typeof input?.projectId !== "string" || !input.projectId.trim())) || (input?.projectId && input.projectId.length > 128)) {
      throw new BoardPersistenceError("INVALID_PROJECT_ID", "A permitted target Project ID is required.");
    }
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name || name.length > 120) throw new BoardPersistenceError("INVALID_BOARD_NAME", "Board name must contain 1 to 120 characters.");
    const metadata = input.metadata ?? {};
    assertJsonSize(metadata, 64 * 1024);
    const rawGraph = input.graph ?? { nodes: [], edges: [], groups: [] };
    const graph = { ...rawGraph, groups: rawGraph.groups ?? [] };
    let parts = splitReactFlowBoardGraph(graph);
    assertJsonSize(graph);
    const { projectedGraph, ...snapshot } = initialYjsSnapshot(graph, {
      includeProjection: Boolean(this.activateCommentProjection),
    });
    if (projectedGraph) parts = splitReactFlowBoardGraph(projectedGraph);
    const moduleData = { canvas: parts.canvas, workflow: parts.workflow };
    const id = "board-" + randomUUID();
    const targetProjectId = actor.anonymousDev ? null : requestedProjectId ?? null;
    return this.repository.transaction(async connection => {
      if (typeof actor.authorizeProjectCreate !== "function") throw persistenceUnavailable();
      if (!(await actor.authorizeProjectCreate(connection, targetProjectId, "board:create", requestedTeamId ?? null))) throw forbidden();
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
      await this.yjsRepository.saveSnapshot(connection, {
        boardId: id, ...snapshot, expectedRevision: 0, throughUpdateSeq: 0,
      });
      if (this.activateCommentProjection) {
        await this.#activateNewBoard(connection, id);
      }
      await this.recordMetadata(connection,actor,id,'board.created',null);
      return { board: { ...board, id, project_id: targetProjectId, name }, boardId: id, moduleRevisions };
    }, { nameWrite: true });
  }

  async loadBoard(boardId, rawActor, requiredAction = "board:read") {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const actor = requireActor(rawActor);
    if (typeof actor.authorizeBoard !== "function") throw persistenceUnavailable();
    return this.repository.transaction(async connection => {
      const board = await this.repository.lockBoard(connection, boardId);
      if (!board) throw new BoardPersistenceError("BOARD_NOT_FOUND", "Board was not found.", 404);
      if (!(await actor.authorizeBoard(connection, boardId, requiredAction))) throw forbidden();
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

  async #readRecoveryJournal(connection, boardId, snapshot, pageSize) {
    const updates = [];
    let cursor = Number(snapshot?.throughUpdateSeq ?? 0);
    for (;;) {
      const page = await this.yjsRepository.listUpdatesAfter(connection, boardId, cursor, pageSize);
      for (const row of page) {
        const seq = Number(row.updateSeq);
        if (!Number.isSafeInteger(seq) || seq <= cursor) throw new Error("Invalid Yjs recovery cursor");
        cursor = seq;
        updates.push(row);
      }
      if (page.length < pageSize) return { updates, cursor };
    }
  }

  async #verifyRecoveredComments(connection, boardId, snapshot, journal, projectionState) {
    const conflict = () => new BoardPersistenceError(
      "YJS_RECOVERY_CONFLICT", "Activated board comment history does not match the stored projection.", 409,
    );
    if (!snapshot || journal.cursor < projectionState.throughUpdateSeq) throw conflict();
    const doc = new Y.Doc();
    try {
      let projected;
      try {
        Y.applyUpdate(doc, new Uint8Array(snapshot.stateUpdate));
        for (const row of journal.updates) Y.applyUpdate(doc, new Uint8Array(row.updateData));
        if (doc.store.pendingStructs || doc.store.pendingDs) throw conflict();
        projected = projectComments(boardId, doc);
      } catch {
        throw conflict();
      }

      const stored = [];
      let cursor;
      try {
        do {
          const page = await this.commentRepository.listComments(connection, boardId, { limit: 500, cursor });
          for (const row of page.items) stored.push(row);
          cursor = page.nextCursor;
        } while (cursor);
        // The verified membership FK is owned by the server, not encoded as trusted Yjs data.
        const { missing, different, extra } = compareCommentRows(boardId, projected, stored, { includeMembership: false });
        if (missing.length || different.length || extra.length) throw conflict();
      } catch (error) {
        if (error.code === "INVALID_COMMENT_PROJECTION") throw conflict();
        throw error;
      }
    } finally { doc.destroy(); }
  }

  /** Maintenance only. The CLI requires other writers to be stopped. */
  async reconcileHistoricalComments(boardId, { apply = false, confirmCommit = false, evidence } = {}) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    let mayHaveCommitted = false;
    try {
      return await this.repository.transaction(async connection => {
        const start = performance.now();
        const board = await this.repository.lockBoard(connection, boardId);
        const metrics = { lockWaitMs: performance.now() - start };
        if (!board) return { status: "skipped", reason: "missing-or-deleted" };
        const active = await this.#readProjectionState(connection, boardId, board);
        const snapshot = await this.yjsRepository.loadSnapshot(connection, boardId, { boundBytes: true });
        const conflict = code => new BoardPersistenceError(code, "Historical comment maintenance stopped for this board.", 409);
        const base = Number(snapshot?.throughUpdateSeq);
        if (!snapshot || !Number.isSafeInteger(base) || base < 0 || !Number.isSafeInteger(Number(snapshot.revision)) ||
            Number(snapshot.revision) < 1 || !Number.isSafeInteger(Number(board.revision)) || Number(board.revision) < 1) {
          throw conflict("HISTORY_BASELINE_MISSING");
        }
        const modules = await this.repository.listModules(connection, boardId);
        const byType = new Map(modules.map(module => [module.type, module]));
        const canvas = byType.get("canvas"), workflow = byType.get("workflow");
        if (![canvas, workflow].every(module => Number.isSafeInteger(module?.revision) && module.revision >= 1)) {
          throw conflict("HISTORY_BASELINE_MISSING");
        }
        const doc = new Y.Doc();
        try {
          const replayStart = performance.now();
          let cursor = base;
          if (!snapshot.stateUpdate || !snapshot.stateVector) throw conflict("HISTORY_RESOURCE_LIMIT");
          metrics.snapshotBytes = snapshot.stateUpdate.byteLength;
          const historyDigest = !active && evidence ? beginCommentHistoryDigest(boardId, Number(board.revision), snapshot) : null;
          metrics.journalBytes = 0;
          metrics.journalRows = 0;
          try {
            Y.applyUpdate(doc, new Uint8Array(snapshot.stateUpdate));
            if (doc.store.pendingStructs || doc.store.pendingDs ||
                !Buffer.from(Y.encodeStateVector(doc)).equals(Buffer.from(snapshot.stateVector))) throw conflict("HISTORY_INVALID");
          } catch { throw conflict("HISTORY_INVALID"); }
          for (;;) {
            // MEDIUMBLOB bounds the wire size of a four-record page to <64 MiB.
            const page = await this.yjsRepository.listUpdatesAfter(connection, boardId, cursor, 4, { includeHash: true });
            for (const row of page) {
              const seq = Number(row.updateSeq);
              const updateHash = createHash("sha256").update(row.updateData).digest();
              if (!Number.isSafeInteger(seq) || seq <= cursor || !updateHash.equals(row.updateHash)) throw conflict("HISTORY_INVALID");
              if (historyDigest) addCommentHistoryUpdate(historyDigest, seq, updateHash);
              cursor = seq;
              metrics.journalRows++;
              metrics.journalBytes += row.updateData.byteLength;
              if (metrics.journalBytes > 128 * 1024 * 1024) throw conflict("HISTORY_RESOURCE_LIMIT");
              try { Y.applyUpdate(doc, new Uint8Array(row.updateData)); }
              catch { throw conflict("HISTORY_INVALID"); }
            }
            if (page.length < 4) break;
          }
          metrics.replayMs = performance.now() - replayStart;
          if (doc.store.pendingStructs || doc.store.pendingDs ||
              !doc.getMap("workflowMetadata").get("initialized") ||
              cursor < (active?.throughUpdateSeq ?? 0) ||
              cursor !== await this.yjsRepository.getCommittedWatermark(connection, boardId)) throw conflict("HISTORY_INVALID");
          const graph = mergeReactFlowBoardGraph(canvas.data, workflow.data);
          const ordered = value => Object.fromEntries(Object.entries(value).map(([key, rows]) =>
            [key, rows.slice().sort((a, b) => a.id.localeCompare(b.id))]));
          const baseline = initialYjsSnapshot(graph);
          const reference = new Y.Doc();
          try {
            Y.applyUpdate(reference, baseline.stateUpdate);
            if (!isDeepStrictEqual(ordered(projectYjsGraph(doc)), ordered(projectYjsGraph(reference)))) {
              throw conflict("HISTORY_GRAPH_MISMATCH");
            }
          } finally { reference.destroy(); }
          const projected = projectComments(boardId, doc);
          metrics.projectedRows = projected.length;
          let maxProjectedBytes = 0;
          metrics.commentBytes = 0;
          for (const row of projected) {
            const bytes = Buffer.byteLength(JSON.stringify(row));
            maxProjectedBytes = Math.max(maxProjectedBytes, bytes);
            metrics.commentBytes += bytes;
          }
          if (metrics.commentBytes > 128 * 1024 * 1024) throw conflict("HISTORY_RESOURCE_LIMIT");

          const sqlStart = performance.now();
          const limit = await this.commentRepository.historicalPageSize(connection, boardId, maxProjectedBytes);
          const compare = async () => {
            const stored = [];
            let bytes = 0;
            let next;
            do {
              const page = await this.commentRepository.listComments(connection, boardId, { limit, cursor: next });
              for (const row of page.items) {
                bytes += Buffer.byteLength(JSON.stringify(row));
                if (bytes > 128 * 1024 * 1024) throw conflict("HISTORY_RESOURCE_LIMIT");
                stored.push(row);
              }
              next = page.nextCursor;
            } while (next);
            const difference = compareCommentRows(boardId, projected, stored, { includeMembership: false });
            const issues = [
              ...difference.extra.map(row => ({ commentId: row.comment_id, type: "extra" })),
              ...difference.different.map(({ expected, stored }) => ({
                commentId: expected.comment_id, type: "different",
                fields: commentColumns.filter(key => key !== "user_account_id" && !isDeepStrictEqual(expected[key], stored[key])),
              })),
              ...(!active ? stored.filter(row => row.user_account_id !== null).map(row => ({
                commentId: row.comment_id, type: "unverified-membership", fields: ["user_account_id"],
              })) : []),
              ...(active ? difference.missing.map(row => ({ commentId: row.comment_id, type: "missing" })) : []),
            ];
            if (issues.length) {
              throw Object.assign(conflict("HISTORY_PROJECTION_CONFLICT"), { issues });
            }
            return { missing: difference.missing };
          };
          const { missing } = await compare();
          const receipt = { boardRevision: Number(board.revision), throughUpdateSeq: cursor };
          if (!active) {
            if (!evidence) throw conflict("HISTORY_EVIDENCE_REQUIRED");
            if (evidence.boardRevision !== receipt.boardRevision ||
                evidence.throughUpdateSeq !== receipt.throughUpdateSeq ||
                evidence.sha256 !== historyDigest.digest("hex")) {
              throw conflict("HISTORY_EVIDENCE_MISMATCH");
            }
          }
          if (apply && !active && !confirmCommit) {
            await this.commentRepository.insertHistoricalMissing(connection, missing);
            if ((await compare()).missing.length) throw conflict("HISTORY_PROJECTION_CONFLICT");
            await this.activateCommentProjection(connection, boardId, receipt);
            mayHaveCommitted = true;
          }
          metrics.sqlMs = performance.now() - sqlStart;
          metrics.lockHeldMs = performance.now() - start - metrics.lockWaitMs;
          metrics.rssBytes = process.memoryUsage().rss;
          return {
            status: active ? "reconciled" : apply && !confirmCommit ? "activated" : "ready",
            activated: Boolean(active || apply && !confirmCommit),
            missing: missing.length, ...receipt, metrics,
          };
        } finally { doc.destroy(); }
      });
    } catch (error) {
      if (mayHaveCommitted) {
        throw new BoardPersistenceError("HISTORY_COMMIT_UNKNOWN", "The activation commit result needs verification.", 503);
      }
      throw error;
    }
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
      const journal = await this.#readRecoveryJournal(connection, boardId, snapshot, pageSize);
      const { updates } = journal;
      const projectionState = await this.#readProjectionState(connection, boardId, board);
      if (projectionState) await this.#verifyRecoveredComments(connection, boardId, snapshot, journal, projectionState);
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
      await this.#requireCollaborativeWrite(connection, boardId, board);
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
      await this.#requireCollaborativeWrite(connection, boardId, board);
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

  async persistCollaborativeUpdate(boardId, update, envelopes, expectedRevisions, rawActor, commentChange) {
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

      // Same owner/manager capability used by the board ACL. Recheck under
      // the board lock, even before activation and for a duplicate receipt.
      if (commentChange?.requiresOwner && (actor.anonymousDev || actor.anonymousGuest ||
          !(await actor.authorizeBoard(connection, boardId, "board:manage")))) throw forbidden();

      // An identical journal entry means the previous transaction committed
      // both its module projections and update. Return its receipt so the room
      // can safely retry apply/broadcast after a process-local failure.
      const existing = await this.yjsRepository.findUpdate(connection, boardId, update);
      const projectionState = await this.#readProjectionState(connection, boardId, board);
      if (existing) {
        const moduleRevisions = {};
        for (const item of prepared) {
          const current = await this.repository.getModule(connection, boardId, item.type);
          moduleRevisions[item.type] = current?.revision ?? 0;
        }
        return {
          ...existing,
          ...(projectionState && {
            commentJournal: Number(existing.updateSeq) <= projectionState.throughUpdateSeq ? "pre-activation" : "post-activation",
          }),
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
      // null is a verified graph-only update; an omitted argument is a raw caller.
      if (projectionState && commentChange === undefined) {
        throw new BoardPersistenceError("COLLABORATIVE_WRITE_REQUIRED", "An activated board requires a verified collaborative update.", 409);
      }
      if (commentChange && projectionState) {
        const currentRevision = Number(board.revision);
        const { boardRevision, throughUpdateSeq } = commentChange;
        const stale = () => new BoardPersistenceError(
          "REVISION_CONFLICT", "Comment room is behind the committed board; reload before saving.", 409,
        );
        if (!Number.isSafeInteger(currentRevision) || !Number.isSafeInteger(boardRevision) || boardRevision > currentRevision ||
            !Number.isSafeInteger(throughUpdateSeq) || throughUpdateSeq < projectionState.throughUpdateSeq) throw stale();
        // Module revisions already matched under this lock. If the board revision
        // advanced (e.g. rename), also verify the per-board journal boundary.
        if (boardRevision !== currentRevision &&
            throughUpdateSeq !== await this.yjsRepository.getCommittedWatermark(connection, boardId)) throw stale();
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
      if (commentChange && projectionState) {
        if (receipt.duplicate || !Number.isSafeInteger(Number(receipt.updateSeq)) ||
            Number(receipt.updateSeq) <= projectionState.throughUpdateSeq) {
          throw new BoardPersistenceError("REVISION_CONFLICT", "Comment update has no new journal receipt.", 409);
        }
        const { before, after } = commentChange.project();
        await this.commentRepository.applyChanges(connection, boardId, before, after, {
          verifiedAuthors: commentChange.verifiedAuthors,
          actorId: actor.userId, updateSeq: receipt.updateSeq,
        });
      }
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

  async loadReactFlowBoardGraph(boardId, actor, requiredAction = "board:read") {
    const loaded = await this.loadBoard(boardId, actor, requiredAction);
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
      await this.#requireCollaborativeWrite(connection, boardId, board);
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
      await this.#requireCollaborativeWrite(connection, boardId, board);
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
      const projectionState = await this.#readProjectionState(connection, boardId, board);
      if (projectionState) {
        const stored = await this.yjsRepository.loadSnapshot(connection, boardId);
        if (!stored) throw new BoardPersistenceError("YJS_RECOVERY_CONFLICT", "Activated board is missing a snapshot.", 409);
        const durable = new Y.Doc();
        const candidate = new Y.Doc();
        try {
          Y.applyUpdate(durable, new Uint8Array(stored.stateUpdate));
          let cursor = Number(stored.throughUpdateSeq);
          for (;;) {
            const page = await this.yjsRepository.listUpdatesAfter(connection, boardId, cursor, 1000);
            for (const update of page) {
              cursor = Number(update.updateSeq);
              Y.applyUpdate(durable, new Uint8Array(update.updateData));
            }
            if (page.length < 1000) break;
          }
          Y.applyUpdate(candidate, new Uint8Array(snapshot.stateUpdate));
          if (cursor < projectionState.throughUpdateSeq || cursor !== snapshot.throughUpdateSeq ||
              durable.store.pendingStructs || durable.store.pendingDs ||
              candidate.store.pendingStructs || candidate.store.pendingDs ||
              !Buffer.from(Y.encodeStateAsUpdate(durable)).equals(Buffer.from(Y.encodeStateAsUpdate(candidate))) ||
              !Buffer.from(Y.encodeStateVector(durable)).equals(Buffer.from(snapshot.stateVector))) {
            throw new BoardPersistenceError("YJS_RECOVERY_CONFLICT", "Snapshot does not match the committed journal.", 409);
          }
        } finally { durable.destroy(); candidate.destroy(); }
      }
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
      const projectionState = await this.#readProjectionState(connection, boardId, board);
      const storedSnapshot = projectionState || afterUpdateSeq === 0
        ? await this.yjsRepository.loadSnapshot(connection, boardId) : null;
      if (projectionState) {
        const journal = await this.#readRecoveryJournal(connection, boardId, storedSnapshot, 1000);
        await this.#verifyRecoveredComments(connection, boardId, storedSnapshot, journal, projectionState);
      }
      const snapshot = afterUpdateSeq === 0 ? storedSnapshot : null;
      const cursor = snapshot ? Number(snapshot.throughUpdateSeq) : afterUpdateSeq;
      const updates = await this.yjsRepository.listUpdatesAfter(connection, boardId, cursor, limit);
      return { snapshot, updates };
    });
  }
}
