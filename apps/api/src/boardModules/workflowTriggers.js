import { randomUUID } from 'node:crypto';
import { validateGraph } from '../../../worker/src/engine.js';
import { diagnostic } from '../diagnostics/log.js';
import { readJsonBody } from '../readJsonBody.js';
import { requiresOrigin, isAllowedOrigin } from '../security/requestOrigin.js';
import { getCookie, accountSessionCookie, isMemberSession } from '../accountSessions.js';
import { boardRunOwner } from './boardRunOwnership.js';
import { executeStoredRun } from './boardRunHandler.js';
import { assertExpectedVersion, validateExpectedVersion, pendingConfirmation, discordBroadcast } from './executionSnapshot.js';
import { isBoardId } from './mysqlBoardRepository.js';
import { splitReactFlowBoardGraph } from './reactFlowBoardGraph.js';
import { TRIGGER_MODULE, automaticStart, removeTrigger, pauseTrigger, triggerState, writeTrigger } from './triggerState.js';
import { rejectTrigger, webhookCredential, checkWebhook, readWebhookEvent } from './webhookInput.js';
import { activateTrigger, assertAvailablePath, describeTrigger, editCredential, newSettings, requestedPath } from './webhookSettings.js';
import { admitWithRetry, deliveryKey, previousRun, rememberRun } from './webhookDelivery.js';

const iso = ms => new Date(ms).toISOString();
const manageable = role => role === 'owner' || role === 'editor';

// Activation and request admission use the same board lock as workflow edits.
export function createWorkflowTriggers({ pool, repository, acl, runStore, origins, json, discord, now = Date.now }) {
  let stopped = false;

  async function read(db, boardId) {
    const state = (await repository.getModule(db, boardId, TRIGGER_MODULE))?.data;
    return triggerState(state);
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
      const valid = input?.action === undefined ? typeof input?.enabled === 'boolean'
        : ['createCredential', 'rotateCredential', 'deleteCredential'].includes(input.action) && input.enabled === undefined;
      if (!valid || 'graph' in input || 'userId' in input) rejectTrigger(400, 'INVALID_TRIGGER');
    }
    if (!getCookie(req, accountSessionCookie)) rejectTrigger(401, 'LOGIN_REQUIRED');
    const requested = input?.enabled ? requestedPath(input.path) : undefined;
    const candidate = input?.enabled ? requested ?? randomUUID() : undefined;
    return repository.transaction(async db => {
      // In REPEATABLE READ the first plain SELECT pins the read view. Lock
      // before looking up the session so two activations cannot both win.
      const board = await repository.lockBoard(db, boardId);
      const session = await acl.getSession(db, req);
      if (!isMemberSession(session)) rejectTrigger(401, 'LOGIN_REQUIRED');
      if (!board || !await operator(db, boardId, session.id)) rejectTrigger(403, 'TRIGGER_FORBIDDEN');
      const current = await read(db, boardId);
      if (!input) return describeTrigger(boardId, current);
      if (current?.id !== input.activationId) rejectTrigger(409, 'TRIGGER_CHANGED');
      if (input.enabled === false) {
        if (!current?.enabled) return describeTrigger(boardId, current);
        const paused = pauseTrigger(current);
        await writeTrigger(db, boardId, paused);
        return describeTrigger(boardId, paused);
      }
      const workflow = await repository.getWorkflow(db, boardId);
      if (!workflow) rejectTrigger(404, 'WORKFLOW_NOT_FOUND');
      const graph = splitReactFlowBoardGraph(workflow.data).workflow;
      const node = automaticStart(graph);
      if (node?.type !== 'webhookTrigger' || (current && (current.triggerId !== node.id || current.workflowId !== workflow.id)))
        rejectTrigger(409, 'TRIGGER_CHANGED');
      const state = current ?? newSettings(session.id, workflow.id, node);
      if (input.action) {
        const issued = editCredential(state, input, session.id);
        await writeTrigger(db, boardId, state);
        return { ...describeTrigger(boardId, state), ...issued };
      }
      if (current?.enabled) rejectTrigger(409, 'TRIGGER_CHANGED');
      assertExpectedVersion({ boardRevision: Number(board.revision), workflowRevision: Number(workflow.revision) },
        validateExpectedVersion(input.expectedVersion));
      if (input.triggerId !== node.id || validateGraph(graph, node.id).length)
        rejectTrigger(400, 'INVALID_TRIGGER');
      const prompt = pendingConfirmation(graph.nodes, input);
      if (prompt) throw Object.assign(Error('CONFIRM_WRITES'), { status: 409, ...prompt });
      await discord?.verifyActivation(db, session.id, graph.nodes);
      const method = node.data.config?.method;
      if (!['GET', 'POST'].includes(method)) rejectTrigger(400, 'INVALID_TRIGGER');
      const path = requested ?? state.path ?? candidate;
      if (path !== state.path) await assertAvailablePath(db, boardId, path);
      const issued = activateTrigger(state, { userId: session.id, method, path, credentialId: input.credentialId });
      state.confirmBroadcast = discordBroadcast(graph.nodes);
      await writeTrigger(db, boardId, state);
      return { ...describeTrigger(boardId, state), ...issued };
    }, { webhookPath: candidate });
  }

  async function claim(boardId, request, reserve) {
    return repository.transaction(async db => {
      const board = await repository.lockBoard(db, boardId);
      if (!board) return {};
      const state = await read(db, boardId);
      checkWebhook(state, request.id, request.hash, request.event.method);
      if (state.lease !== request.lease) rejectTrigger(409, 'TRIGGER_CHANGED');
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
      if (discordBroadcast(graph.nodes) !== state.confirmBroadcast) rejectTrigger(409, 'TRIGGER_CHANGED');
      const time = now();
      const duplicate = previousRun(state, request.identity, time);
      if (duplicate) return { runId: duplicate, duplicate: true };
      const runId = randomUUID();
      const snapshotVersion = { boardRevision: Number(board.revision), workflowRevision: Number(workflow.revision) };
      const accepted = reserve({ id: runId, owner: boardRunOwner(user, boardId), workflowId: workflow.id,
        snapshotVersion, executorName: 'Webhook · ' + user.display_name });
      if (accepted) rememberRun(state, request.identity, time, runId);
      state.events = [{ at: iso(time), runId, status: accepted ? 'queued' : 'busy' }, ...state.events].slice(0, 8);
      await writeTrigger(db, boardId, state);
      if (!accepted) return { busy: true };
      return { runId, triggerId: state.triggerId, user, graph: { ...graph, id: workflow.id },
        confirmBroadcast: state.confirmBroadcast };
    });
  }

  async function record(boardId, run, status) {
    try {
      await repository.transaction(async db => {
        if (!await repository.lockBoard(db, boardId)) return;
        const state = await read(db, boardId);
        const entry = state?.events.find(event => event.runId === run.runId);
        if (!entry) return;
        entry.status = status;
        await writeTrigger(db, boardId, state);
      });
    } catch {
      diagnostic('trigger.history_error', { boardId, runId: run.runId }, 'warn');
    }
  }

  async function dispatch(boardId, request) {
    const run = await admitWithRetry(async attempt => {
      const controller = new AbortController();
      let reserved;
      try {
        const result = await claim(boardId, request, options => {
          if (stopped) rejectTrigger(503, 'TRIGGER_UNAVAILABLE');
          if (!runStore.begin({ ...options, controller })) {
            if (attempt < 2) rejectTrigger(429, 'RUN_BUSY');
            return false;
          }
          reserved = options.id;
          return true;
        });
        return { ...result, controller };
      } catch (error) {
        // No node runs until the claim and the idempotency receipt commit.
        if (reserved) {
          controller.abort();
          runStore.finish(reserved);
          runStore.remove(reserved);
        }
        throw error;
      }
    }, (code, count) => diagnostic('trigger.retry', { boardId, code, count }, 'warn'));
    if (run.busy) rejectTrigger(429, 'RUN_BUSY');
    if (!run.runId) rejectTrigger(404, 'WEBHOOK_DISABLED');
    if (run.duplicate) return { runId: run.runId, duplicate: true };
    const { runId, user, graph, triggerId, controller } = run;
    let pending;
    const check = () => {
      if (controller.signal.aborted || stopped) return Promise.resolve(false);
      pending ??= repository.transaction(async db => {
        // Revoke only the activation that started this run, never its replacement.
        if (!await repository.lockBoard(db, boardId)) return false;
        const current = await read(db, boardId);
        if (!current?.enabled || current.lease !== request.lease) return false;
        if (await operator(db, boardId, user.id)) return true;
        await removeTrigger(db, boardId);
        return false;
      }).catch(() => false).then(ok => {
        if (!ok) controller.abort();
        return ok && !controller.signal.aborted;
      }).finally(() => { pending = undefined; });
      return pending;
    };
    const timer = setInterval(check, 1500);
    timer.unref();
    void executeStoredRun({ runStore, runId, graph, controller, check, triggerId, triggerData: request.event,
      sendDiscord: discord?.sender(user, boardId, check, { webhook: true, confirmBroadcast: run.confirmBroadcast }) })
      .finally(() => clearInterval(timer))
      .then(status => record(boardId, run, status ?? 'failed'))
      .catch(() => diagnostic('trigger.run_error', { boardId, runId }, 'error'));
    return { runId };
  }

  async function handle(req, res, url, boardId, webhookId) {
    try {
      if (!isBoardId(boardId)) rejectTrigger(404, 'NOT_FOUND');
      if (!webhookId) return json(res, 200, await manage(req, boardId));
      const hash = webhookCredential(req.headers);
      // Authenticate before reading a potentially slow body. Recheck under
      // lock afterwards, in case this URL was disabled while bytes arrived.
      const state = await read(pool, boardId);
      checkWebhook(state, webhookId, hash, req.method);
      const event = await readWebhookEvent(req, url);
      const identity = deliveryKey(req.headers, event);
      const result = await dispatch(boardId, { id: webhookId, hash, event, lease: state.lease, identity });
      return json(res, 202, result);
    } catch (error) {
      const status = error.status >= 400 && error.status < 500 ? error.status : 503;
      const code = status === 503 ? 'TRIGGER_UNAVAILABLE' : error.code ?? 'INVALID_REQUEST';
      diagnostic('trigger.rejected', { boardId, status, code }, 'warn');
      if (status === 429 || status === 503) res.setHeader('Retry-After', '1');
      return json(res, status, { code, ...(code === 'CONFIRM_WRITES' && error.discord ? { discord: true, broadcast: error.broadcast } : {}) });
    }
  }

  return { handle, stop() { stopped = true; } };
}
