import { randomUUID } from 'node:crypto';
import { nextScheduleAt } from '../../../../packages/shared/src/triggerSchedule.js';
import { validateGraph } from '../../../worker/src/engine.js';
import { diagnostic } from '../diagnostics/log.js';
import { readJsonBody } from '../readJsonBody.js';
import { getCookie, accountSessionCookie, isMemberSession } from '../accountSessions.js';
import { boardRunOwner } from './boardRunOwnership.js';
import { executeStoredRun } from './boardRunHandler.js';
import { assertExpectedVersion, validateExpectedVersion, pendingConfirmation, discordBroadcast } from './executionSnapshot.js';
import { isBoardId } from './mysqlBoardRepository.js';
import { splitReactFlowBoardGraph } from './reactFlowBoardGraph.js';
import { TRIGGER_MODULE, automaticStart, removeTrigger, writeTrigger } from './triggerState.js';
import { requiresOrigin, isAllowedOrigin } from '../security/requestOrigin.js';

const iso = ms => new Date(ms).toISOString();
const manageable = role => role === 'owner' || role === 'editor';
const absent = { enabled: false };
const describe = state => state ? {
  enabled: true, activationId: state.id, triggerId: state.triggerId, type: state.type,
  nextRunAt: iso(state.nextAt), timeZone: state.timeZone,
  events: state.events,
} : absent;

function rejectTrigger(status, code) {
  throw Object.assign(new Error(code), { status, code });
}

function scheduleNext(config, after) {
  try { return nextScheduleAt(config, after); }
  catch { rejectTrigger(400, 'INVALID_SCHEDULE'); }
}

// Only private, committed server boards support unattended runs. A board row
// lock serializes activation, slot claims and graph edits across API processes.
export function createWorkflowSchedules({ pool, repository, acl, runStore, origins, json, discord, now = Date.now }) {
  const timers = new Map();
  let stopped = false;
  let retryRestore;

  async function read(db, boardId, managing = false) {
    const state = (await repository.getModule(db, boardId, TRIGGER_MODULE))?.data;
    // Do not overwrite or expose activation data owned by another trigger type.
    if (state?.id && state.type !== 'scheduleTrigger') {
      if (managing) rejectTrigger(409, 'TRIGGER_CHANGED');
      return undefined;
    }
    return state?.id ? state : undefined;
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
    const outcome = await repository.transaction(async db => {
      // In REPEATABLE READ the first plain SELECT pins the read view. Lock
      // before looking up the session so two activations cannot both win.
      const board = await repository.lockBoard(db, boardId);
      const session = await acl.getSession(db, req);
      if (!isMemberSession(session)) rejectTrigger(401, 'LOGIN_REQUIRED');
      if (!board || !await operator(db, boardId, session.id)) rejectTrigger(403, 'TRIGGER_FORBIDDEN');
      const current = await read(db, boardId, true);
      if (!input) return describe(current);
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
      if (node?.type !== 'scheduleTrigger' || input.triggerId !== node.id || validateGraph(graph, node.id).length)
        rejectTrigger(400, 'INVALID_TRIGGER');
      const prompt = pendingConfirmation(graph.nodes, input);
      if (prompt) throw Object.assign(Error('CONFIRM_WRITES'), { status: 409, ...prompt });
      await discord?.verifyActivation(db, session.id, graph.nodes);
      const state = { id: randomUUID(), triggerId: node.id, type: node.type, workflowId: workflow.id,
        userId: session.id, confirmBroadcast: discordBroadcast(graph.nodes), events: [] };
      const config = node.data.config;
      state.nextAt = scheduleNext(config, now());
      state.timeZone = config.timeZone;
      await writeTrigger(db, boardId, state);
      return describe(state);
    });
    if (input) arm(boardId, outcome.nextRunAt ? Date.parse(outcome.nextRunAt) : null);
    return outcome;
  }

  async function claim(boardId) {
    return repository.transaction(async db => {
      const board = await repository.lockBoard(db, boardId);
      if (!board) return {};
      const state = await read(db, boardId);
      if (!state?.nextAt || state.nextAt > now()) return { nextAt: state?.nextAt };
      const user = await operator(db, boardId, state.userId);
      const workflow = user && await repository.getWorkflow(db, boardId);
      const graph = workflow && splitReactFlowBoardGraph(workflow.data).workflow;
      const trigger = graph && automaticStart(graph);
      if (!trigger || trigger.id !== state.triggerId || trigger.type !== state.type ||
          workflow.id !== state.workflowId || validateGraph(graph, trigger.id).length ||
          discordBroadcast(graph.nodes) !== state.confirmBroadcast) {
        // Once access loss is detected, a new explicit activation is required.
        await removeTrigger(db, boardId);
        return {};
      }
      const scheduledAt = state.nextAt;
      // Claim the next slot before dispatch. Collapse missed ticks into one run.
      const config = trigger.data.config;
      const next = scheduleNext(config, scheduledAt);
      const step = next - scheduledAt;
      const instant = now();
      state.nextAt = next > instant ? next : ['minutes','hours'].includes(config.frequency)
        ? next + (1 + Math.floor((instant - next) / step)) * step : scheduleNext(config, instant);
      const runId = randomUUID();
      state.events = [{ at: iso(now()), runId, status: 'queued' }, ...state.events].slice(0, 8);
      await writeTrigger(db, boardId, state);
      return { runId, state, user, nextAt: state.nextAt, graph: { ...graph, id: workflow.id },
        data: { scheduledAt: iso(scheduledAt), timeZone: trigger.data.config.timeZone },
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

  async function dispatch(boardId) {
    const run = await claim(boardId);
    arm(boardId, run.nextAt);
    if (!run.runId) return;
    const { runId, user, state, graph, snapshotVersion } = run;
    const controller = new AbortController();
    const owner = boardRunOwner(user, boardId);
    if (stopped || !runStore.begin({ id: runId, controller, owner, workflowId: graph.id, snapshotVersion,
      executorName: 'Schedule · ' + user.display_name })) {
      await record(boardId, run, 'busy');
      return;
    }
    let pending;
    const check = () => {
      if (controller.signal.aborted || stopped) return Promise.resolve(false);
      pending ??= repository.transaction(async db => {
        // Lock before the first consistent read. A stale run must never revoke
        // a replacement activation, even if access changes between tasks.
        if (!await repository.lockBoard(db, boardId)) return false;
        const current = await read(db, boardId);
        if (current?.id !== state.id) return false;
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
    void executeStoredRun({ runStore, runId, graph, controller, check, triggerId: state.triggerId, triggerData: run.data,
      sendDiscord: discord?.sender(user, boardId, check, { confirmBroadcast: state.confirmBroadcast }) })
      .finally(() => clearInterval(timer))
      .then(status => record(boardId, run, status ?? 'failed'))
      .catch(() => diagnostic('trigger.run_error', { boardId, runId }, 'error'));
  }

  function arm(boardId, at) {
    clearTimeout(timers.get(boardId));
    timers.delete(boardId);
    if (stopped || !Number.isFinite(at)) return;
    const timer = setTimeout(async () => {
      timers.delete(boardId);
      try { await dispatch(boardId); }
      catch (error) {
        diagnostic('trigger.schedule_error', { boardId, code: error.code }, 'warn');
        if (!timers.has(boardId)) arm(boardId, now() + 10_000);
      }
    }, Math.min(2_000_000_000, Math.max(1, at - now())));
    timer.unref();
    timers.set(boardId, timer);
  }

  async function start() {
    try {
      // One startup scan, not a recurring full-table poll. Each timer rechecks
      // the persisted due time under lock, including after service restarts.
      const [rows] = await pool.execute(
        `SELECT board_id AS boardId, data_json->>'$.nextAt' AS nextAt FROM board_modules
         WHERE module_type=? AND data_json->>'$.type'='scheduleTrigger'`, [TRIGGER_MODULE]);
      for (const row of rows) if (!timers.has(row.boardId)) arm(row.boardId, Number(row.nextAt));
    } catch {
      diagnostic('trigger.restore_error', {}, 'error');
      if (!stopped) {
        retryRestore = setTimeout(start, 10_000);
        retryRestore.unref();
      }
    }
  }

  async function handle(req, res, boardId) {
    try {
      if (!isBoardId(boardId)) rejectTrigger(404, 'NOT_FOUND');
      return json(res, 200, await manage(req, boardId));
    } catch (error) {
      const status = error.status >= 400 && error.status < 500 ? error.status : 503;
      const code = status === 503 ? 'TRIGGER_UNAVAILABLE' : error.code ?? 'INVALID_REQUEST';
      diagnostic('trigger.rejected', { boardId, status, code }, 'warn');
      return json(res, status, { code, ...(code === 'CONFIRM_WRITES' && error.discord ? { discord: true, broadcast: error.broadcast } : {}) });
    }
  }

  function stop() {
    stopped = true;
    clearTimeout(retryRestore);
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  }
  return { handle, start, stop };
}
