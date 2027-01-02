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
import { runNodeStep, runWorkflow } from '../../worker/src/engine.js';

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
      if (state.respond) return state.respond(init);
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
  const { id, revision } = created.data.connection;
  assert.ok(revision);
  assert.deepEqual(created.data.connection, { id, name: input.name, revision, members: [] });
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
  assert.equal((await call({ action: 'delete', id, revision })).status, 404);
  await assert.rejects(service.verifyActivation(pool, bob.id, [node(id)]), /DISCORD_CONNECTION_NOT_FOUND/);
  await assert.rejects(service.sender(bob, board, async () => true)(id, {}), /DISCORD_CONNECTION_NOT_FOUND/);
  state.user = alice;
  await service.verifyActivation(pool, alice.id, [node(id)]);
  assert.equal((await call({ action: 'delete', id, revision })).status, 200);
  await assert.rejects(service.sender(alice, board, async () => true)(id, {}), /DISCORD_CONNECTION_NOT_FOUND/);
  assert.ok(out.every(row => row.method === 'GET'));
});

test('edit preserves the binding, requires explicit confirmation and verifies a replacement before saving', async t => {
  const { state, call, service, out, vault } = await fixture(t);
  const created = (await call({ action: 'create', name: 'Old', url })).data.connection;
  const { id, revision } = created;
  const edit = { action: 'update', id, revision, name: '  New  ' };
  const renamed = (await call(edit)).data.connection;
  assert.equal(renamed.id, id);
  assert.equal(renamed.name, 'New');
  assert.notEqual(renamed.revision, revision);
  assert.equal(out.length, 1, 'rename leaves an existing URL private and does not probe it');
  assert.equal((await call(edit)).status, 409);
  assert.equal((await call({ ...edit, revision: undefined })).status, 409);
  assert.equal((await call({ ...edit, action: 'delete' })).status, 409);
  const url2 = url.replace(secret, 'y'.repeat(50));
  const replacement = { ...edit, revision: renamed.revision, url: url2 };
  assert.equal((await call(replacement)).data.code, 'DISCORD_CONFIRM_CHANGE');
  replacement.confirmChange = true;
  assert.equal((await call({ ...replacement, url: '' })).data.code, 'DISCORD_INVALID_URL');
  state.user = bob;
  assert.equal((await call(replacement)).status, 404);
  state.user = alice;
  assert.equal(out.length, 1);
  state.status = 404;
  assert.equal((await call(replacement)).data.code, 'DISCORD_VERIFY_FAILED');
  const account = await vault.forAccount(alice.id);
  assert.equal(await account.resolve(id), url);
  state.status = 200;
  const result = await call(replacement);
  assert.equal(result.status, 200);
  assert.equal(result.data.connection.id, id);
  assert.ok(!JSON.stringify(result).includes('webhooks/'));
  assert.equal(out.at(-1).method, 'GET');
  await service.sender(alice, board, async () => true)(id, { content: 'test' });
  assert.equal(out.at(-1).target, url2 + '?wait=true');
});

test('editing during URL verification or losing permission must not overwrite the saved destination', async t => {
  const { state, call, vault } = await fixture(t);
  const { id, revision } = (await call({ action: 'create', name: 'Old', url })).data.connection;
  const account = await vault.forAccount(alice.id);
  const replace = { action: 'update', id, revision, name: 'New', url: url.replace(secret, 'y'.repeat(50)), confirmChange: true };
  const verified = () => Response.json({ type: 1, id: hookId, channel_id: '42', name: 'ok' });
  state.respond = () => { state.authorized = false; return verified(); };
  assert.equal((await call(replace)).status, 403);
  state.authorized = true;
  state.respond = async () => {
    await account.update(id, { name: 'Saved elsewhere', revision });
    return verified();
  };
  assert.equal((await call(replace)).data.code, 'DISCORD_CHANGED');
  assert.equal(await account.resolve(id), url);
  assert.equal((await account.list())[0].name, 'Saved elsewhere');
});

test('only saved users of the executing account and selected connection may be mentioned', async t => {
  const { call, state, out, service } = await fixture(t);
  let connection = (await call({ action: 'create', name: 'Team', url })).data.connection;
  const { id } = connection;
  const userIds = ['1'.repeat(18), '2'.repeat(18)];
  const request = (action, changes) => call({ action, id, revision: connection.revision, ...changes });
  const first = { name: '小明', userId: userIds[0] };
  for (const role of ['viewer', 'guest-editor']) {
    state.user = { ...alice, role };
    assert.equal((await request('addMember', first)).status, 403);
  }
  state.user = bob;
  assert.equal((await request('addMember', first)).status, 404);
  state.user = alice;
  assert.equal((await request('addMember', { ...first, expectedAccountId: bob.id })).status, 403);
  for (const person of [first, { name: '小華', userId: userIds[1] }]) {
    connection = (await request('addMember', person)).data.connection;
  }
  assert.equal((await request('addMember', first)).data.code, 'DISCORD_DUPLICATE_MEMBER');
  assert.equal((await request('addMember', { name: '@here', userId: '3'.repeat(18) })).data.code, 'DISCORD_INVALID_MEMBER');
  const memberIds = connection.members.map(m => m.id);
  const saved = node(id);
  saved.data.config.memberIds = memberIds;
  await service.verifyActivation(pool, alice.id, [saved]);
  const send = service.sender(alice, board, async () => true);
  const forged = { content: '@everyone @here <@&123> <@999>', allowed_mentions: { parse: ['everyone'], users: ['999'] } };
  await send(id, forged, undefined, memberIds);
  assert.deepEqual(out.at(-1).payload, {
    content: '<@' + userIds[0] + '> <@' + userIds[1] + '>\n' + forged.content,
    allowed_mentions: { parse: [], users: userIds },
  });
  const embeds = [{ description: '@here' }];
  await send(id, { embeds }, undefined, [memberIds[1]]);
  assert.deepEqual(out.at(-1).payload, { embeds, content: '<@' + userIds[1] + '>', allowed_mentions: { parse: [], users: [userIds[1]] } });
  const other = (await call({ action: 'create', name: 'Other', url })).data.connection;
  await assert.rejects(send(other.id, forged, undefined, memberIds), /DISCORD_MEMBER_NOT_FOUND/);
  await assert.rejects(send(id, forged, undefined, userIds), /DISCORD_MEMBER_NOT_FOUND/);
  const memberId = memberIds[0];
  connection = (await request('updateMember', { memberId, ...first, name: '明' })).data.connection;
  assert.equal(connection.members[0].id, memberId);
  connection = (await request('deleteMember', { memberId })).data.connection;
  await assert.rejects(send(id, forged, undefined, memberIds), /DISCORD_MEMBER_NOT_FOUND/);
  await assert.rejects(service.verifyActivation(pool, alice.id, [saved]), /DISCORD_MEMBER_NOT_FOUND/);
  assert.equal(out.filter(r => r.method === 'POST').length, 2);
});

test('107 ranked YouBike stations arrive once and in order at the simulated Discord webhook', async t => {
  const { call, service, out } = await fixture(t);
  const id = (await call({ action: 'create', name: 'YouBike', url })).data.connection.id;
  const input = Array.from({ length: 107 }, (_, i) => ({ json: {
    站點: 'YouBike2.0_測試公園自行車站' + String(i + 1).padStart(3, '0'), 行政區: '大安區', 可借車輛: 10, 可還車位: 15,
  } }));
  const expected = input.map(({ json }, i) =>
    (['🥇', '🥈', '🥉'][i] ?? (i + 1) + '.') + ' ' + json.站點 + '　可借 10 輛，空位 15 個');
  for (const [format, sizes] of [['embed', [95, 12]], ['text', [45, 45, 17]]]) {
    const before = out.length;
    const step = node(id);
    step.data.config = { connectionId: id, format };
    const result = await runNodeStep(step, input, { sendDiscord: service.sender(alice, board, async () => true) });
    assert.equal(result.status, 'success', result.error);
    assert.deepEqual(result.outputItemsByPort.main, [{ json: { sent: sizes.length, items: 107 } }]);
    const batches = out.slice(before).map(({ method, payload }) => {
      assert.equal(method, 'POST');
      assert.deepEqual(payload.allowed_mentions, { parse: [] });
      if (format === 'embed') {
        const [embed] = payload.embeds;
        assert.ok(embed.description.length <= 4096);
        assert.equal(embed.title, '大安區 YouBike 即時排行');
        assert.ok(embed.timestamp);
        return embed.description.split('\n');
      }
      assert.ok(payload.content.length <= 2000);
      const lines = payload.content.split('\n');
      assert.equal(lines.shift(), '大安區 YouBike 即時排行');
      assert.match(lines.pop(), /^<t:\d+:t>$/);
      return lines;
    });
    assert.deepEqual(batches.map(rows => rows.length), sizes);
    assert.deepEqual(batches.flat(), expected);
  }
});

test('a split workflow notification broadcasts only once through a saved connection', async t => {
  const { call, service, out } = await fixture(t);
  const id = (await call({ action: 'create', name: 'alerts', url })).data.connection.id;
  const rows = ['a', 'b'].map(letter => ({ line: letter.repeat(1500) + ' @everyone' }));
  const start = { id: 'trigger-1', type: 'manualTrigger', data: { config: { initialItems: rows } } };
  const notify = node(id);
  notify.data.config = { connectionId: id, format: 'text', mentionMode: 'here',
    title: '', content: '{{$json.line}}', showRank: false, showTime: false };
  const graph = { id: 'alerts', nodes: [start, notify],
    edges: [{ id: 'to-discord', source: start.id, sourceHandle: 'main', target: notify.id }] };
  const sendDiscord = service.sender(alice, board, async () => true, { confirmBroadcast: 'here' });
  const run = await runWorkflow(graph, { sendDiscord });
  assert.equal(run.status, 'success', run.error);
  const posts = out.filter(r => r.method === 'POST').map(r => r.payload);
  assert.deepEqual(posts, [
    { content: '@here\n' + rows[0].line.replace('@', '＠'), allowed_mentions: { parse: ['everyone'] } },
    { content: rows[1].line.replace('@', '＠'), allowed_mentions: { parse: [] } },
  ]);
});

test('only the confirmed broadcast token is allowed and webhook aliases share a single delivery', async t => {
  const { call, service, out, state } = await fixture(t);
  const add = async name => (await call({ action: 'create', name, url })).data.connection.id;
  const id = await add('alerts');
  const alias = await add('same destination');
  const sender = confirmBroadcast => service.sender(alice, board, async () => true, { confirmBroadcast });
  const payload = { content: 'Hello @everyone @here', allowed_mentions: { parse: ['users', 'everyone'] } };
  const before = out.length;
  await assert.rejects(sender()(id, payload, undefined, [], 'here'), /DISCORD_FORBIDDEN/);
  const send = sender('here');
  await assert.rejects(send(id, payload, undefined, [], 'everyone'), /DISCORD_FORBIDDEN/);
  await assert.rejects(send(id, payload, undefined, [randomUUID()], 'here'), /DISCORD_MEMBER_NOT_FOUND/);
  assert.equal(out.length, before);
  await send(id, payload, undefined, [], 'here');
  assert.deepEqual(out.at(-1).payload, { content: '@here\nHello ＠everyone ＠here', allowed_mentions: { parse: ['everyone'] } });
  await assert.rejects(send(alias, payload, undefined, [], 'here'), /DISCORD_BROADCAST_LIMIT/);
  assert.equal(out.length, before + 1);
  const embeds = [{ description: 'test' }];
  await sender('everyone')(id, { embeds }, undefined, [], 'everyone');
  assert.deepEqual(out.at(-1).payload, { embeds, content: '@everyone', allowed_mentions: { parse: ['everyone'] } });
  let calls = 0;
  state.respond = () => ++calls === 1 ? new Response(null, { status: 429, headers: { 'Retry-After': '0' } }) : new Response();
  const retry = service.sender(alice, board, async () => true, { webhook: true, confirmBroadcast: 'here' });
  await retry(id, payload, undefined, [], 'here');
  await assert.rejects(retry(alias, payload, undefined, [], 'here'), /DISCORD_BROADCAST_LIMIT/);
  assert.equal(calls, 2);
});

test('a changed destination or a removed recipient cannot receive a queued retry', async t => {
  for (const change of ['member', 'url']) {
    const { state, call, service, out, vault } = await fixture(t);
    const created = (await call({ action: 'create', name: 'A', url })).data.connection;
    const account = await vault.forAccount(alice.id);
    const { id, revision, members } = await account.editMember(created.id, {
      revision: created.revision, action: 'addMember', name: 'B', userId: '2'.repeat(18),
    });
    const memberId = members[0].id;
    state.respond = async () => {
      if (change === 'member') await account.editMember(id, { revision, action: 'deleteMember', memberId });
      else await account.update(id, { revision, name: 'A', url: url.replace(secret, 'z'.repeat(50)) });
      return new Response(null, { status: 429 });
    };
    const send = service.sender(alice, board, async () => true, { webhook: true });
    await assert.rejects(send(id, { content: 'ok' }, undefined, [memberId]),
      change === 'member' ? /DISCORD_MEMBER_NOT_FOUND/ : /DISCORD_CHANGED/);
    assert.equal(out.filter(row => row.method === 'POST').length, 1);
  }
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

test('Webhook delivery retries only an explicit Discord rate limit within budget, verifying access each time', async t => {
  const { call, service, state, out } = await fixture(t);
  const { id } = (await call({ action: 'create', name: 'alerts', url })).data.connection;
  let checks = 0;
  const send = service.sender(alice, board, async () => ++checks, { webhook: true });
  const limited = after => new Response(null, { status: 429, headers: { 'Retry-After': after } });
  const signals = new Set();
  state.respond = ({ signal }) => {
    signals.add(signal);
    return checks === 1 ? limited('0.3') : new Response();
  };
  await send(id, { content: 'test' });
  assert.equal(checks, 2);
  assert.equal(signals.size, 1);
  state.respond = () => limited('0');
  await assert.rejects(send(id, {}), /DISCORD_RATE_LIMIT/);
  assert.equal(checks, 5);
  state.respond = () => limited('10');
  await assert.rejects(send(id, {}), /DISCORD_RATE_LIMIT/);
  state.respond = () => new Response(null, { status: 503 });
  await assert.rejects(send(id, {}), /DISCORD_SEND_FAILED/);
  state.respond = () => { throw Object.assign(Error('reset'), { code: 'ECONNRESET' }); };
  await assert.rejects(send(id, {}), /DISCORD_SEND_FAILED/);
  assert.equal(out.filter(row => row.method === 'POST').length, 8);
});

test('Discord cancellation, permission loss and connection deletion prevent a retry', async t => {
  const { call, service, state, out, vault } = await fixture(t);
  const { id } = (await call({ action: 'create', name: 'alerts', url })).data.connection;
  const send = service.sender(alice, board, async () => true, { webhook: true });
  const controller = new AbortController();
  state.respond = () => {
    setTimeout(() => controller.abort(), 10);
    return new Response(null, { status: 429 });
  };
  await assert.rejects(send(id, {}, controller.signal), /DISCORD_FORBIDDEN/);
  state.respond = () => {
    state.authorized = false;
    return new Response(null, { status: 429 });
  };
  await assert.rejects(send(id, {}), /DISCORD_FORBIDDEN/);
  state.authorized = true;
  state.respond = async () => {
    await (await vault.forAccount(alice.id)).remove(id);
    return new Response(null, { status: 429 });
  };
  await assert.rejects(send(id, {}), /DISCORD_CONNECTION_NOT_FOUND/);
  assert.equal(out.filter(row => row.method === 'POST').length, 3);
});

test('Discord graph prompts for writes, blocks raw credentials and drops account binding on backup', async () => {
  const id = randomUUID();
  const graph = { nodes: [node(id)], edges: [] };
  const memberId = randomUUID();
  graph.nodes[0].data.config.memberIds = [memberId];
  assert.ok(requiresWriteConfirmation(graph.nodes));
  assert.equal(writeConfirmation(graph.nodes).discord, true);
  assert.throws(() => exportBoardTransfer({ board: { name: url }, graph }));
  const note = { id: 'n', type: 'stickyNote', position: { x: 0, y: 0 },
    data: { label: url, config: { [url]: 'test', text: 'do not export ' + url } } };
  const sanitized = exportBoardTransfer({ board: { name: 'Backup' }, graph: { nodes: [note], edges: [] } });
  assert.ok(!JSON.stringify(sanitized).includes(secret));
  const doc = exportBoardTransfer({ board: { name: 'Backup' }, graph });
  assert.ok(!JSON.stringify(doc).includes(id));
  assert.ok(!JSON.stringify(doc).includes(memberId));
  assert.deepEqual(graph.nodes[0].data.config.memberIds, [memberId]);
  const { graph: imported } = await parseBoardTransfer(doc, boardModuleRegistry);
  assert.equal(imported.nodes[0].data.config.content, 'Hello');
  doc.modules.workflow.data.nodes[0].data.config.memberIds = [memberId];
  await assert.rejects(parseBoardTransfer(doc, boardModuleRegistry));
  delete doc.modules.workflow.data.nodes[0].data.config.memberIds;
  doc.modules.workflow.data.nodes[0].data.config.mentionMode = 'here';
  await assert.rejects(parseBoardTransfer(doc, boardModuleRegistry));
  delete doc.modules.workflow.data.nodes[0].data.config.mentionMode;
  const alert = node(id);
  alert.data.config.mentionMode = 'everyone';
  const backup = exportBoardTransfer({ board: { name: 'Backup' }, graph: { nodes: [alert], edges: [] } });
  assert.equal(backup.modules.workflow.data.nodes[0].data.config.mentionMode, undefined);
  const online = node(id);
  online.data.config.mentionMode = 'here';
  assert.equal(writeConfirmation([online, alert]).broadcast, 'both');
  doc.modules.workflow.data.nodes[0].data.config.connectionId = id;
  await assert.rejects(parseBoardTransfer(doc, boardModuleRegistry));
  for (const memberIds of [null, ['1'.repeat(18)], [memberId, memberId], [{ name: 'test' }], ['{{$json.id}}']]) {
    graph.nodes[0].data.config.memberIds = memberIds;
    assert.throws(() => splitReactFlowBoardGraph(graph), /Invalid Discord/);
  }
  delete graph.nodes[0].data.config.memberIds;
  graph.nodes[0].data.config.content = 'prefix ' + url;
  assert.throws(() => splitReactFlowBoardGraph(graph), /Invalid Discord/);
  graph.nodes[0].data.config = { webhookUrl: 'other' };
  assert.throws(() => splitReactFlowBoardGraph(graph), /Invalid Discord/);
});
