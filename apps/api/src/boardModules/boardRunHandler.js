import { readJsonBody } from "../readJsonBody.js";
import { assertExpectedVersion, validateExpectedVersion, snapshotVersion as getSnapshotVersion, pendingConfirmation } from "./executionSnapshot.js";
import { publicHttpFetch } from "../../../worker/src/publicHttp.js";
import { randomUUID } from "node:crypto";
import { planExecutionTarget, runWorkflow, validateGraph, runNodeStep } from "../../../worker/src/engine.js";
import { getAccountSession, authorizeBoardSession } from "../accountSessions.js";
import { RunStore, boardRunCapacity } from "../runStore.js";
import { boardRunOwner } from "./boardRunOwnership.js";
import { requiresOrigin, isAllowedOrigin } from '../security/requestOrigin.js';

// Manual and automatic runs use the same capacity, cancellation, HTTP guards,
// immutable events and result sharing. Admission and ACL checks stay with callers.
export async function executeStoredRun({ runStore, runId, graph, controller, check, sendDiscord, triggerId, triggerData, targetNodeId, previousRuns = [] }) {
  let status;
  try {
    await runWorkflow(graph, {
      triggerId, triggerData, targetNodeId, previousRuns, runId, signal: controller.signal, beforeTask: check, sendDiscord,
      fetchImpl: async (url, init) => {
        if (check && !await check()) throw Error("白板執行權限已撤銷。");
        return publicHttpFetch(new URL(String(url)), init);
      },
      allowAnyHost: false, usePinnedData: triggerData === undefined, immutableEventNodes: true,
      onEvent: run => runStore.update(runId, run, { ownedSnapshot: true, immutableNodes: true }),
    });
  } catch (error) {
    runStore.fail(runId, error);
  } finally {
    status = runStore.finish(runId);
  }
  return status;
}

// The private Board Run store is deliberately not exposed to the legacy /api/runs routes.
export function createBoardRunHandler({ mysqlPool, boardPersistence, boardAclAdapter, anonymousDevAdapter, discord,
  boardExecutionOrigins, active, watchBoardDeletion, json, runStore = new RunStore({ active, ...boardRunCapacity() }) }) {
  return async function handleBoardRun(req, res, boardRunMatch, { step = false } = {}) {
    if ((requiresOrigin(req, '') || req.headers.origin !== undefined) && !isAllowedOrigin(req, boardExecutionOrigins)) return json(res, 403, { code: 'CSRF_ORIGIN_DENIED' });
    try {
      const getSession = (db, request) => anonymousDevAdapter
        ? anonymousDevAdapter.getSession(db, request)
        : (boardAclAdapter?.getSession ?? getAccountSession)(db, request);
      const session = await getSession(mysqlPool, req);
      if (session?.anonymousGuest) return json(res, 403, { error: "匿名訪客未獲授權執行工作流程。" });
      if (!session) return json(res, 401, { error: "請重新進入白板或登入。" });
      if (typeof boardAclAdapter?.authorizeBoard !== "function") {
        return json(res, 503, { error: "Workflow execution is unavailable until Board ACL integration is configured." });
      }
      if (req.method === "POST" && !boardRunMatch[3] && !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? "")) {
        return json(res, 415, { error: "Board execution requires application/json." });
      }
      const boardId = decodeURIComponent(boardRunMatch[1]);
      const principal = boardRunOwner(session, boardId);
      const actor = {
        userId: session.id,
        anonymousDev: session.anonymousDev === true,
        anonymousSessionId: session.anonymousSessionId,
        authorizeBoard: (connection, id, action) => authorizeBoardSession({
          adapter: boardAclAdapter, getSession, connection, request: req, expected: session, boardId: id, action,
        }),
      };
      if (!step && boardRunMatch[2] === 'live' && !boardRunMatch[3]) {
        if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });
        const allowed = await boardPersistence.repository.transaction(connection => actor.authorizeBoard(connection, boardId, 'board:read'));
        if (!allowed) return json(res, 403, { error: 'Board access is not authorized.' });
        return json(res, 200, { runs: runStore.boardSummaries(boardId) });
      }
      // Re-check permission for run access as well as at run creation so revoked
      // users cannot continue polling or cancelling a board's executions.
      if (!step && boardRunMatch[2]) {
        const runId = boardRunMatch[2];
        if (runId !== "history" && req.method === "GET" && !boardRunMatch[3]) {
          const allowed = await boardPersistence.repository.transaction(connection => actor.authorizeBoard(connection, boardId, 'board:read'));
          if (!allowed) return json(res, 403, { error: 'Board access is not authorized.' });
          const knownRevision = new URL(req.url || "/", "http://localhost").searchParams.get("revision");
          const run = runStore.getBoardRun(runId, boardId, principal, knownRevision);
          return run ? json(res, 200, run) : json(res, 404, { code: "RUN_NOT_FOUND", error: "Run not found" });
        }
        if (typeof boardPersistence.assertWorkflowExecutionAccess === "function") await boardPersistence.assertWorkflowExecutionAccess(boardId, actor);
        else await boardPersistence.loadWorkflowExecutionSnapshot(boardId, actor);
        if (runId === "history" && req.method === "GET" && !boardRunMatch[3]) return json(res, 200, { runs: runStore.history(principal) });
        if (req.method === "POST" && boardRunMatch[3]) {
          const result = runStore.cancelBoardRun(runId, boardId, session.display_name);
          if (!result) return json(res, 404, { code: "RUN_NOT_FOUND", error: "Run not found" });
          return json(res, 202, result);
        }
        return json(res, 405, { error: "Method not allowed" });
      }
      if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
      const payload = await readJsonBody(req, 128_000, { tooLarge: "Execution request too large", invalid: "Invalid execution JSON" });
      if (!payload || typeof payload !== "object" || Array.isArray(payload) || "graph" in payload || "node" in payload) return json(res, 400, { error: "正式白板只接受版本與節點 ID，不接受客戶端 Graph 或節點設定。" });
      const expected = validateExpectedVersion(payload.expectedVersion);
      const snapshot = await boardPersistence.loadWorkflowExecutionSnapshot(boardId, actor, expected);
      // Also enforce the contract for alternate persistence adapters.
      assertExpectedVersion(snapshot, expected);
      const graph = { ...structuredClone(snapshot.graph), id: snapshot.workflowId };
      const snapshotVersion = getSnapshotVersion(snapshot);
      if (step) {
        if (res.destroyed) return;
        const node = graph.nodes.find(node => node.id === payload.nodeId);
        if (!node) return json(res, 400, { error: "指定節點不存在於已確認的 Workflow 版本。" });
        const prompt = pendingConfirmation([node], payload, true);
        if (prompt) return json(res, 409, prompt);
        const controller = new AbortController();
        const stepId = randomUUID();
        if (!runStore.reserveStep(stepId, controller)) return json(res, 429, { code: "RUN_BUSY", error: "執行忙碌中，請稍後再試。" });
        const abort = () => controller.abort();
        res.once("close", abort);
        const stopDeletionWatch = watchBoardDeletion(boardId, controller, req, session);
        try {
          if(stopDeletionWatch.check&&!await stopDeletionWatch.check())return json(res,403,{error:"白板執行權限已撤銷。"});
          const result = await runNodeStep(node, payload.inputItems, {
            signal: controller.signal, sendDiscord: discord?.sender(session, boardId, stopDeletionWatch.check, { confirmBroadcast: payload.confirmBroadcast }),
            fetchImpl: async(url, init) => {
              if(stopDeletionWatch.check&&!await stopDeletionWatch.check())throw Error("白板執行權限已撤銷。");
              return publicHttpFetch(new URL(String(url)), init);
            }, allowAnyHost: false, usePinnedData: true,
          });
          if (!res.destroyed) {
            if (Buffer.byteLength(JSON.stringify(result)) > runStore.maxRunBytes) return json(res, 413, { code: "RUN_RESULT_LIMIT", error: "單節點結果超過大小上限。" });
            return json(res, 200, { ...result, snapshotVersion });
          }
        } catch (error) {
          if (!res.destroyed) return json(res, 400, { error: error.message });
        } finally { res.off("close", abort); stopDeletionWatch(); runStore.finish(stepId); }
        return;
      }
      if (typeof payload.triggerId !== "string" || !payload.triggerId) return json(res, 400, { error: "Invalid trigger ID" });
      if (payload.targetNodeId !== undefined && (typeof payload.targetNodeId !== "string" || !payload.targetNodeId || !graph.nodes.some(node => node.id === payload.targetNodeId))) return json(res, 400, { error: "Invalid execution target" });
      const errors = validateGraph(graph, payload.triggerId);
      if (errors.length) return json(res, 400, { errors });
      let previousRuns = [];
      let selected = graph.nodes;
      if (payload.targetNodeId !== undefined) {
        let scope;
        try { scope = planExecutionTarget(graph, payload.triggerId, payload.targetNodeId); } catch (error) { return json(res, 400, { error: error.message }); }
        previousRuns = runStore.history(principal, graph.id, { successfulOnly: true });
        selected = graph.nodes.filter(node => scope.has(node.id));
      }
      const prompt = pendingConfirmation(selected, payload, payload.targetNodeId !== undefined);
      if (prompt) return json(res, 409, prompt);
      const runId = randomUUID();
      const controller = new AbortController();
      if (!runStore.begin({ id: runId, owner: principal, workflowId: graph.id, targetNodeId: payload.targetNodeId, snapshotVersion, controller, executorName: session.display_name })) return json(res, 429, { code: "RUN_BUSY", error: "執行忙碌中，請稍後再試。" });
      const stopDeletionWatch = watchBoardDeletion(boardId, controller, req, session);
      void executeStoredRun({ runStore, runId, graph, controller, check: stopDeletionWatch.check,
        sendDiscord: discord?.sender(session, boardId, stopDeletionWatch.check, { confirmBroadcast: payload.confirmBroadcast }),
        triggerId: payload.triggerId, targetNodeId: payload.targetNodeId, previousRuns }).finally(stopDeletionWatch);
      return json(res, 202, { runId, snapshotVersion });
    } catch (error) {
      return json(res, Number.isInteger(error.status) ? error.status : 500, {
        error: error.status ? error.message : "Unable to execute this board snapshot.", code: error.code,
      });
    }
  };
}
