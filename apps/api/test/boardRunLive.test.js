import test from 'node:test';
import assert from 'node:assert/strict';
import { createBoardRunHandler } from '../src/boardModules/boardRunHandler.js';
import { RunStore } from '../src/runStore.js';
import { BoardPersistenceError } from '../src/boardModules/errors.js';

test('board collaborators can read results; only execution ACL can cancel; isolation and revocation hold', async () => {
  const store = new RunStore();
  const owner = { kind: 'account', id: 'alice', boardId: 'board-a' };
  const first = new AbortController(), second = new AbortController();
  store.begin({ id: 'run-a', owner, workflowId: 'board-a', controller: first, executorName: 'Alice' });
  store.begin({ id: 'run-b', owner: { ...owner, id: 'bob' }, workflowId: 'board-a', controller: second, executorName: 'Bob' });
  const snapshot = { nodes: [
    { id: 'n1', data: { label: '借車推薦', config: { headers: 'internal-credential' } } },
    { id: 'unused', data: { label: 'not-executed' } },
    { id: 'n2', data: { label: { token: 'not-a-string' } } },
  ] };
  store.update('run-a', { status: 'running', snapshot, nodeRuns: [
    { nodeId: 'n1', status: 'success', inputItems: [{ value: 'input-data' }], outputItemsByPort: { main: [{ value: 'output-data' }] } },
    { nodeId: 'n2', status: 'running', inputItems: [], outputItemsByPort: {} },
  ] });
  snapshot.nodes[0].data.label = 'Renamed after starting';
  const roles = { alice: 'editor', bob: 'editor', carol: 'viewer' };
  const handler = createBoardRunHandler({
    mysqlPool: {}, boardPersistence: { repository: { transaction: fn => fn({}) }, async assertWorkflowExecutionAccess(boardId, actor) {
      if (!await actor.authorizeBoard({}, boardId, 'workflow:execute')) throw new BoardPersistenceError('BOARD_FORBIDDEN', 'forbidden', 403);
    } },
    boardAclAdapter: { getSession: async (_db, req) => req.headers.actor === 'none' ? null : ({ id: req.headers.actor, display_name: req.headers.actor }), authorizeBoard: async (_db, actor) => ['board-a', 'board-b'].includes(actor.boardId) && Boolean(roles[actor.userId]) && (actor.action === 'board:read' || roles[actor.userId] === 'editor') },
    boardExecutionOrigins: new Set(['http://localhost:5173']), runStore: store,
    json: (res, status, body) => Object.assign(res, { status, body }),
  });
  async function call(actor, id, method = 'GET', board = 'board-a', revision) {
    const res = {};
    await handler({ method, url: revision === undefined ? "/" : `/?revision=${revision}`, headers: { actor, origin: 'http://localhost:5173' } }, res, [null, board, id, method === 'POST' ? '/cancel' : undefined]);
    return res;
  }
  const summary = await call('carol', 'live');
  assert.equal(summary.status, 200);
  assert.equal(summary.body.runs[0].executorName, 'Alice');
  assert.doesNotMatch(JSON.stringify(summary.body), /input-data|output-data|internal-credential|借車推薦/);
  for (const actor of ['bob', 'carol']) {
    const result = await call(actor, 'run-a');
    assert.equal(result.status, 200);
    assert.equal(result.body.nodeRuns[0].inputItems[0].value, 'input-data');
    assert.equal(result.body.nodeRuns[0].outputItemsByPort.main[0].value, 'output-data');
    assert.equal(result.body.snapshot, undefined);
    assert.deepEqual(result.body.nodeLabels, { n1: '借車推薦' });
    assert.doesNotMatch(JSON.stringify(result.body), /internal-credential|not-executed|not-a-string/);
  }
  const own = await call('alice', 'run-a');
  assert.equal(own.body.snapshot.nodes[0].data.label, '借車推薦');
  assert.equal(own.body.nodeLabels, undefined);
  assert.deepEqual((await call('carol', 'run-a', 'GET', 'board-a', own.body.revision)).body, { id: 'run-a', unchanged: true, revision: own.body.revision });
  assert.equal((await call('carol', 'run-a', 'POST')).status, 403);
  assert.equal((await call('bob', 'run-a', 'GET', 'board-b')).status, 404);
  assert.equal((await call('bob', 'run-a', 'POST', 'board-b')).status, 404);
  assert.equal((await call('none', 'run-a')).status, 401);
  assert.equal(first.signal.aborted, false);
  assert.equal((await call('bob', 'run-a', 'POST')).status, 202);
  assert.equal(first.signal.aborted, true);
  assert.equal(second.signal.aborted, false);
  await call('alice', 'run-a', 'POST');
  store.fail('run-a', Error('cancelled')); store.finish('run-a');
  assert.equal((await call('carol', 'run-a')).body.status, 'cancelled');
  assert.equal((await call('carol', 'run-a')).body.cancelledByName, 'bob');
  assert.equal((await call('carol', 'live')).body.runs.find(r => r.id === 'run-a').cancelledByName, 'bob');
  assert.equal((await call('bob', 'run-a', 'POST')).body.cancelling, false);
  roles.bob = 'viewer';
  assert.equal((await call('bob', 'run-b')).status, 200);
  assert.equal((await call('bob', 'run-b', 'POST')).status, 403);
  delete roles.bob;
  assert.equal((await call('bob', 'run-a', 'GET', 'board-a', own.body.revision)).status, 403);
  assert.equal((await call('bob', 'run-a', 'POST')).status, 403);
  assert.equal((await call('bob', 'live')).status, 403);
});
