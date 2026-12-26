import { randomBytes, randomUUID } from 'node:crypto';
import { validateGraph } from '../../../worker/src/engine.js';
import { diagnostic } from '../diagnostics/log.js';
import { readJsonBody } from '../readJsonBody.js';
import { requiresOrigin, isAllowedOrigin } from '../security/requestOrigin.js';
import { getCookie, accountSessionCookie, isMemberSession } from '../accountSessions.js';
import { boardRunOwner } from './boardRunOwnership.js';
import { executeStoredRun } from './boardRunHandler.js';
import { assertExpectedVersion, validateExpectedVersion, requiresWriteConfirmation, writeConfirmation } from './executionSnapshot.js';
import { isBoardId } from './mysqlBoardRepository.js';
import { splitReactFlowBoardGraph } from './reactFlowBoardGraph.js';
import { TRIGGER_MODULE, automaticStart, removeTrigger, writeTrigger } from './triggerState.js';
import { rejectTrigger, digest, webhookCredential, checkWebhook, readWebhookEvent } from './webhookInput.js';

const iso = ms => new Date(ms).toISOString();
const manageable = role => role === 'owner' || role === 'editor';
const webhookPath = (boardId, id) => `/api/webhooks/${boardId}/${id}`;
const absent = { enabled: false };
const describe = (boardId, state) => state ? {
  enabled: true, activationId: state.id, triggerId: state.triggerId, type: state.type,
  method: state.method, webhookPath: webhookPath(boardId, state.id),
  events: state.events,
} : absent;

// Activation and request admission use the same board lock as workflow edits.
export function createWorkflowTriggers({ pool, repository, acl, runStore, origins, json, discord, now = Date.now }) {
  let stopped = false;

  async function read(db, boardId) {
    const state = (await repository.getModule(db, boardId, TRIGGER_MODULE))?.data;
    return state?.type === 'webhookTrigger' && state.id ? state : undefined;
  }

  async function operator(db, boardId, userId) {
    const [[user]] = await db.execute('SELECT id,email,display_name FROM user_accounts WHERE id=?', [userId]);
    if (!user) return null;
    const actor = { boardId, userId, email: user.email };
    if (!manageable(await acl.getBoardRole(db, actor))) return null;
    return await acl.authorizeBoard(db, { ...actor, action: 'workflow:execute' }) ? user : null;
  }

  async function manage(req, boardId) {
    if (!['GET', 'POST'].includes(req.method)) rejectTrigger(405, 'METHOD_NOT_ALLOWED');
    if ((requiresOrigin(req, '') || req.headers.origin !== undefined) && !isAllowedOrigin(req, origins))
      rejectTrigger(403, 'CSRF_ORIGIN_DENIED');
    let input;
    if (req.method === 'POST') {
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) rejectTrigger(415, 'JSON_REQUIRED');
      input = await readJsonBody(req, 4096);
      if (typeof input?.enabled !== 'boolean' || 'graph' in input || 'userId' in input) rejectTrigger(400, 'INVALID_TRIGGER');
    }
    if (!getCookie(req, accountSessionCookie)) rejectTrigger(401, 'LOGIN_REQUIRED');
    return repository.transaction(async db => {
      // In REPEATABLE READ the first plain SELECT pins the read view. Lock
      // before looking up the session so two activations cannot both win.
      const board = await repository.lockBoard(db, boardId);
      const session = await acl.getSession(db, req);
      if (!isMemberSession(session)) rejectTrigger(401, 'LOGIN_REQUIRED');
      if (!board || !await operator(db, boardId, session.id)) rejectTrigger(403, 'TRIGGER_FORBIDDEN');
      const current = await read(db, boardId);
      if (!input) return describe(boardId, current);
      if (!input.enabled) {
        if (current && current.id !== input.activationId) rejectTrigger(409, 'TRIGGER_CHANGED');
        await removeTrigger(db, boardId);
        return absent;
      }
      if (current) rejectTrigger(409, 'TRIGGER_CHANGED');
      const workflow = await repository.getWorkflow(db, boardId);
      if (!workflow) rejectTrigger(404, 'WORKFLOW_NOT_FOUND');
      assertExpectedVersion({ boardRevision: Number(board.revision), workflowRevision: Number(workflow.revision) },
        validateExpectedVersion(input.expectedVersion));
      const graph = splitReactFlowBoardGraph(workflow.data).workflow;
      const node = automaticStart(graph);
      if (!node || input.triggerId !== node.id || validateGraph(graph, node.id).length)
        rejectTrigger(400, 'INVALID_TRIGGER');
      if (requiresWriteConfirmation(graph.nodes) && input.confirmWrites !== true)
        throw Object.assign(Error('CONFIRM_WRITES'), { status: 409, ...writeConfirmation(graph.nodes) });
      await discord?.verifyActivation(db, session.id, graph.nodes);
      const method = node.data.config?.method;
      if (!['GET', 'POST'].includes(method)) rejectTrigger(400, 'INVALID_TRIGGER');
      const token = randomBytes(32).toString('base64url');
      const state = { id: randomUUID(), triggerId: node.id, type: node.type, workflowId: workflow.id,
        userId: session.id, method, tokenHash: digest(token), events: [] };
      await writeTrigger(db, boardId, state);
      return { ...describe(boardId, state), token };
    });
  }

  async function claim(boardId, request) {
    return repository.transaction(async db => {
      const board = await repository.lockBoard(db, boardId);
      if (!board) return {};
      const state = await read(db, boardId);
      checkWebhook(state, request.id, request.hash, request.event.method);
      const user = await operator(db, boardId, state.userId);
      const workflow = user && await repository.getWorkflow(db, boardId);
      const graph = workflow && splitReactFlowBoardGraph(workflow.data).workflow;
      const trigger = graph && automaticStart(graph);
      if (!trigger || trigger.id !== state.triggerId || trigger.type !== state.type ||
          workflow.id !== state.workflowId || validateGraph(graph, trigger.id).length) {
        // Once access loss is detected, a new explicit activation is required.
        await removeTrigger(db, boardId);
        return {};
      }
      const runId = randomUUID();
      state.events = [{ at: iso(now()), runId, status: 'queued' }, ...state.events].slice(0, 8);
      await writeTrigger(db, boardId, state);
      return { runId, state, user, graph: { ...graph, id: workflow.id },
        data: request.event,
        snapshotVersion: { boardRevision: Number(board.revision), workflowRevision: Number(workflow.revision) } };
    });
  }

  async function record(boardId, run, status) {
    try {
      await repository.transaction(async db => {
        if (!await repository.lockBoard(db, boardId)) return;
        const state = await read(db, boardId);
        if (state?.id !== run.state.id) return;
        const entry = state.events.find(event => event.runId === run.runId);
        if (!entry) return;
        entry.status = status;
        await writeTrigger(db, boardId, state);
      });
    } catch {
      diagnostic('trigger.history_error', { boardId, runId: run.runId }, 'warn');
    }
  }

  async function dispatch(boardId, request) {
    const run = await claim(boardId, request);
    if (!run.runId) return;
    const { runId, user, state, graph, snapshotVersion } = run;
    const controller = new AbortController();
    const owner = boardRunOwner(user, boardId);
    if (stopped || !runStore.begin({ id: runId, controller, owner, workflowId: graph.id, snapshotVersion,
      executorName: 'Webhook · ' + user.display_name })) {
      await record(boardId, run, 'busy');
      rejectTrigger(429, 'RUN_BUSY');
    }
    let pending;
    const check = () => {
      if (controller.signal.aborted || stopped) return Promise.resolve(false);
      pending ??= repository.transaction(async db => {
        const current = await read(db, boardId);
        return current?.id === state.id && Boolean(await operator(db, boardId, user.id));
      }).catch(() => false).then(ok => {
        if (!ok) controller.abort();
        return ok && !controller.signal.aborted;
      }).finally(() => { pending = undefined; });
      return pending;
    };
    const timer = setInterval(check, 1500);
    timer.unref();
    void executeStoredRun({ runStore, runId, graph, controller, check, triggerId: state.triggerId, triggerData: run.data,
      sendDiscord: discord?.sender(user, boardId, check) })
      .finally(() => clearInterval(timer))
      .then(status => record(boardId, run, status ?? 'failed'))
      .catch(() => diagnostic('trigger.run_error', { boardId, runId }, 'error'));
    return runId;
  }

  async function handle(req, res, url, boardId, webhookId) {
    try {
      if (!isBoardId(boardId)) rejectTrigger(404, 'NOT_FOUND');
      if (!webhookId) return json(res, 200, await manage(req, boardId));
      const hash = webhookCredential(req.headers);
      // Authenticate before reading a potentially slow body. Recheck under
      // lock afterwards, in case this URL was disabled while bytes arrived.
      checkWebhook(await read(pool, boardId), webhookId, hash, req.method);
      const event = await readWebhookEvent(req, url);
      const runId = await dispatch(boardId, { id: webhookId, hash, event });
      if (!runId) rejectTrigger(404, 'WEBHOOK_DISABLED');
      return json(res, 202, { runId });
    } catch (error) {
      const status = error.status >= 400 && error.status < 500 ? error.status : 503;
      const code = status === 503 ? 'TRIGGER_UNAVAILABLE' : error.code ?? 'INVALID_REQUEST';
      diagnostic('trigger.rejected', { boardId, status, code }, 'warn');
      return json(res, status, { code, ...(code === 'CONFIRM_WRITES' && error.discord ? { discord: true } : {}) });
    }
  }

  return { handle, stop() { stopped = true; } };
}
