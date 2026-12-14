import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { readFileSync, existsSync } from 'node:fs';
import { readJsonBody } from '../src/readJsonBody.js';
import { handleBoardApiRequest } from '../src/boardModules/boardHttpApi.js';

async function withServer(t, handler) {
  const server = createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return server.address().port;
}
async function send(port, chunks, path = '/') {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', headers: { 'content-type': 'application/json' } }, res => {
      const parts = [];
      res.on('data', part => parts.push(part));
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(parts).toString()) }); } catch (error) { reject(error); } });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(4000, () => req.destroy(new Error('test request timeout')));
    void (async () => { for (const chunk of chunks) { req.write(chunk); await delay(10); } req.end(); })().catch(reject);
  });
}
const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const encode = value => Buffer.from(JSON.stringify(value));

test('S13: split UTF-8 characters in a real Board API request remain intact', async t => {
  const received = [];
  const port = await withServer(t, (req, res) => handleBoardApiRequest({ req, res, pathname: '/api/boards', pool: {},
    getSession: async () => ({ id: 'owner' }), aclAdapter: { authorizeBoard: () => true, authorizeProjectCreate: () => true },
    service: { createReactFlowBoard: async body => { received.push(body); return body; } },
  }));
  const original = { name: '測試白板 🚀', graph: { note: '便條紙：繁體中文' } };
  const bytes = encode(original);
  const i = bytes.indexOf(Buffer.from('測'));
  const j = bytes.indexOf(Buffer.from('🚀'));
  const result = await send(port, [bytes.subarray(0, i + 1), bytes.subarray(i + 1, j + 2), bytes.subarray(j + 2)]);
  assert.equal(result.status, 201);
  assert.deepEqual(result.body, original);
  assert.deepEqual(received, [original]);
});

test('S13: exact UTF-8 byte limit and invalid UTF-8 are checked before parsing', async t => {
  const bytes = encode({ text: '中文🚀' });
  const port = await withServer(t, async (req, res) => {
    try { json(res, 200, await readJsonBody(req, bytes.length)); }
    catch (error) { json(res, error.status, { code: error.code, message: error.message }); }
  });
  assert.equal((await send(port, [bytes])).status, 200);
  const oversize = await send(port, [encode({ text: '中文🚀中' })]);
  assert.equal(oversize.status, 413);
  assert.equal(oversize.body.code, 'REQUEST_TOO_LARGE');
  const malformed = await send(port, [Buffer.from([34, 0xc3, 34])]);
  assert.equal(malformed.status, 400);
  assert.equal((await send(port, [Buffer.from('{')])).status, 400);
  assert.equal((await send(port, [bytes])).status, 200);
});

test('S13: deployment manifests include ordered guest migrations and exact shared origins', () => {
  const root = new URL('../../../', import.meta.url);
  const compose = readFileSync(new URL('infra/compose.yaml', root), 'utf8');
  const nginx = readFileSync(new URL('infra/nginx/default.conf', root), 'utf8');
  const startup = readFileSync(new URL('scripts/start-local.ps1', root), 'utf8');
  const init = [...compose.matchAll(/source: \.\.\/mysql\/([^\n]+)\n\s+target: \/docker-entrypoint-initdb\.d\/([^\n]+\.sql)\s*$/gm)]
    .map(([, source, target]) => ({ source, target }));
  const required = [
    ['10-workflows-and-members.sql', '建立資料庫.sql'],
    ['20-accounts.sql', '建立註冊帳號資料表.sql'],
    ['30-payments.sql', '建立金流訂單資料表.sql'],
    ['35-v41-board-persistence.sql', 'migrations/001_board_persistence.sql'],
    ['40-v411-anonymous-sessions.sql', 'migrations/002_anonymous_sessions.sql'],
    ['50-v411-guest-access.sql', 'migrations/003_board_guest_access.sql'],
    ['55-team-project-access.sql', 'migrations/004_team_project_access.sql'],
    ['56-board-team-permissions.sql', 'migrations/005_board_team_permissions.sql'],
    ['57-board-team-guest-invitations.sql', 'migrations/006_board_team_guest_invitations.sql'],
    ['60-comments.sql', 'migrations/007_comments.sql'],
    ['70-board-comment-projection-state.sql', 'migrations/008_board_comment_projection_state.sql'],
  ];
  const targets = init.map(({ target }) => target);
  assert.equal(new Set(targets).size, targets.length, 'duplicate initialization target');
  assert.equal(new Set(targets.map(target => target.split('-')[0])).size, targets.length);
  assert.deepEqual(init.map(({ target, source }) => [target, source]), required);
  const executionOrder = [...targets].sort();
  assert.deepEqual(executionOrder.filter(target => required.some(([name]) => name === target)),
    required.map(([target]) => target));
  for (const [target, source] of required) {
    assert.equal(init.find(entry => entry.target === target)?.source, source, target);
    assert.ok(existsSync(new URL(`mysql/${source}`, root)), source);
  }
  const origins = [...compose.matchAll(/^\s*OVERDRIVE_BOARD_ALLOWED_ORIGINS: "([^"]+)"/gm)].map(m => m[1]);
  assert.equal(origins.length, 2);
  assert.equal(origins[0], origins[1]);
  assert.match(origins[0], /127\.0\.0\.1:\$\{OVERDRIVE_WEB_PORT:-8088\}/);
  assert.match(origins[0], /localhost:\$\{OVERDRIVE_WEB_PORT:-8088\}/);
  assert.doesNotMatch(origins[0], /\*/);
  assert.match(startup, /\$env:API_CORS_ORIGIN = "http:\/\/127\.0\.0\.1:\$WebPort,http:\/\/localhost:\$WebPort"/);
  assert.doesNotMatch(startup, /\$env:API_CORS_ORIGIN\s*=\s*['"]\*['"]/);
  assert.match(startup, /GOOGLE_OAUTH_REDIRECT_URI = "\$localApiUrl\/auth\/google\/callback"/);
  assert.match(startup, /\$env:EXECUTION_ALLOWED_ORIGINS = "http:\/\/127\.0\.0\.1:\$WebPort,http:\/\/localhost:\$WebPort"/);
  assert.match(startup, /npm run dev --workspace web -- --port \$WebPort/);
  assert.match(nginx, /client_max_body_size 8256k;/);
});
