import assert from 'node:assert/strict';
import test from 'node:test';
import { handleBoardApiRequest } from '../src/boardModules/boardHttpApi.js';

async function favorite(initial, current, canRead = true) {
  const writes = [];
  const connection = { execute: async (sql, params) => writes.push([sql, params]) };
  const pool = {};
  const req = { method: 'PUT' };
  const res = {
    writeHead(status) { this.status = status; },
    end() {},
  };
  const readers = [];
  await handleBoardApiRequest({
    req, res, pathname: '/api/boards/board-1/favorite', pool,
    getSession: async db => db === pool ? initial : current,
    service: { repository: { transaction: task => task(connection) } },
    aclAdapter: {
      authorizeBoard: async (_, scope) => { readers.push(scope); return canRead; },
    },
  });
  return { status: res.status, writes, readers };
}

test('favorites require the same formal member after entering the transaction', async () => {
  const member = { id: 'member-1', email: 'first@example.invalid' };
  for (const current of [null, { id: 'other' }, { ...member, anonymousGuest: true }]) {
    const result = await favorite(member, current);
    assert.equal(result.status, 404);
    assert.deepEqual(result.writes, []);
    assert.deepEqual(result.readers, []);
  }
  const guest = await favorite({ ...member, anonymousDev: true }, member);
  assert.equal(guest.status, 403);
  assert.deepEqual(guest.writes, []);
  const current = { ...member, email: 'current@example.invalid' };
  const denied = await favorite(member, current, false);
  assert.equal(denied.status, 404);
  assert.deepEqual(denied.writes, []);
  const allowed = await favorite(member, current);
  assert.equal(allowed.status, 200);
  assert.equal(allowed.readers[0].email, current.email);
  assert.deepEqual(allowed.writes[0][1], ['member-1', 'board-1']);
});
