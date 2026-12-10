export class BoardPersistenceError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "BoardPersistenceError";
    this.code = code;
    this.status = status;
  }
}

export const invalidBoardId = () => new BoardPersistenceError("INVALID_BOARD_ID", "Board ID is invalid.");
export const unsupportedModule = (type, version) => new BoardPersistenceError(
  "UNSUPPORTED_MODULE_VERSION", `Unsupported board module ${type}@${version}.`, 422,
);
export const forbidden = () => new BoardPersistenceError("BOARD_FORBIDDEN", "Board access is not authorized.", 403);
export const revisionConflict = () => new BoardPersistenceError("REVISION_CONFLICT", "Board data changed; reload before saving.", 409);
export const persistenceUnavailable = () => new BoardPersistenceError("BOARD_PERSISTENCE_UNAVAILABLE", "Board persistence is not available until server-side project permissions are configured.", 503);
