import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as sync from 'y-protocols/sync';
import { attachDemoRooms, isExternalDemoDelivery } from '../src/demoRooms.js';
import { createClientIpResolver } from '../src/security/clientIp.js';

const origin = 'http://localhost:5173';
const node = (id, type, config = {}) => ({ id, type, position: { x: 0, y: 0 }, data: { label: id, config } });
const graph = (method) => ({
  nodes: [method ? node('start', 'webhookTrigger', { method }) :
    node('start', 'manualTrigger', { initialItems: [{ ok: true }] }), node('end', 'output')],
  edges: [{ id: 'a', source: 'start', target: 'end' }], groups: [],
});

test('only the exact demo receiver permits non-browser delivery before the standard origin check', () => {
  const endpoint = '/api/demo/hooks/' + 'a'.repeat(43);
  const permits = (path, method, headers = {}) => isExternalDemoDelivery({
    method, headers: { authorization: 'Bearer ' + 'b'.repeat(43), ...headers },
  }, path);
  assert.equal(permits(endpoint, 'POST'), true);
  assert.equal(permits(endpoint, 'GET'), true);
  assert.equal(permits(endpoint, 'PATCH'), false);
  assert.equal(permits(endpoint, 'POST', { origin: 'https://invalid.example' }), false);
  assert.equal(permits(endpoint, 'POST', { 'sec-fetch-site': 'cross-site' }), false);
  assert.equal(permits(endpoint, 'POST', { authorization: 'Bearer malformed' }), false);
  assert.equal(permits(endpoint, 'POST', { authorization: undefined }), false);
  for (const path of ['/api/demo/rooms', '/api/demo/runs', '/api/boards', endpoint + '/manage', endpoint.slice(0, -1)])
    assert.equal(permits(path, 'POST'), false);
});

async function setup(t, method, resolveIp) {
  const server = createServer((req, res) => {
    void service.handleHttp(req, res, new URL(req.url, origin)).then(handled => {
      if (!handled) { res.writeHead(404); res.end(); }
    });
  });
  const service = attachDemoRooms(server, { allowedOrigins: [origin], resolveIp });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const sockets = [];
  t.after(async () => {
    for (const ws of sockets) ws.terminate();
    service.close();
    await new Promise(resolve => server.close(resolve));
  });
  async function post(path, body, expected = 200) {
    const response = await fetch(base + '/api/demo/' + path, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, expected, path + ': ' + (result.code ?? response.status));
    return result;
  }
  const room = await post('rooms', { graph: graph(method), name: '  討論 A  ', nickname: 'Ada' }, 201);
  const call = (action, body, status) => post('rooms/' + room.id + '/' + action, body, status);
  const owner = await call('join', { token: room.ownerToken });
  const editor = await call('join', { token: room.editorToken, nickname: 'Ben' });
  const viewer = await call('join', { token: room.viewerToken });
  const manage = (action, data = {}, status) => call('manage', { token: owner.token, action, ...data }, status);
  const socket = async (token) => {
    const ws = new WebSocket(base.replace('http:', 'ws:') + '/demo-collab/' + room.id + '?token=' + token, { origin });
    sockets.push(ws);
    await once(ws, 'open');
    return ws;
  };
  return { base, room, service, call, post, owner, editor, viewer, manage, socket };
}

test('demo create quotas separate clients only behind a configured ingress', async t => {
  for (const trusted of [false, true]) {
    const { base } = await setup(t, undefined, createClientIpResolver(trusted ? '127.0.0.1' : ''));
    const create = async ip => {
      const response = await fetch(base + '/api/demo/rooms', {
        method: 'POST', headers: { origin, 'content-type': 'application/json', 'x-overdrive-client-ip': ip },
        body: JSON.stringify({ graph: graph() }),
      });
      await response.json();
      return response.status;
    };
    // setup() reserves one slot for the loopback address.
    for (let i = 0; i < 4; i++) assert.equal(await create('127.0.0.1'), 201);
    assert.equal(await create('127.0.0.1'), 429);
    assert.equal(await create('192.0.2.1'), trusted ? 201 : 429);
  }
});

test('individual sessions, role-specific invitation rotation, removal and closure', async t => {
  const { room, service, call, post, owner, editor, viewer, manage, socket } = await setup(t);
  assert.equal(owner.role, 'owner');
  assert.equal(owner.name, '討論 A');
  assert.equal(owner.nickname, 'Ada');
  assert.notEqual(owner.token, room.ownerToken);
  assert.notEqual(editor.token, room.editorToken);
  assert.equal(viewer.editorToken, undefined);
  assert.equal(viewer.viewerToken, undefined);
  assert.ok(viewer.participants.every(user => !('token' in user)));
  assert.equal(JSON.stringify(viewer).includes(room.ownerToken), false);
  assert.equal((await call('join', { participantToken: editor.token })).participantId, editor.participantId);
  const previousByRole = { editor: editor.token, viewer: viewer.token };
  assert.equal((await call('join', { token: room.viewerToken, previousByRole })).participantId, viewer.participantId);
  assert.equal((await call('join', { token: room.editorToken, previousByRole })).participantId, editor.participantId);
  const second = await post('rooms', { graph: graph() }, 201);
  await post('rooms/' + second.id + '/join', { participantToken: editor.token }, 403);
  await post('rooms/' + second.id + '/manage', { token: owner.token, action: 'state' }, 403);
  await manage('close', { token: room.editorToken }, 403);
  await manage('close', { token: editor.token }, 403);
  await manage('permissions', { permissions: { extraPermission: true } }, 400);
  await manage('permissions', { permissions: { allowViewerResults: 1 } }, 400);
  await manage('remove', { participantId: owner.participantId }, 400);
  assert.equal((await manage('rename', { name: 'Room B' })).name, 'Room B');
  const ws = await socket(editor.token);
  const peer = await socket(viewer.token);
  assert.equal((await manage('state')).participants.filter(item => item.online).length, 2);
  const next = await manage('rotate', { role: 'editor' });
  assert.equal(next.viewerToken, room.viewerToken);
  assert.notEqual(next.editorToken, room.editorToken);
  await call('join', { token: room.editorToken }, 404);
  await call('join', { token: room.editorToken, previousByRole }, 404);
  assert.equal((await manage('nickname', { nickname: 'Ben 2', token: editor.token })).nickname, 'Ben 2');
  const revoked = once(ws, 'close');
  await manage('remove', { participantId: editor.participantId });
  assert.equal((await revoked)[0], 4403);
  await manage('state', { token: editor.token }, 403);
  await call('join', { participantToken: editor.token }, 403);
  await call('join', { token: next.editorToken }, 404);
  await manage('permissions', { permissions: { sharingEnabled: false } });
  await call('join', { token: room.viewerToken }, 404);
  assert.equal((await manage('state', { token: viewer.token })).role, 'viewer');
  const closed = once(peer, 'close');
  assert.deepEqual(await manage('close'), { closed: true });
  assert.equal((await closed)[0], 4404);
  assert.equal(service.rooms.has(room.id), false);
  assert.equal(service.rooms.has(second.id), true);
  await call('join', { token: room.ownerToken }, 404);
});

test('temporary room comments use server identity, enforce viewer policy and stay outside the graph', async t => {
  const { room, service, call, owner, editor, viewer, manage } = await setup(t);
  const comments = (user, action, body, status) => call('comments', { token: user.token, action, ...body }, status);
  const first = { body: '測試留言', point: { x: 1, y: 2 }, authorId: owner.participantId, authorName: 'Wrong' };
  await comments(viewer, 'add', first, 403);
  const { threads: [thread] } = await comments(editor, 'add', first);
  assert.equal(thread.messages[0].authorId, editor.participantId);
  assert.equal(thread.messages[0].authorName, editor.nickname);
  const target = { threadId: thread.id, messageId: thread.messages[0].id };
  await comments(owner, 'edit', { ...target, body: 'changed' }, 403);
  await comments(editor, 'edit', { ...target, body: 'changed' });
  assert.equal((await comments(viewer, 'list')).threads[0].messages[0].body, 'changed');
  await manage('permissions', { permissions: { allowViewerComments: true } });
  await comments(viewer, 'resolve', { ...target, resolved: true }, 403);
  await comments(viewer, 'reply', { ...target, body: 'agreed' });
  await comments(viewer, 'delete', target, 403);
  assert.equal((await comments(owner, 'resolve', { ...target, resolved: true })).threads[0].resolved, true);
  assert.equal((await comments(owner, 'delete', target)).threads[0].messages.length, 1);
  assert.equal(JSON.stringify(service.rooms.get(room.id).doc.toJSON()).includes('agreed'), false);
  await comments(owner, 'add', { ...first, body: 'a'.repeat(2001) }, 400);
});

test('the 12-client cap includes legacy invitation sockets and the owner can remove them', async t => {
  const { room, owner, editor, viewer, socket, manage } = await setup(t);
  const legacy = await socket(room.editorToken);
  const state = await manage('state');
  const transient = state.participants.find(user => user.online);
  assert.ok(transient && transient.id !== editor.participantId);
  const clients = await Promise.all(Array.from({ length: 11 }, (_, index) =>
    socket([owner, editor, viewer][index % 3].token)));
  await assert.rejects(socket(viewer.token), /429/);
  const removed = once(legacy, 'close');
  await manage('remove', { participantId: transient.id });
  assert.equal((await removed)[0], 4403);
  assert.ok(clients.every(ws => ws.readyState === WebSocket.OPEN));
});

test('demo runs accept 30 nodes, reject larger graphs and bound per-room result history', async t => {
  const { room, owner, call, post } = await setup(t);
  const start = { roomId: room.id, token: owner.token, triggerId: 'start', shareResult: true };
  const full = graph();
  for (let i = 0; i < 28; i++) full.nodes.push(node('extra' + i, 'output'));
  const first = await post('runs', { ...start, graph: full });
  full.nodes.push(node('excess', 'output'));
  assert.equal((await post('runs', { ...start, graph: full }, 400)).code, 'DEMO_GRAPH_LIMIT');
  for (let i = 0; i < 8; i++) await post('runs', { ...start, graph: graph() });
  const recent = await call('results', { token: owner.token });
  assert.equal(recent.runs.length, 8);
  await call('results', { token: owner.token, runId: first.id }, 404);
  await post('runs', { ...start, graph: graph() });
  await post('runs', { ...start, graph: graph() }, 429);
});

test('manual results are private by default and shared only with current authorized participants', async t => {
  const { room, call, post, owner, editor, viewer, manage } = await setup(t);
  const run = (opts, status) => post('runs', { roomId: room.id, token: editor.token, graph: graph(),
    triggerId: 'start', ...opts }, status);
  await run({});
  assert.deepEqual((await call('results', { token: viewer.token })).runs, []);
  const shared = await run({ shareResult: true });
  const read = await call('results', { token: viewer.token, runId: shared.id });
  assert.equal(read.runs[0].executorName, editor.nickname);
  assert.equal(read.run.status, 'success');
  await run({ shareResult: true, privateInputs: { start: 'example' } }, 400);
  const sensitive = graph();
  sensitive.nodes[0].data.config.initialItems = [{ password: 'example' }];
  await run({ graph: sensitive, shareResult: true }, 400);
  await manage('permissions', { permissions: { allowViewerResults: false, allowEditorShare: false, allowEditorRun: false } });
  await call('results', { token: viewer.token, runId: shared.id }, 403);
  await run({}, 403);
  await run({ token: room.editorToken }, 403);
  await run({ token: viewer.token }, 403);
  await run({ token: owner.token });
  assert.equal((await manage('state', { token: editor.token })).editorToken, undefined);
  assert.equal((await call('results', { token: owner.token })).runs.length, 1);
});

test('room sample HTTP runs without the public network and publishes only the opted-in result', async t => {
  const { room, editor, viewer, post, call } = await setup(t);
  const workflow = graph();
  workflow.nodes.splice(1, 0, node('http-1', 'httpRequest', { method: 'GET', urlMode: 'fixed',
    url: 'https://tcgbusfs.blob.core.windows.net/dotapp/youbike/v2/youbike_immediate.json' }));
  workflow.edges = [{ id: 'a', source: 'start', target: 'http-1' }, { id: 'b', source: 'http-1', target: 'end' }];
  const run = await post('runs', { token: editor.token, roomId: room.id, graph: workflow,
    sample: true, triggerId: 'start', shareResult: true });
  assert.equal(run.status, 'success');
  const shared = await call('results', { token: viewer.token, runId: run.id });
  assert.equal(shared.run.sample, true);
  assert.equal(shared.run.nodeRuns.at(-1).inputItems.length, 15);
  assert.equal(JSON.stringify(shared).includes(editor.token), false);
});

for (const method of ['GET', 'POST']) test('room Webhook ' + method + ' requires one-time-issued Bearer secret and a live owner activation', async t => {
  const { base, call, owner, editor, manage } = await setup(t, method);
  const settings = (action, token = owner.token, status) => call('webhook', { action, triggerId: 'start', token }, status);
  await settings('create', editor.token, 403);
  const { path, secret } = await settings('create');
  assert.equal(path.includes(secret), false);
  assert.equal((await settings('state')).secret, undefined);
  const send = async (key, verb = method, other = {}, data = { order: 42 }) => {
    const response = await fetch(base + path + '?item=42', {
      method: verb, headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', ...other },
      ...(verb === 'POST' && { body: JSON.stringify(data) }),
    });
    return { status: response.status, value: await response.json() };
  };
  assert.equal((await send('wrong')).status, 401);
  assert.equal((await send(secret, method, { origin: 'https://invalid.example' })).status, 403);
  assert.equal((await send(secret, method === 'GET' ? 'POST' : 'GET')).status, 405);
  if (method === 'POST') assert.equal((await send(secret, method, {}, { apiKey: 'example' })).status, 400);
  const accepted = await send(secret);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.value.status, 'success');
  assert.equal(accepted.value.nodeRuns, undefined);
  const read = await call('results', { token: editor.token, runId: accepted.value.id });
  assert.equal(JSON.stringify(read).includes(secret), false);
  assert.equal(read.run.nodeRuns[0].outputItemsByPort.main[0].json.query.item, '42');
  const rotated = await settings('rotate');
  assert.equal((await send(secret)).status, 401);
  assert.equal((await send(rotated.secret)).status, 200);
  await settings('disable');
  assert.equal((await send(rotated.secret)).status, 404);
  await manage('close');
  assert.equal((await send(rotated.secret)).status, 404);
});

test('only accepted Yjs changes to a live Webhook trigger revoke it, including across undo', { timeout: 10_000 }, async t => {
  const { base, room, service, owner, editor, viewer, call, socket } = await setup(t, 'GET');
  const webhook = action => call('webhook', { token: owner.token, triggerId: 'start', action });
  const { path, secret } = await webhook('create');
  const deliver = async key => {
    const response = await fetch(base + path, { headers: { authorization: 'Bearer ' + key } });
    await response.json();
    return response.status;
  };
  const serverDoc = service.rooms.get(room.id).doc;
  const doc = new Y.Doc();
  t.after(() => doc.destroy());
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(serverDoc));
  const nodes = doc.getMap('nodes');
  const undo = new Y.UndoManager(nodes, { captureTimeout: 0 });
  const ws = await socket(editor.token);
  function sendUpdate(client) {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, 0);
    sync.writeUpdate(encoder, Y.encodeStateAsUpdate(doc, Y.encodeStateVector(serverDoc)));
    client.send(encoding.toUint8Array(encoder));
  }
  async function apply(change) {
    change?.();
    const applied = new Promise(resolve => serverDoc.once('update', resolve));
    sendUpdate(ws);
    await applied;
  }
  await apply(() => doc.transact(() => {
    const trigger = nodes.get('start');
    trigger.set('label', 'New name');
    trigger.set('x', 10);
    trigger.set('base', JSON.stringify({ ...JSON.parse(trigger.get('base')), width: 220 }));
    nodes.get('end').set('y', 20);
  }));
  assert.equal((await webhook('state')).enabled, true);
  assert.equal(await deliver(secret), 200);

  nodes.delete('start');
  const readOnly = await socket(viewer.token);
  const rejected = once(readOnly, 'close');
  sendUpdate(readOnly);
  assert.equal((await rejected)[0], 4403);
  assert.equal((await webhook('state')).enabled, true);

  await apply();
  assert.equal(await deliver(secret), 404);
  assert.equal((await webhook('state')).enabled, false);
  await apply(() => undo.undo());
  assert.equal(serverDoc.getMap('nodes').has('start'), true);
  assert.equal((await webhook('state')).enabled, false);
  assert.equal(await deliver(secret), 404);
  const fresh = await webhook('create');
  assert.equal(await deliver(secret), 401);
  assert.equal(await deliver(fresh.secret), 200);

  for (const replacement of [node('start', 'webhookTrigger', { method: 'POST' }), node('start', 'manualTrigger')]) {
    await apply(() => nodes.get('start').set('base', JSON.stringify(replacement)));
    assert.equal((await webhook('state')).enabled, false);
    await apply(() => undo.undo());
    assert.equal((await webhook('state')).enabled, false);
    await webhook('create');
  }
  // A reconnect can merge deletion and undo into a single update with the same node id.
  await apply(() => { nodes.delete('start'); undo.undo(); });
  assert.equal(serverDoc.getMap('nodes').has('start'), true);
  assert.equal((await webhook('state')).enabled, false);
});
