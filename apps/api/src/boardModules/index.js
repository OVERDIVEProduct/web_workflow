import { boardModuleRegistry } from "./moduleRegistry.js";
import { BoardPersistenceService } from "./boardPersistenceService.js";
import { MysqlBoardRepository } from "./mysqlBoardRepository.js";
import { MysqlYjsRepository } from "./mysqlYjsRepository.js";
import { MysqlCommentProjectionState } from "./mysqlCommentProjectionState.js";
import { YjsPersistencePipeline } from "./yjsPersistencePipeline.js";

// Internal API composition only. Do not expose HTTP/WS routes until an ACL adapter is supplied.
export function createBoardPersistenceService(pool, registry = boardModuleRegistry, {journal} = {}) {
  const repository = new MysqlBoardRepository(pool);
  const yjsRepository = new MysqlYjsRepository();
  const projectionState = new MysqlCommentProjectionState();
  return new BoardPersistenceService({
    repository, registry, yjsRepository, journal,
    readCommentProjectionState: projectionState.read.bind(projectionState),
    activateCommentProjection: projectionState.activate.bind(projectionState),
  });
}

export function createBoardYjsPersistencePipeline(service, { apply, broadcast, quotas }) {
  if (!service || typeof service.persistCollaborativeUpdate !== "function") {
    throw new TypeError("A BoardPersistenceService with collaborative persistence is required.");
  }
  return new YjsPersistencePipeline({
    persist: ({ boardId, update, modules, expectedRevisions, actor, commentChange }) =>
      service.persistCollaborativeUpdate(boardId, update, modules, expectedRevisions, actor, commentChange),
    apply,
    broadcast,
    quotas,
  });
}

export { BoardPersistenceError } from "./errors.js";
export { createBoardModuleRegistry, boardModuleRegistry, canvasModuleAdapter, workflowModuleAdapter } from "./moduleRegistry.js";
export { BoardPersistenceService } from "./boardPersistenceService.js";
export { MysqlBoardRepository, isBoardId } from "./mysqlBoardRepository.js";
export { MysqlYjsRepository } from "./mysqlYjsRepository.js";
export { YjsPersistencePipeline, YjsPersistencePipelineError } from "./yjsPersistencePipeline.js";
export { splitReactFlowBoardGraph, mergeReactFlowBoardGraph } from "./reactFlowBoardGraph.js";
