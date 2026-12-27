import { withRequestDiagnostics, flushDiagnostics, diagnostic, observeServer } from "./diagnostics/log.js";
import { attachRunEventsGateway } from "./runEventsGateway.js";
import { processWebSocketQuotas } from './webSocketQuotas.js';
import { authorizeBoardSession } from "./accountSessions.js";
import { createMetadataFeed } from "./metadataFeed.js";
import { readJsonBody } from "./readJsonBody.js";
import { RunStore, boardRunCapacity, validExecutionSession } from "./runStore.js";
import { requiresWriteConfirmation } from "./boardModules/executionSnapshot.js";
import { createMemberBoardAclAdapter, allowsLocalExecutionDev, isPublicExecutionRoute } from "./boardModules/memberAccessPolicy.js";
import { createBoardRunHandler } from "./boardModules/boardRunHandler.js";
import { createWorkflowTriggers } from "./boardModules/workflowTriggers.js";
import { createDiscordConnections } from "./boardModules/discordConnections.js";
import { createWorkflowSchedules } from "./boardModules/workflowSchedules.js";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import {
  planExecutionTarget,
  runWorkflow,
  validateGraph,
  runNodeStep,
} from "../../worker/src/engine.js";
import { publicHttpFetch } from "../../worker/src/publicHttp.js";
import mysql from "mysql2/promise";
import { createMysqlPoolOptions } from "./mysqlConfig.js";
import { assertSchemaVersion, isOfflineExecutionDev, schemaVersion } from "./schemaContract.js";
import { createBoardPersistenceService } from "./boardModules/index.js";

const runs = new RunStore();
const boardRuns = new RunStore(boardRunCapacity());
const publicRuns = new RunStore({ ttlMs: 5 * 60_000, maxRuns: 8, maxActive: 2, maxRunBytes: 8_000_000, maxBytes: 16_000_000 });
const port = Number(process.env.API_PORT || 3001);
const host = process.env.EXECUTION_BIND_HOST ?? "127.0.0.1";
if (process.env.OVERDRIVE_LOCAL_EXECUTION_DEV === "1" && process.env.NODE_ENV === "development" && !["127.0.0.1", "::1", "localhost"].includes(host)) throw new Error("Local development execution must bind to loopback.");
const publicNodeTypes = new Set(["manualTrigger", "httpRequest", "filter", "set", "sort", "limit", "if", "output", "splitOut", "stickyNote"]);
const mysqlPool = mysql.createPool(createMysqlPoolOptions());
const offlineExecutionDev = isOfflineExecutionDev(process.env, host);
const boardPersistence = createBoardPersistenceService(mysqlPool);
// Match Main API ACL for personal and project boards; anonymous development remains separate.
const boardAclAdapter = createMemberBoardAclAdapter(mysqlPool);
const anonymousDevAdapter = null;
if (process.env.OVERDRIVE_ANONYMOUS_DEV === '1') throw Error('S14 removed database-backed anonymous development sessions.');

const activeAccessChecks=new Set();
function watchBoardDeletion(boardId, controller, request, principal) {
  let pending=null;
  const check=()=>{
    if(controller.signal.aborted)return Promise.resolve(false);
    if(pending)return pending;
    pending=(async()=>{
      try{
        const allowed = await boardPersistence.repository.transaction(connection => authorizeBoardSession({
          adapter: boardAclAdapter, getSession: (db, req) => boardAclAdapter.getSession(db, req),
          connection, request, expected: principal, boardId, action: "workflow:execute", revalidate: true,
        }));
        if(!allowed)controller.abort();
      }catch{controller.abort();}
      return !controller.signal.aborted;
    })().finally(()=>{pending=null;});
    return pending;
  };
  void check();
  const timer=setInterval(()=>{void check();},1500);timer.unref?.();
  const registration={userId:principal.id,check};activeAccessChecks.add(registration);
  const stop=()=>{clearInterval(timer);activeAccessChecks.delete(registration);};
  stop.check=check;return stop;
}
const boardExecutionOrigins = new Set(anonymousDevAdapter
  ? anonymousDevAdapter.allowedOrigins
  : [
  ...(process.env.EXECUTION_ALLOWED_ORIGINS ?? "").split(",").map(value => value.trim()),
  process.env.GOOGLE_OAUTH_FRONTEND_URL ?? "",
  ...(process.env.OVERDRIVE_BOARD_ALLOWED_ORIGINS ?? "").split(",").map(value => value.trim()),
  ...(process.env.NODE_ENV !== "production" ? ["http://localhost:5173", "http://127.0.0.1:5173"] : []),
].filter(Boolean));
const json = (res, status, value) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(value));
};
const discord = createDiscordConnections({ pool: mysqlPool, acl: boardAclAdapter, origins: boardExecutionOrigins, json });
const handleBoardRun = createBoardRunHandler({ mysqlPool, boardPersistence, boardAclAdapter, anonymousDevAdapter, discord,
  boardExecutionOrigins, runStore: boardRuns, watchBoardDeletion, json });
const triggers = createWorkflowTriggers({ pool: mysqlPool, repository: boardPersistence.repository,
  acl: boardAclAdapter, runStore: boardRuns, origins: boardExecutionOrigins, json, discord });
const schedules = createWorkflowSchedules({ pool: mysqlPool, repository: boardPersistence.repository,
  acl: boardAclAdapter, runStore: boardRuns, origins: boardExecutionOrigins, json, discord });
const pruneTimer = setInterval(() => { for (const store of [runs, publicRuns, boardRuns]) store.prune(); }, 30_000);
pruneTimer.unref();
function publicNode(node) {
  if (!node || !publicNodeTypes.has(node.type)) throw Error("公開白板不支援此節點類型。");
  const config = node.data?.config ?? {};
  for (const entries of [config.fields, config.conditions]) {
    if (Array.isArray(entries) && entries.length > 16) {
      throw Error("公開節點最多支援 16 個欄位或條件。");
    }
  }
  if (node.type !== "httpRequest") return node;
  const headers = config.headers ?? [];
  // Match the Worker default and case normalization without admitting write methods.
  if (String(config.method || "GET").toUpperCase() !== "GET" || config.bodyEnabled || !Array.isArray(headers)) {
    throw Error("公開 HTTP Request 支援任意 HTTP(S) 網址的 GET 請求，不支援 Request Body。");
  }
  return node;
}

async function publicFetch(url, init) {
  return publicHttpFetch(new URL(String(url)), init);
}

const server = createServer(withRequestDiagnostics(async (req, res) => {
  let url;
  try { url = new URL(req.url ?? "/", "http://localhost"); }
  catch { return json(res, 400, { error: "Invalid request URL" }); }
  const connections = /^\/api\/boards\/([^/]+)\/discord-connections$/.exec(url.pathname);
  if (connections) {
    if (offlineExecutionDev) return json(res, 503, { code: "DISCORD_UNAVAILABLE" });
    return discord.handle(req, res, connections[1]);
  }
  const manage = /^\/api\/boards\/([^/]+)\/trigger$/.exec(url.pathname);
  const hook = /^\/api\/webhooks\/([^/]+)\/([a-z0-9_-]{1,64})$/.exec(url.pathname);
  if (manage || hook) {
    if (offlineExecutionDev) return json(res, 503, { code: "TRIGGER_UNAVAILABLE" });
    return triggers.handle(req, res, url, (manage ?? hook)[1], hook?.[2]);
  }
  const schedule = /^\/api\/boards\/([^/]+)\/schedule$/.exec(url.pathname);
  if (schedule) {
    if (offlineExecutionDev) return json(res, 503, { code: "TRIGGER_UNAVAILABLE" });
    return schedules.handle(req, res, schedule[1]);
  }
  // Legacy contract is available only in an explicitly enabled, loopback development process.
  const localDev = allowsLocalExecutionDev(process.env, req);
  if (isPublicExecutionRoute(url.pathname) && !localDev) return json(res, 410, { error: "公開 Workflow 執行已停用。" });
  const publicRequest = /^\/api\/public\/(?:steps|runs(?:\/[a-z0-9-]+(?:\/cancel)?)?)$/i.test(url.pathname);
  const boardRunRequest = /^\/api\/boards\/[^/]+\/(?:steps|runs(?:\/[^/]+(?:\/cancel)?)?)$/i.test(url.pathname);
  if (!boardRunRequest && url.pathname !== "/health" && !localDev)
    return json(res, 403, { error: "本機執行僅限明確啟用的隔離開發模式。" });
  const runStore = publicRequest ? publicRuns : runs;
  const sessionKey = req.headers["x-execution-session"];
  const owner = validExecutionSession(sessionKey) ? { kind: publicRequest ? "public" : "local", id: sessionKey } : null;
  const localHost = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;
  const { host, origin } = req.headers;
  if (!publicRequest && !boardRunRequest && (!localHost.test(host ?? "") ||
      (origin && !/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin)) ||
      req.headers["cf-ray"] || req.headers["x-forwarded-host"])) {
    return json(res, 403, { error: "Execution is available from the local workspace only" });
  }
  const pathname = publicRequest ? url.pathname.replace("/api/public/", "/api/") : url.pathname;
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "http://127.0.0.1:5173",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "Content-Type, X-Execution-Session",
    });
    return res.end();
  }
  if (url.pathname === "/health") {
    if (offlineExecutionDev) return json(res, 200, { ok: true, mode: "offline-development", schemaVersion: null });
    try { await mysqlPool.query("SELECT 1"); }
    catch { return json(res, 503, { ok: false, database: "down" }); }
    return json(res, 200, { ok: true, database: "up", schemaVersion });
  }
  const boardRunMatch = url.pathname.match(/^\/api\/boards\/([^/]+)\/runs(?:\/([^/]+)(\/cancel)?)?$/);
  const boardStepMatch = url.pathname.match(/^\/api\/boards\/([^/]+)\/steps$/);
  if (boardRunMatch || boardStepMatch) {
    if (offlineExecutionDev) {
      try { await assertSchemaVersion(mysqlPool); }
      catch { return json(res, 503, { error: "S04 schema unavailable or incompatible" }); }
    }
    return boardRunMatch ? handleBoardRun(req, res, boardRunMatch) : handleBoardRun(req, res, boardStepMatch, { step: true });
  }
  // This demo API is intentionally loopback-only, not production authentication.
  if (pathname === "/api/runs/history" && req.method === "GET") {
    const workflowId = url.searchParams.get("workflowId");
    if (!owner || !workflowId) return json(res, 400, { code: "INVALID_EXECUTION_SESSION", error: "Invalid execution session or workflow" });
    return json(res, 200, { runs: runStore.history(owner, workflowId) });
  }
  const found = pathname.match(/^\/api\/runs\/([a-z0-9-]+)(\/cancel)?$/i);
  if (found) {
    const run = runStore.get(found[1], owner);
    if (!run) return json(res, 404, { code: "RUN_NOT_FOUND", error: "Run not found" });
    if (req.method === "GET" && !found[2]) return json(res, 200, run);
    if (req.method === "POST" && found[2]) {
      return json(res, 202, runStore.cancel(found[1], owner));
    }
  }
  if (req.method === "POST" && pathname === "/api/steps") {
    try {
      const { node, inputItems, confirmWrites } = await readJsonBody(req, publicRequest ? 128_000 : 1_000_000, { tooLarge: "Step payload too large", empty: " " });
      const controller = new AbortController();
      res.once("close", () => controller.abort());
      if (runStore.active.size >= runStore.maxActive) {
        return json(res, 429, { code: "RUN_BUSY", error: "執行忙碌中，請稍後再試。" });
      }
      const stepNode = publicRequest ? publicNode(node) : node;
      if (requiresWriteConfirmation([stepNode]) && confirmWrites !== true) return json(res, 409, { code: "CONFIRM_WRITES", error: "這次測試可能會發送修改外部資料的 HTTP 請求，是否繼續？" });
      const stepId = randomUUID();
      if (!runStore.reserveStep(stepId, controller)) return json(res, 429, { code: "RUN_BUSY", error: "執行忙碌中，請稍後再試。" });
      const result = await runNodeStep(stepNode, inputItems, {
        signal: controller.signal,
        fetchImpl: publicFetch,
        allowAnyHost: publicRequest,
        usePinnedData: !publicRequest,
      }).finally(() => runStore.finish(stepId));
      if (Buffer.byteLength(JSON.stringify(result)) > runStore.maxRunBytes) {
        return json(res, 413, { code: "RUN_RESULT_LIMIT", error: "單節點結果超過大小上限。" });
      }
      if (!res.destroyed) return json(res, 200, result);
    } catch (e) {
      if (res.destroyed) return;
      return json(res, e.status === 413 ? 413 : 400, {
        ...(e.code ? { code: e.code } : {}),
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  if (req.method === "POST" && pathname === "/api/runs") {
    try {
      const payload = await readJsonBody(req, publicRequest ? 128_000 : 1_000_000, { tooLarge: "Workflow payload too large", empty: " " });
      if (publicRequest) {
        if (!Array.isArray(payload.graph?.nodes) || payload.graph.nodes.length > 12 ||
            !Array.isArray(payload.graph?.edges) || payload.graph.edges.length > 24) {
          return json(res, 400, { error: "公開流程上限為 12 個節點與 24 條連線。" });
        }
        if (runStore.active.size >= runStore.maxActive) return json(res, 429, { code: "RUN_BUSY", error: "執行忙碌中，請稍後再試。" });
        payload.graph.nodes = payload.graph.nodes.map(publicNode);
      }
      const errors = validateGraph(payload.graph, payload.triggerId);
      if (errors.length) return json(res, 400, { errors });
      const { targetNodeId } = payload;
      if (!owner || payload.sessionKey !== sessionKey || typeof payload.graph.id !== "string" || !payload.graph.id || payload.graph.id.length > 256) {
        return json(res, 400, { code: "INVALID_EXECUTION_SESSION", error: "Invalid execution session or workflow" });
      }
      let previousRuns = [];
      if (targetNodeId !== undefined) {
        if (!sessionKey || typeof targetNodeId !== "string" || !targetNodeId) {
          return json(res, 400, {
            error: "Invalid execution target or session",
          });
        }
        const scope = planExecutionTarget(
          payload.graph,
          payload.triggerId,
          targetNodeId,
        );
        previousRuns = runStore.history(owner, payload.graph.id, { successfulOnly: true });
        const writes = payload.graph.nodes.filter(
          (node) =>
            scope.has(node.id) &&
            node.type === "httpRequest" &&
            ["POST", "PUT", "PATCH", "DELETE"].includes(
              String(node.data?.config?.method).toUpperCase(),
            ),
        );
        if (writes.length && payload.confirmWrites !== true) {
          return json(res, 409, {
            code: "CONFIRM_WRITES",
            error: "這次測試可能會發送修改外部資料的 HTTP 請求，是否繼續？",
          });
        }
      }
      if (targetNodeId === undefined && requiresWriteConfirmation(payload.graph.nodes) && payload.confirmWrites !== true) return json(res, 409, { code: "CONFIRM_WRITES", error: "這次執行可能會發送修改外部資料的 HTTP 請求，是否繼續？" });
      const id = randomUUID();
      const controller = new AbortController();
      if (!runStore.begin({ id, owner, workflowId: payload.graph.id, targetNodeId, controller })) return json(res, 429, { code: "RUN_BUSY", error: "執行忙碌中，請稍後再試。" });
      void runWorkflow(payload.graph, {
        triggerId: payload.triggerId,
        targetNodeId,
        previousRuns,
        runId: id,
        signal: controller.signal,
        fetchImpl: publicFetch,
        allowAnyHost: publicRequest,
        usePinnedData: !publicRequest,
        immutableEventNodes: true,
        onEvent: run => runStore.update(id, run, { ownedSnapshot: true, immutableNodes: true }),
      }).catch(error => runStore.fail(id, error)).finally(() => runStore.finish(id));
      return json(res, 202, { runId: id });
    } catch (e) {
      return json(res, e.status === 413 ? 413 : 400, { error: e.message, ...(e.code ? { code: e.code } : {}) });
    }
  }
  json(res, 404, { error: "Not found" });
}));
if (!offlineExecutionDev) {
  try { await assertSchemaVersion(mysqlPool, { anonymousDev: Boolean(anonymousDevAdapter) }); }
  catch (error) { diagnostic("database.startup_error", {code:error.code}, "error"); await mysqlPool.end(); throw error; }
}
const runEvents = attachRunEventsGateway(server, {
  startupProbe: process.env.OVERDRIVE_STARTUP_PROBE_TOKEN ? {
    token: process.env.OVERDRIVE_STARTUP_PROBE_TOKEN,
    ttlMs: Number(process.env.OVERDRIVE_STARTUP_PROBE_TTL_MS ?? 180000),
  } : undefined,
  quotas: processWebSocketQuotas,
  boardStore: boardRuns, localStore: runs, allowedOrigins: boardExecutionOrigins,
  localAllowed: request => allowsLocalExecutionDev(process.env, request),
  authorize: async (request, boardId, expected) => {
    if (offlineExecutionDev) return null;
    return boardPersistence.repository.transaction(async connection => {
      const session = await boardAclAdapter.getSession(connection, request);
      if (!session || session.anonymousGuest || session.anonymousDev) return null;
      const allowed = await authorizeBoardSession({
        adapter: boardAclAdapter, getSession: (db, req) => boardAclAdapter.getSession(db, req),
        connection, request, expected: expected ?? session, boardId, action: "board:read", revalidate: true,
      });
      return allowed ? session : null;
    });
  },
});
delete process.env.OVERDRIVE_STARTUP_PROBE_TOKEN;
delete process.env.OVERDRIVE_STARTUP_PROBE_TTL_MS;
const metadataFeed=offlineExecutionDev||anonymousDevAdapter?null:createMetadataFeed(mysqlPool,{
  onBatch:async events=>{const ids=new Set(events.flatMap(e=>e.recipients));runEvents.recheck(ids);await Promise.all([...activeAccessChecks].filter(w=>ids.has(w.userId)).map(w=>w.check()));},
  onError:()=>console.error('[execution metadata] feed unavailable; existing ACL safety check remains active'),
});
metadataFeed?.start();
observeServer(server);
server.listen(port, host, () => {
  if (!offlineExecutionDev) void schedules.start();
  console.log(`Execution API http://${host}:${port}`);
});

async function shutdown() {
  triggers.stop();
  schedules.stop();
  clearInterval(pruneTimer);
  runEvents.close();
  await metadataFeed?.stop();
  for (const store of [runs, publicRuns, boardRuns]) store.abortAll();
  server.close(async () => {
    await mysqlPool.end();
    await flushDiagnostics();
    process.exit(0);
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
