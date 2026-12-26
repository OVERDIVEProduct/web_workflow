import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createDiscordVault } from '../src/boardModules/discordVault.js';
import { createDiscordConnections } from '../src/boardModules/discordConnections.js';
import { splitReactFlowBoardGraph } from '../src/boardModules/reactFlowBoardGraph.js';
import { exportBoardTransfer, parseBoardTransfer } from '../src/boardModules/boardTransfer.js';
import { boardModuleRegistry } from '../src/boardModules/moduleRegistry.js';
import { requiresWriteConfirmation, writeConfirmation } from '../src/boardModules/executionSnapshot.js';

const board = 'board-' + randomUUID();
const origin = 'http://localhost:5173';
const hookId = '1'.repeat(18);
const secret = 'x'.repeat(50);
const url = 'https://discord.com/api/webhooks/' + hookId + '/' + secret;
const alice = { id: randomUUID(), role: 'editor' };
const bob = { id: randomUUID(), role: 'owner' };
const pool = { query: async () => [[{ instance: 'test', schemaName: 'isolated' }]] };
const node = connectionId => ({ type: 'discord', id: 'd', position: { x: 0, y: 0 },
  data: { label: 'Discord', config: { connectionId, content: 'Hello' } } });

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'overdrive-discord-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { NODE_ENV: 'test', OVERDRIVE_DISCORD_DIR: root };
  const vault = createDiscordVault(pool, env);
  const out = [];
  const state = { user: alice, authorized: true, status: 200 };
  const acl = {
    getSession: async () => state.user,
    getBoardRole: async (_, actor) => actor.boardId === board && state.user.role,
    authorizeBoard: async (_, actor) => actor.action === 'workflow:execute' && state.authorized,
  };
  const service = createDiscordConnections({
    pool, acl, origins: new Set([origin]), vault, json: (_, status, data) => ({ status, data }),
    request: async (target, init) => {
      out.push({ target: target.href, method: init.method, payload: init.body && JSON.parse(init.body) });
      if (state.status === 'network') throw Error('Transport ' + target.href);
      return Response.json({ type: 1, channel_id: '42', id: hookId, token: secret, name: 'test' }, { status: state.status });
    },
  });
  const call = (body, headers = {}) => service.handle(Object.assign(Readable.from(body ? [JSON.stringify({
    expectedAccountId: state.user?.id, ...body,
  })] : []), { method: body ? 'POST' : 'GET', headers: { origin, 'content-type': 'application/json', ...headers } }), {}, board);
  return { root, env, vault, out, state, service, call };
}

test('Discord settings require a member editor, correct browser account, origin and canonical webhook URL', async t => {
  const { state, call, out } = await fixture(t);
  const input = { action: 'test', url };
  state.user = null;
  assert.equal((await call()).status, 401);
  for (const role of ['viewer', 'guest-editor']) {
    state.user = { ...alice, role };
    assert.equal((await call(input)).status, 403);
    assert.equal((await call()).status, 403);
  }
  state.user = alice;
  assert.equal((await call(input, { origin: 'https://untrusted.example' })).status, 403);
  assert.equal((await call(input, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await call({ ...input, expectedAccountId: bob.id })).status, 403);
  assert.equal((await call({ ...input, extra: 'x'.repeat(5000) })).status, 413);
  for (const bad of [url + '?redirect=1', url.replace('https:', 'http:'), url.replace('.com', '.com.example'),
    url.replace('discord.com', '127.0.0.1'), url.replace('discord.com', 'user@discord.com'), '']) {
    assert.equal((await call({ ...input, url: bad })).data.code, 'DISCORD_INVALID_URL');
  }
  assert.equal((await call({ action: 'create', name: url, url })).data.code, 'DISCORD_INVALID_NAME');
  assert.equal(out.length, 0);
  assert.deepEqual(await call(input), { status: 200, data: { ok: true, webhookName: 'test' } });
  assert.deepEqual((await call()).data.connections, []);
  assert.deepEqual(out.map(row => row.method), ['GET']);
});

test('Discord credentials persist encrypted, are private to one account and instance, and can be revoked', async t => {
  const { root, env, state, call, service, out } = await fixture(t);
  const input = { action: 'create', name: 'YouBike', url };
  const created = await call(input);
  assert.equal(created.status, 201);
  const { id } = created.data.connection;
  assert.deepEqual(created.data.connection, { id, name: input.name });
  assert.deepEqual((await call()).data, { accountId: alice.id, connections: [created.data.connection] });
  assert.equal((await call({ ...input, name: '  YOUbike ' })).data.code, 'DISCORD_DUPLICATE');
  const files = (await readdir(root, { recursive: true })).filter(file => file.endsWith('.enc'));
  assert.equal(files.length, 1);
  const encrypted = await readFile(join(root, files[0]));
  assert.ok(!encrypted.includes(secret) && !encrypted.includes('YouBike'));
  const restart = await createDiscordVault(pool, env).forAccount(alice.id);
  assert.equal(await restart.resolve(id), url);
  const other = { query: async () => [[{ instance: 'other', schemaName: 'isolated' }]] };
  assert.deepEqual(await (await createDiscordVault(other, env).forAccount(alice.id)).list(), []);
  const wrongKey = await createDiscordVault(pool, { ...env, OVERDRIVE_DISCORD_KEY: '0'.repeat(64) }).forAccount(alice.id);
  await assert.rejects(wrongKey.list());
  await assert.rejects(createDiscordVault(pool, { ...env, NODE_ENV: 'production' }).forAccount(alice.id), /DISCORD_UNAVAILABLE/);
  state.user = bob;
  assert.deepEqual((await call()).data.connections, []);
  assert.equal((await call({ action: 'delete', id })).status, 404);
  await assert.rejects(service.verifyActivation(pool, bob.id, [node(id)]), /DISCORD_CONNECTION_NOT_FOUND/);
  await assert.rejects(service.sender(bob, board, async () => true)(id, {}), /DISCORD_CONNECTION_NOT_FOUND/);
  state.user = alice;
  await service.verifyActivation(pool, alice.id, [node(id)]);
  assert.equal((await call({ action: 'delete', id })).status, 200);
  await assert.rejects(service.sender(alice, board, async () => true)(id, {}), /DISCORD_CONNECTION_NOT_FOUND/);
  assert.ok(out.every(row => row.method === 'GET'));
});

test('send rechecks permission, waits for Discord, disables mentions, never retries or leaks transport errors', async t => {
  const { call, state, out, service } = await fixture(t);
  const { id } = (await call({ action: 'create', name: 'team', url })).data.connection;
  const send = service.sender(alice, board, async () => true);
  await assert.rejects(service.sender(alice, board, async () => false)(id, {}), /DISCORD_FORBIDDEN/);
  await assert.rejects(send(id, {}, AbortSignal.abort()), /DISCORD_FORBIDDEN/);
  state.authorized = false;
  await assert.rejects(send(id, {}), /DISCORD_FORBIDDEN/);
  state.authorized = true;
  assert.equal(out.length, 1);
  await send(id, { content: '@everyone', allowed_mentions: { parse: ['everyone'] } });
  assert.deepEqual(out[1], { method: 'POST', target: url + '?wait=true',
    payload: { content: '@everyone', allowed_mentions: { parse: [] } } });
  for (const status of [429, 302, 500, 'network']) {
    state.status = status;
    await assert.rejects(send(id, {}), { message: status === 429 ? 'DISCORD_RATE_LIMIT' : 'DISCORD_SEND_FAILED' });
    assert.ok(!JSON.stringify(await call({ action: 'test', url })).includes(secret));
  }
  assert.equal(out.filter(row => row.method === 'POST').length, 5);
});

test('Discord graph prompts for writes, blocks raw credentials and drops account binding on backup', async () => {
  const id = randomUUID();
  const graph = { nodes: [node(id)], edges: [] };
  assert.ok(requiresWriteConfirmation(graph.nodes));
  assert.equal(writeConfirmation(graph.nodes).discord, true);
  assert.throws(() => exportBoardTransfer({ board: { name: url }, graph }));
  const note = { id: 'n', type: 'stickyNote', position: { x: 0, y: 0 },
    data: { label: url, config: { [url]: 'test', text: 'do not export ' + url } } };
  const sanitized = exportBoardTransfer({ board: { name: 'Backup' }, graph: { nodes: [note], edges: [] } });
  assert.ok(!JSON.stringify(sanitized).includes(secret));
  const doc = exportBoardTransfer({ board: { name: 'Backup' }, graph });
  assert.ok(!JSON.stringify(doc).includes(id));
  const { graph: imported } = await parseBoardTransfer(doc, boardModuleRegistry);
  assert.equal(imported.nodes[0].data.config.content, 'Hello');
  doc.modules.workflow.data.nodes[0].data.config.connectionId = id;
  await assert.rejects(parseBoardTransfer(doc, boardModuleRegistry));
  graph.nodes[0].data.config.content = 'prefix ' + url;
  assert.throws(() => splitReactFlowBoardGraph(graph), /Invalid Discord/);
  graph.nodes[0].data.config = { webhookUrl: 'other' };
  assert.throws(() => splitReactFlowBoardGraph(graph), /Invalid Discord/);
});
