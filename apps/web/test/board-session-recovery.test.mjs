import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boardPrincipal, currentBoardSession, getBoardSession, invalidateBoardSession, isSameBoardMember,
} from '../src/features/workflow/api/anonymousSession.ts';
import { fetchBoardAccess } from '../src/features/workflow/api/workflowApi.ts';
import { fetchExecution } from '../src/features/workflow/api/executionApi.ts';

const original = { kind: 'member', principalId: 'alice', canCreateServer: true };
const access = { boardId: 'board-1', accountId: 'alice', accessRole: 'viewer', projectId: null, directTeamId: null };
const path = '/boards/board-1/runs/live';

async function signIn(t) {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json(original));
  await getBoardSession();
  t.after(() => invalidateBoardSession());
  return request;
}

test('read-only identity checks never replace the original member or sign in as a guest', async t => {
  const request = await signIn(t);
  const signal = new AbortController().signal;
  for (const account of [original, { ...original, principalId: 'bob' }, { kind: 'local' }, { kind: 'guest', principalId: 'alice' }]) {
    request.mock.mockImplementation(async (url, init) => {
      assert.match(url, /\/auth\/board-session$/);
      assert.equal(init.method ?? 'GET', 'GET');
      assert.equal(init.credentials, 'include');
      assert.equal(init.cache, 'no-store');
      return Response.json(account);
    });
    assert.equal(await isSameBoardMember('alice', signal), account === original);
    assert.equal(boardPrincipal(currentBoardSession()), 'member:alice');
  }
});

test('an existing member gets one confirmation after a failed workspace session read', async t => {
  const request = await signIn(t);
  const originalSession = currentBoardSession();
  let calls = 0;
  request.mock.mockImplementation(async () => ++calls === 1
    ? Response.json({}, { status: 401 }) : Response.json(original));
  assert.equal(boardPrincipal(await getBoardSession()), boardPrincipal(originalSession));
  assert.equal(calls, 2);

  request.mock.mockImplementation(async () => {
    calls++;
    return Response.json({}, { status: 401 });
  });
  await assert.rejects(getBoardSession(), { status: 401 });
  assert.equal(calls, 4, 'persistent failure stops after one confirmation');
  assert.equal(currentBoardSession(), null);
});

test('a delayed confirmation cannot restore a logged-out account', async t => {
  const request = await signIn(t);
  const started = Promise.withResolvers();
  const late = Promise.withResolvers();
  request.mock.mockImplementationOnce(async () => Response.json({}, { status: 403 }));
  request.mock.mockImplementation(async () => { started.resolve(); return late.promise; });
  const pending = getBoardSession();
  await started.promise;
  invalidateBoardSession();
  late.resolve(Response.json(original));
  await assert.rejects(pending, { status: 401 });
  assert.equal(currentBoardSession(), null);
});

test('board recheck requires the same member, board and a valid server role', async t => {
  const request = await signIn(t);
  const read = () => fetchBoardAccess('board-1', 'alice', new AbortController().signal);
  request.mock.mockImplementation(async () => Response.json(access));
  assert.deepEqual(await read(), access);
  for (const replacement of [{ accountId: 'bob' }, { boardId: 'board-2' }, { accessRole: 'bogus' }]) {
    request.mock.mockImplementation(async () => Response.json({ ...access, ...replacement }));
    await assert.rejects(read());
  }
  for (const status of [401, 403, 404, 503]) {
    request.mock.mockImplementation(async () => Response.json({}, { status }));
    await assert.rejects(read(), { status });
    assert.equal(boardPrincipal(currentBoardSession()), 'member:alice');
  }
});

test('execution reads can request revalidation without retrying commands or stale responses', async t => {
  const request = await signIn(t);
  let recovery = 0;
  const recover = () => recovery++;
  for (const status of [401, 403, 404, 410]) {
    request.mock.mockImplementation(async () => Response.json({}, { status }));
    assert.equal((await fetchExecution('/api', path, {}, recover)).status, status);
  }
  assert.equal(recovery, 2);
  assert.equal(boardPrincipal(currentBoardSession()), 'member:alice');
  const controller = new AbortController();
  request.mock.mockImplementation(async () => {
    controller.abort();
    return Response.json({}, { status: 401 });
  });
  await assert.rejects(fetchExecution('/api', path, { signal: controller.signal }, recover), { name: 'AbortError' });
  assert.equal(recovery, 2);
  request.mock.mockImplementation(async () => Response.json({}, { status: 401 }));
  const before = request.mock.callCount();
  await fetchExecution('/api', path + '/cancel', { method: 'POST' }, recover);
  assert.equal(request.mock.callCount(), before + 1);
  assert.equal(recovery, 2);
  assert.equal(currentBoardSession(), null);
});
