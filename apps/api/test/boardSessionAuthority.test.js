import assert from 'node:assert/strict';
import test from 'node:test';
import { authorizeBoardSession } from '../src/accountSessions.js';

test('formal service ACL revalidates the original credential and uses the current principal', async () => {
  const original = {id: 'member', email: 'old@example.invalid', tokenHash: Buffer.alloc(32, 1)};
  const calls = [];
  const connection = {};
  const request = {};
  const adapter = {
    revalidateReads: true,
    authorizeBoard: async (db, input) => {
      assert.equal(db, connection);
      calls.push(input);
      return input.action !== 'workflow:execute';
    },
  };
  const check = (current, action = 'board:read') => authorizeBoardSession({
    adapter, connection, request, expected: original, boardId: 'board', action,
    getSession: async (db, req) => {
      assert.equal(db, connection);
      assert.equal(req, request);
      return current;
    },
  });
  for (const current of [null, {...original, id: 'other'}, {...original, anonymousGuest: true},
    {...original, tokenHash: Buffer.alloc(32, 2)}]) assert.equal(await check(current), false);
  assert.deepEqual(calls, []);
  const current = {...original, email: 'current@example.invalid'};
  assert.equal(await check(current), true);
  assert.equal(await check(current, 'workflow:execute'), false);
  assert.deepEqual(calls.map(call => [call.email, call.action]), [
    [current.email, 'board:read'], [current.email, 'workflow:execute'],
  ]);
});
