import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { accountSessionCookie, hashSessionToken } from '../src/accountSessions.js';
import { handleTeamRequest } from '../src/teamHttpApi.js';
import { handleProjectRequest } from '../src/projectHttpApi.js';

const origin = 'http://localhost:5173';
const email = 'person@example.test';
const teams = '/api/teams/t/email-registration';
const projects = '/api/projects/p/email-registration';

async function fixture(t, accountId) {
  const actor = { id: accountId, email: accountId + '@example.test' };
  const state = { lookups: [], teamRole: '管理員', projectVisibility: 'Public', sessionReads: 0 };
  const pool = { async execute(sql, args) {
    if (sql.includes('FROM account_sessions')) {
      assert.ok(args[0].equals(hashSessionToken('session')));
      ++state.sessionReads;
      return [state.expireOn === state.sessionReads ? [] : [actor]];
    }
    if (sql.startsWith('SELECT t.owner_user_id, m.role')) {
      assert.deepEqual(args, [actor.id, 't']);
      return [[{ owner_user_id: state.ownerId, role: state.teamRole }]];
    }
    if (sql.startsWith('SELECT p.id,p.team_id')) {
      assert.deepEqual(args, [actor.id, actor.id, 'p']);
      return [[state]];
    }
    if (sql === 'SELECT 1 FROM user_accounts WHERE email=? LIMIT 1') {
      state.lookups.push(args[0]);
      if (state.failure) throw Error('database unavailable');
      return [args[0] === email ? [{ 1: 1 }] : []];
    }
    assert.fail('Unexpected query on the registration-only routes');
  } };
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, origin).pathname;
    const route = pathname.startsWith('/api/teams/') ? handleTeamRequest : handleProjectRequest;
    void route({ req, res, pool, pathname, allowedOrigins: new Set([origin]) })
      .then(handled => { if (!handled) res.writeHead(404).end(); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const headers = { origin, cookie: accountSessionCookie + '=session', 'content-type': 'application/json' };
  function post(path, body = {}, extra = {}) {
    return fetch('http://127.0.0.1:' + server.address().port + path, {
      method: 'POST', headers: { ...headers, ...extra },
      body: JSON.stringify({ email, expectedAccountId: actor.id, ...body }),
    });
  }
  return { post, state };
}

for (const path of [teams, projects]) {
  test(path + ' requires the current session, origin and a single complete Email', async t => {
    const accountId = path === teams ? 'team-check' : 'project-check';
    const { post, state } = await fixture(t, accountId);
    assert.equal((await post(path, {}, { origin: 'https://other.example' })).status, 403);
    assert.equal((await post(path, {}, { cookie: '' })).status, 401);
    assert.equal((await post(path, { expectedAccountId: 'someone-else' })).status, 409);
    for (const invalid of [{ email: 'person' }, { email: 'person@' }, { email: 'a..b@c.test' },
      { email: [email] }, { search: 'person' }]) {
      assert.equal((await post(path, invalid)).status, 400);
    }
    state.expireOn = state.sessionReads + 2;
    assert.equal((await post(path)).status, 401);
    assert.deepEqual(state.lookups, []);
    const result = await post(path, { email: ' PERSON@example.test ' });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await result.json(), { registered: true, accountId });
    const absent = 'unregistered@example.test';
    assert.deepEqual(await (await post(path, { email: absent })).json(), { registered: false, accountId });
    assert.deepEqual(state.lookups, [email, absent]);
    state.failure = true;
    const failed = await post(path);
    assert.equal(failed.status, 500);
    assert.equal('registered' in await failed.json(), false);
  });
}

test('authorization follows the selected scope and precedes address lookup', async t => {
  const { post, state } = await fixture(t, 'scoped');
  state.teamRole = '編輯者';
  assert.equal((await post(teams)).status, 403);
  assert.equal((await post(projects)).status, 200);
  state.projectMemberSource = 'team';
  state.projectRole = '檢視者';
  assert.equal((await post(projects)).status, 403);
  state.projectRole = 'blocked';
  assert.equal((await post(projects)).status, 404);
  state.teamRole = null;
  state.projectRole = '編輯者';
  state.projectMemberSource = 'external';
  assert.equal((await post(teams)).status, 404);
  assert.equal((await post(projects)).status, 403);
  state.ownerId = 'scoped';
  assert.equal((await post(teams)).status, 200);
  assert.deepEqual(state.lookups, [email, email]);
});

test('one account shares the lookup limit across teams and projects', async t => {
  const { post, state } = await fixture(t, 'limited');
  for (let n = 0; n < 30; ++n) assert.equal((await post(n % 2 ? teams : projects)).status, 200);
  assert.equal((await post(teams)).status, 429);
  assert.equal((await post(projects)).status, 429);
  assert.equal(state.lookups.length, 30);
});
