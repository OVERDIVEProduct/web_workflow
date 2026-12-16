import { readJsonBody } from "../readJsonBody.js";
import { getAccountSession } from "../accountSessions.js";
import { persistenceUnavailable } from "./errors.js";

const json = (res, status, value) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
};

function readJson(req, limit = 8 * 1024 * 1024) {
  return readJsonBody(req, limit, { tooLarge: "Board payload exceeds the 8 MB limit.", invalid: "Board payload must be valid JSON." });
}

export async function handleBoardApiRequest({ req, res, pathname, pool, service, collaborationRooms, aclAdapter, getSession = getAccountSession }) {
  const listing = pathname === "/api/boards" && req.method === "GET";
  const creating = pathname === "/api/boards";
  const importing = pathname === "/api/boards/import";
  const exporting = pathname.match(/^\/api\/boards\/([^/]+)\/export$/);
  const favorite = pathname.match(/^\/api\/boards\/([^/]+)\/favorite$/);
  const match = pathname.match(/^\/api\/boards\/([^/]+)$/);
  if (!listing && !creating && !importing && !exporting && !favorite && !match) return false;
  if (!pool || !service) return false;
  const allowedMethod = listing || exporting ? req.method === "GET" : favorite ? ["PUT", "DELETE"].includes(req.method) : creating || importing ? req.method === "POST"
    : match ? ["GET", "PUT", "PATCH", "DELETE"].includes(req.method) : false;
  if (!allowedMethod) {
    json(res, 405, { error: "Method not allowed" });
    return true;
  }
  try {
    const session = await getSession(pool, req);
    if (!session) {
      if (listing && aclAdapter?.supportsPersonalBoards) { json(res, 200, {boards: []}); return true; }
      json(res, 401, { error: "請先登入。" });
      return true;
    }
    if (typeof aclAdapter?.authorizeBoard !== "function") {
      if (!importing && !creating) {
        const error = persistenceUnavailable();
        json(res, error.status, { error: error.message });
        return true;
      }
    }
    const actor = {
      userId: session.id,
      anonymousDev: session.anonymousDev === true,
      anonymousGuest: session.anonymousGuest === true,
      personalBoard: aclAdapter?.supportsPersonalBoards === true,
      anonymousSessionId: session.anonymousSessionId,
      listBoards: projectId => service.repository.transaction(connection =>
        aclAdapter?.listBoards?.(connection, { userId: session.id, anonymousSessionId: session.anonymousSessionId, email: session.email, projectId }) ?? []),
      authorizeBoard: (connection, id, action) => aclAdapter.authorizeBoard(connection, {
        userId: session.id, email: session.email, anonymousSessionId: session.anonymousSessionId, boardId: id, action,
      }),
      authorizeProjectCreate: (connection, projectId, action) => aclAdapter.authorizeProjectCreate?.(connection, {
        userId: session.id, email: session.email, anonymousSessionId: session.anonymousSessionId, projectId, action,
      }) ?? false,
    };
    if (listing) {
      if (!actor.anonymousDev && typeof aclAdapter?.listBoards !== "function") {
        const error = persistenceUnavailable(); json(res, error.status, { error: error.message }); return true;
      }
      const url = new URL(req.url ?? "/", "http://localhost");
      const projectId = url.searchParams.get("projectId") || undefined;
      let boards = await service.listBoards(actor, { projectId });
      if (session.id && boards.length) {
        const boardIds = boards.map(board => board.id);
        const favorites = await service.repository.transaction(async connection => {
          const [rows] = await connection.execute(
            `SELECT board_id FROM board_favorites WHERE user_account_id = ? AND board_id IN (${boardIds.map(() => "?").join(",")})`,
            [session.id, ...boardIds],
          );
          return new Set(rows.map(row => row.board_id));
        });
        boards = boards.map(board => ({ ...board, isFavorite: favorites.has(board.id) }));
      }
      json(res, 200, { boards }); return true;
    }
    if (favorite) {
      const boardId = decodeURIComponent(favorite[1]);
      if (!session.id) { json(res, 403, { error: "請登入帳號後再收藏白板。" }); return true; }
      const changed = await service.repository.transaction(async connection => {
        const allowed = await aclAdapter.authorizeBoard(connection, {
          userId: session.id, email: session.email, anonymousSessionId: session.anonymousSessionId,
          boardId, action: "board:read",
        });
        if (!allowed) return false;
        if (req.method === "PUT") {
          await connection.execute("INSERT IGNORE INTO board_favorites (user_account_id, board_id) VALUES (?, ?)", [session.id, boardId]);
        } else {
          await connection.execute("DELETE FROM board_favorites WHERE user_account_id = ? AND board_id = ?", [session.id, boardId]);
        }
        return true;
      });
      if (!changed) { json(res, 404, { error: "白板不存在或無法讀取。" }); return true; }
      json(res, 200, { boardId, isFavorite: req.method === "PUT" }); return true;
    }
    if (creating) {
      if (typeof aclAdapter?.authorizeProjectCreate !== "function") {
        const error = persistenceUnavailable();
        json(res, error.status, { error: error.message });
        return true;
      }
      const body = await readJson(req);
      const result = await service.createReactFlowBoard(body, actor);
      json(res, 201, result);
      return true;
    }
    if (importing) {
      if (typeof aclAdapter?.authorizeProjectCreate !== "function") {
        const error = persistenceUnavailable();
        json(res, error.status, { error: error.message });
        return true;
      }
      const body = await readJson(req, 8 * 1024 * 1024 + 64 * 1024);
      const result = await service.importBoardJson({ projectId: body.targetProjectId, document: body.document }, actor);
      json(res, 201, result);
      return true;
    }
    if (exporting) {
      const boardId = decodeURIComponent(exporting[1]);
      const url = new URL(req.url ?? "/", "http://localhost");
      const document = await service.exportBoardJson(boardId, actor, {
        includePinnedData: url.searchParams.get("includePinnedData") === "true",
      });
      json(res, 200, document);
      return true;
    }
    const boardId = decodeURIComponent(match[1]);
    if (req.method === "PATCH") {
      const body = await readJson(req, 16 * 1024);
      const result = await service.renameBoard(boardId, body.name, actor);
      json(res, 200, result); return true;
    }
    if (req.method === "DELETE") {
      const result = await service.deleteBoard(boardId, actor);
      collaborationRooms?.closeBoard?.(boardId);
      json(res, 200, result); return true;
    }
    if (req.method === "GET") {
      const result = await service.loadReactFlowBoardGraph(boardId, actor);
      const moduleRevisions = Object.fromEntries(result.modules.map(module => [module.type, module.revision]));
      const accessRole = service.repository?.transaction && typeof aclAdapter?.getBoardRole === "function"
        ? await service.repository.transaction(connection => aclAdapter.getBoardRole(connection, {
        userId: session.id, email: session.email, anonymousSessionId: session.anonymousSessionId, boardId,
      })) : result.board?.accessRole;
      json(res, 200, { board: { ...result.board, ...(accessRole ? { accessRole } : {}) }, graph: result.graph, moduleRevisions });
      return true;
    }
    const body = await readJson(req);
    if (!body?.graph || !body?.moduleRevisions || typeof body.moduleRevisions !== "object" || Array.isArray(body.moduleRevisions)) {
      json(res, 400, { error: "graph and moduleRevisions are required." });
      return true;
    }
    if (!collaborationRooms?.saveGraph) {
      const error = persistenceUnavailable();
      json(res, error.status, { error: error.message });
      return true;
    }
    const result = await collaborationRooms.saveGraph(boardId, body.graph, body.moduleRevisions, actor);
    json(res, 200, result);
    return true;
  } catch (error) {
    json(res, Number.isInteger(error.status) ? error.status : 500, {
      error: error.status ? error.message : "Board persistence failed.",
      code: error.code,
    });
    return true;
  }
}
