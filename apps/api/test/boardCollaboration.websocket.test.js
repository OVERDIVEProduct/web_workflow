// WebSocket persistence, multi-user collaboration, authorization and recovery.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { RunStore } from '../src/runStore.js';
import { attachRunEventsGateway } from '../src/runEventsGateway.js';
import { runWorkflow } from '../../worker/src/engine.js';
import http from 'node:http';
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import { attachBoardCollaborationGateway, BoardCollaborationRooms } from '../src/boardModules/boardCollaboration.js';
import * as decoding from 'lib0/decoding';
import { WebsocketProvider } from 'y-websocket';
import { splitReactFlowBoardGraph } from '../src/boardModules/index.js';
import { YJS_DURABILITY_MESSAGE, projectYjsGraph } from '../../../packages/shared/src/yjsDurability.js';

{
const boardId = "board-00000000-4100-4000-8000-000000000001";
const boardActor = { userId: "user-1", authorizeBoard: async () => true };

function noteUpdate() {
  const doc = new Y.Doc();
  const node = new Y.Map();
  node.set("base", JSON.stringify({ type: "stickyNote", data: {} }));
  node.set("x", 12); node.set("y", 24); node.set("label", "from websocket");
  doc.getMap("nodes").set("note-1", node);
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 0);
  syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(doc));
  doc.destroy();
  return encoding.toUint8Array(encoder);
}

test("authenticated Yjs WebSocket persists the graph projection before broadcasting", async () => {
  const events = [];
  let persistResolve;
  const persisted = new Promise(resolve => { persistResolve = resolve; });
  const service = {
    async loadReactFlowBoardGraph(id, actor) {
      assert.equal(await actor.authorizeBoard({}, id, "board:read"), true);
      return { board: { revision: 1 }, graph: { nodes: [], edges: [], groups: [] }, modules: [
        { type: "canvas", revision: 0 }, { type: "workflow", revision: 0 },
      ] };
    },
    async loadYjsRecovery() { return { snapshot: null, updates: [] }; },
    async persistCollaborativeUpdate(id, update, modules, revisions, actor) {
      assert.equal(id, boardId);
      assert.equal(await actor.authorizeBoard({}, id, "board:edit"), true);
      assert.equal(modules.find(module => module.type === "canvas").data.objects[0].data.label, "from websocket");
      assert.deepEqual(revisions, { canvas: 0, workflow: 0 });
      events.push("mysql-commit");
      persistResolve();
      return { boardId: id, updateSeq: 1, duplicate: false, moduleRevisions: { canvas: 1, workflow: 1 }, boardRevision: 3 };
    },
  };
  const pool = { async execute() { return [[{ id: "user-1", display_name: "Test Member", email: "test@example.test" }]]; } };
  const aclAdapter = { async authorizeBoard(_connection, principal) { return principal.userId === "user-1"; } };
  const server = http.createServer();
  const gateway = attachBoardCollaborationGateway(server, { pool, service, aclAdapter, allowedOrigins: ["http://127.0.0.1:5173"] });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const socket = new WebSocket(`ws://127.0.0.1:${address.port}/collab/overdrive-${boardId}`, {
    headers: { cookie: "overdrive_account_session=opaque-test-session", origin: "http://127.0.0.1:5173" },
  });
  try {
    const received = new Promise((resolve, reject) => {
      socket.once("error", reject);
      socket.on("message", data => {
        if (events.includes("mysql-commit")) {
          events.push("client-broadcast");
          resolve(new Uint8Array(data));
        }
      });
    });
    await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
    socket.send(noteUpdate());
    await persisted;
    const message = await Promise.race([
      received,
      new Promise((_, reject) => setTimeout(() => reject(new Error("No durable Yjs broadcast arrived.")), 1500)),
    ]);
    assert.equal(message[0] >= 0, true);
    assert.deepEqual(events, ["mysql-commit", "client-broadcast"]);
  } finally {
    socket.close();
    gateway.close();
    await new Promise(resolve => server.close(resolve));
  }
});
}

{
const A = 'board-00000000-4100-4000-8000-000000000001', B = 'board-00000000-4100-4000-8000-000000000002';
const origin = 'http://localhost:5173';
const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(predicate, label = 'condition', timeout = 5000) { const end = Date.now() + timeout; while (!predicate()) {
    if (Date.now() > end)
        throw Error(`timeout: ${label}`);
    await pause(10);
} }
const forbidden = () => Object.assign(Error('forbidden'), { status: 403 });
function empty() { const doc = new Y.Doc(); doc.getMap('workflowMetadata').set('initialized', true); const snapshot = { stateUpdate: Y.encodeStateAsUpdate(doc), revision: 1, throughUpdateSeq: 0 }; doc.destroy(); return { graph: { nodes: [], edges: [], groups: [] }, snapshot, updates: [], rev: 0 }; }
function note(doc, id, origin) { doc.transact(() => { const n = new Y.Map(); n.set('base', JSON.stringify({ type: 'stickyNote', data: {} })); n.set('x', 1); n.set('y', 2); n.set('label', id); doc.getMap('nodes').set(id, n); }, origin); }
function awarenessPacket(entries) { const data = encoding.createEncoder(); encoding.writeVarUint(data, entries.length); for (const [id, clock, state] of entries) {
    encoding.writeVarUint(data, id);
    encoding.writeVarUint(data, clock);
    encoding.writeVarString(data, JSON.stringify(state));
} const message = encoding.createEncoder(); encoding.writeVarUint(message, 1); encoding.writeVarUint8Array(message, encoding.toUint8Array(data)); return encoding.toUint8Array(message); }

test('idle eviction waits for room work and a reconnect cancels the pending release', async () => {
  const state = empty();
  const rooms = new BoardCollaborationRooms({
    async loadCollaborationState() { return { ...state, board: {}, modules: [] }; },
    async persistCollaborativeUpdate() { assert.fail('Idle room must not write'); },
  }, { idleRoomMs: 20 });
  const socket = Object.assign(new EventEmitter(), {
    readyState: WebSocket.OPEN, bufferedAmount: 0, send() {}, close() {},
  });
  try {
    const room = await rooms.open(A, {});
    const pending = Promise.withResolvers();
    room.tail = pending.promise;
    await pause(50);
    assert.equal(room.invalid, false);
    rooms.attach(A, room, socket);
    pending.resolve();
    await pause(50);
    assert.equal(room.invalid, false);
    socket.emit('close');
    await pause(50);
    assert.equal(room.doc.isDestroyed, true);
  } finally { rooms.close(); }
});

test('a cold room restores its saved snapshot and replays only the later journal', async () => {
  const state = empty();
  const actor = { userId: 'owner' };
  const modules = () => ['canvas', 'workflow'].map(type => ({ type, revision: state.rev }));
  const service = {
    async loadCollaborationState() {
      return {
        board: { revision: state.rev }, graph: state.graph, modules: modules(), snapshot: state.snapshot,
        updates: state.updates.filter(row => row.updateSeq > state.snapshot.throughUpdateSeq),
      };
    },
    async persistCollaborativeUpdate(_id, update, envelopes) {
      const canvas = envelopes[0].data;
      state.graph = { nodes: canvas.objects, edges: canvas.connections, groups: canvas.groups };
      const updateSeq = ++state.rev;
      state.updates.push({ updateSeq, updateData: update });
      return { updateSeq, boardRevision: updateSeq, moduleRevisions: { canvas: updateSeq, workflow: updateSeq } };
    },
    async saveYjsSnapshot(_id, { expectedRevision, ...snapshot }) {
      assert.equal(expectedRevision, state.snapshot.revision);
      state.snapshot = { ...snapshot, revision: expectedRevision + 1 };
      return state.snapshot.revision;
    },
  };
  const rooms = new BoardCollaborationRooms(service, { snapshotInterval: 2 });
  const restarted = new BoardCollaborationRooms(service, { snapshotInterval: 2, idleRoomMs: 30 });
  const client = new Y.Doc();
  try {
    const room = await rooms.open(A, actor);
    Y.applyUpdate(client, Y.encodeStateAsUpdate(room.doc));
    for (const id of ['one', 'two', 'three']) {
      const vector = Y.encodeStateVector(client);
      note(client, id);
      await rooms.submitUpdate(A, room, Y.encodeStateAsUpdate(client, vector), actor);
    }
    assert.equal(state.snapshot.throughUpdateSeq, 2);
    assert.equal(state.updates.length, 3);
    rooms.close();
    const restored = await restarted.open(A, actor);
    assert.equal(restored.updateSeq, 3);
    assert.deepEqual([...restored.doc.getMap('nodes').keys()].sort(), ['one', 'three', 'two']);
    await pause(80);
    assert.equal(restored.invalid, true);
    assert.equal(restored.doc.isDestroyed, true);
    const reopened = await restarted.open(A, actor);
    assert.equal(reopened.updateCount, 1);
    const vector = Y.encodeStateVector(client);
    note(client, 'four');
    await restarted.submitUpdate(A, reopened, Y.encodeStateAsUpdate(client, vector), actor);
    assert.equal(state.snapshot.throughUpdateSeq, 4);
    assert.equal(state.updates.length, 4);
  } finally {
    rooms.close();
    restarted.close();
    client.destroy();
  }
});

async function harness() {
    const db = new Map([[A, empty()], [B, empty()]]);
    const revoked = new Set();
    const guests = new Set(['guest1', 'guest2']);
    const controls = { delay: null, readDelay: null, entered: 0, reads: 0 };
    const accounts = { owner: { id: 'owner', display_name: 'Owner', tokenHash: Buffer.from('owner-token') }, viewer: { id: 'viewer', display_name: 'Viewer', tokenHash: Buffer.from('viewer-token') }, other: { id: 'other', display_name: 'Other', tokenHash: Buffer.from('other-token') }, guest1: { id: null, anonymousSessionId: 'guest1', anonymousGuest: true, display_name: 'Guest One', color: '#12ab34' }, guest2: { id: null, anonymousSessionId: 'guest2', anonymousGuest: true, display_name: 'Guest Two', color: '#ab1234' } };
    const policy = (_c, { userId, anonymousSessionId, boardId, action }) => boardId === A ? (userId === 'owner' || (userId === 'viewer' && action === 'board:read') || (guests.has(anonymousSessionId) && ['board:read', 'board:edit'].includes(action))) : boardId === B && userId === 'other';
    const modules = id => { const d = db.get(id); const p = splitReactFlowBoardGraph(d.graph); return ['canvas', 'workflow'].map(type => ({ type, revision: d.rev, data: p[type] })); };
    const service = { repository: { transaction: work => work({}) }, async loadBoard(id, actor) { if (!await actor.authorizeBoard({}, id, 'board:read'))
            throw forbidden(); controls.reads++; if (controls.readDelay)
            await controls.readDelay; return { board: { id, revision: db.get(id).rev * 2 + 1 }, modules: modules(id) }; }, async loadCollaborationState(id, actor) { const loaded = await this.loadBoard(id, actor); const d = db.get(id); return { ...loaded, graph: structuredClone(d.graph), snapshot: d.snapshot, updates: d.updates.slice() }; }, async persistCollaborativeUpdate(id, update, envelopes, expected, actor, commentChange) { controls.inspectCommentChange?.(commentChange); controls.entered++; if (controls.delay)
            await controls.delay; if (!await actor.authorizeBoard({}, id, 'board:edit'))
            throw forbidden(); const d = db.get(id); assert.deepEqual(expected, { canvas: d.rev, workflow: d.rev }); const c = envelopes.find(e => e.type === 'canvas').data, w = envelopes.find(e => e.type === 'workflow').data; d.graph = { nodes: [...c.objects, ...w.nodes], edges: [...c.connections, ...w.edges], groups: c.groups }; d.rev++; d.updates.push({ updateSeq: d.rev, updateData: new Uint8Array(update) }); return { updateSeq: d.rev, boardRevision: d.rev * 2 + 1, moduleRevisions: { canvas: d.rev, workflow: d.rev } }; } };
    const server = http.createServer();
    const gateway = attachBoardCollaborationGateway(server, { pool: {}, service, aclAdapter: { mode: 'personal', revalidateReads: true, authorizeBoard: policy }, getSession: async (_c, req) => { const key = req.headers.cookie; return revoked.has(key) ? null : accounts[key] ?? null; }, allowedOrigins: [origin] });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    const clients = [];
    function client(name, id = A, initialize) { const doc = new Y.Doc(); initialize?.(doc); class Socket extends WebSocket {
        constructor(url, protocols) { super(url, protocols, { headers: { origin, cookie: name } }); }
    } const provider = new WebsocketProvider(`ws://127.0.0.1:${port}/collab`, `overdrive-${id}`, doc, { connect: false, disableBc: true, WebSocketPolyfill: Socket }); const receipts = [], closed = []; provider.messageHandlers[YJS_DURABILITY_MESSAGE] = (_, decoder) => receipts.push(JSON.parse(decoding.readVarString(decoder))); provider.on('connection-close', event => { if (event)
        closed.push(event.code); }); provider.awareness.setLocalStateField('user', { name: 'untrusted name', avatarUrl: 'private-value' }); const confirm = id => { const enc = encoding.createEncoder(); encoding.writeVarUint(enc, YJS_DURABILITY_MESSAGE); encoding.writeVarUint(enc, id); provider.ws.send(encoding.toUint8Array(enc)); }; const result = { doc, provider, receipts, closed, confirm }; clients.push(result); provider.connect(); return result; }
    async function denied(path, cookie, expected) { await new Promise((resolve, reject) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/collab/${path}`, { headers: { origin, cookie } }); ws.once('open', () => { ws.close(); reject(Error('unexpected open')); }); ws.once('error', error => { try {
        assert.match(error.message, new RegExp(`Unexpected server response: ${expected}`));
        resolve();
    }
    catch (e) {
        reject(e);
    } }); }); }
    return { db, controls, guests, revoked, gateway, client, denied, async close() { for (const c of clients) {
            c.provider.destroy();
            c.doc.destroy();
        } gateway.close(); await new Promise(r => server.close(r)); } };
}
test('S14 formal viewer receives updates, ignores local handshake data and cannot publish', async () => {
    const h = await harness();
    try {
        const owner = h.client('owner');
        const viewer = h.client('viewer', A, doc => note(doc, 'local-only'));
        await until(() => owner.provider.synced && viewer.provider.synced, 'viewer sync');
        assert.deepEqual(viewer.closed, []);
        assert.equal(h.db.get(A).graph.nodes.length, 0, 'viewer local draft must not reach MySQL');
        note(owner.doc, 'published');
        await until(() => viewer.doc.getMap('nodes').has('published'), 'viewer receives editor update');
        const revision = h.db.get(A).rev;
        note(viewer.doc, 'forbidden');
        await until(() => viewer.closed.includes(4403), 'viewer write rejected');
        assert.equal(h.db.get(A).rev, revision);
        assert.equal(owner.doc.getMap('nodes').has('forbidden'), false);
    } finally { await h.close(); }
});

test('formal presence publishes the authenticated account for avatar lookup', async () => {
 const h=await harness();
 try {
  const owner=h.client('owner'), viewer=h.client('viewer');
  viewer.provider.awareness.setLocalStateField('user', {accountId:'other', avatarUrl:'https://example.invalid/photo', avatarVersion:123});
  await until(()=>owner.provider.awareness.getStates().get(viewer.doc.clientID)?.user?.avatarVersion===123,'verified avatar presence');
  const user=owner.provider.awareness.getStates().get(viewer.doc.clientID).user;
  assert.equal(user.accountId,'viewer');
  assert.equal(user.avatarUrl,undefined);
  assert.equal(user.hasAvatar,true);
 } finally { await h.close(); }
});
test("real WebSocket forwards only verified new-message evidence to persistence", async () => {
    const h = await harness();
    try {
        const captured = [];
        h.controls.inspectCommentChange = change => {
            captured.push(change && { evidence: [...change.verifiedAuthors], ...change.project() });
        };
        const owner = h.client("owner");
        const guest = h.client("guest1");
        await until(() => owner.provider.synced && guest.provider.synced, "initial sync");
        note(owner.doc, "graph-only");
        await until(() => guest.doc.getMap("nodes").has("graph-only"), "graph-only broadcast");
        assert.equal(captured[0], null);

        owner.doc.getMap("commentThreads").set("Root", new Y.Map([
            ["point", { x: 0, y: 0 }], ["resolved", false], ["deletions", new Y.Map()],
            ["messages", new Y.Map([["Root", { id: "Root", author: { id: "account:owner", name: "Owner" }, createdAt: 1, body: "root" }]])],
        ]));
        await until(() => guest.doc.getMap("commentThreads").has("Root"), "owner root");
        assert.deepEqual(captured[1].evidence, [["Root", { kind: "member", userAccountId: "owner", authorId: "account:owner" }]]);
        assert.deepEqual(captured[1].before, []);
        assert.equal(captured[1].after[0].user_account_id, null);

        guest.doc.getMap("commentThreads").get("Root").get("messages").set("Guest", {
            id: "Guest", author: { id: "guest:guest1", name: "Guest One" }, createdAt: 2, body: "reply",
        });
        await until(() => owner.doc.getMap("commentThreads").get("Root").get("messages").has("Guest"), "guest reply");
        assert.deepEqual(captured[2].evidence, []);
        assert.equal(captured[2].after.length, 2);

        const messages = owner.doc.getMap("commentThreads").get("Root").get("messages");
        messages.set("Root", { ...messages.get("Root"), body: "edited", editedAt: 3 });
        await until(() => guest.doc.getMap("commentThreads").get("Root").get("messages").get("Root").body === "edited", "edit");
        assert.deepEqual(captured[3].evidence, []);

        guest.doc.getMap("commentThreads").get("Root").get("messages").set("Forgery", {
            id: "Forgery", author: { id: "account:owner", name: "Owner" }, createdAt: 4, body: "forged",
        });
        await until(() => guest.closed.includes(4403), "forgery rejection");
        assert.equal(captured.length, 4);
        assert.equal(guest.doc.getMap("commentThreads").get("Root").get("messages").has("Forgery"), true);
        assert.equal(messages.has("Forgery"), false);
    } finally { await h.close(); }
});
test('S12: owner + two anonymous guests share one durable room; independent owner and board remain isolated', async () => { const h = await harness(); try {
    const a = h.client('owner'), g = h.client('guest1'), g2 = h.client('guest2'), other = h.client('other', B);
    await until(() => [a, g, g2, other].every(c => c.provider.synced), 'sync');
    await until(() => a.provider.awareness.getStates().size === 3 && g.provider.awareness.getStates().size === 3 && g2.provider.awareness.getStates().size === 3, 'three participants');
    assert.equal(other.provider.awareness.getStates().size, 1);
    assert.equal(a.provider.awareness.getStates().get(g.doc.clientID).user.name, 'Guest One');
    assert.equal(a.provider.awareness.getStates().get(g.doc.clientID).user.avatarUrl, undefined);
    g.provider.awareness.setLocalStateField('cursor', { x: 23, y: 45 });
    await until(() => a.provider.awareness.getStates().get(g.doc.clientID)?.cursor?.x === 23, 'cursor');
    note(a.doc, 'owner-note');
    note(g.doc, 'guest-note');
    note(g2.doc, 'guest2-note');
    a.confirm(11);
    g.confirm(12);
    g2.confirm(13);
    await until(() => [a, g, g2].every(c => c.doc.getMap('nodes').size === 3) && [a, g, g2].every(c => c.receipts.length === 1), 'three writes and ACKs');
    assert.equal(h.db.get(A).rev, 3);
    assert.equal(other.doc.getMap('nodes').size, 0);
    assert.equal(h.db.get(B).rev, 0);
    assert.deepEqual(h.db.get(A).graph.nodes.map(n => n.id).sort(), ['guest-note', 'guest2-note', 'owner-note']);
    await h.denied(`overdrive-${B}`, 'guest1', 403);
    await h.denied(`overdrive-${A}`, 'other', 403);
    await h.denied('%E0%A4%A', 'owner', 400);
}
finally {
    await h.close();
} });
test('S12: normal awareness relays do not disconnect peers; foreign IDs and extra state cannot impersonate or remove a participant', async () => { const h = await harness(); try {
    const a = h.client('owner'), g = h.client('guest1');
    await until(() => a.provider.synced && g.provider.synced && a.provider.awareness.getStates().size === 2, 'presence');
    g.provider.ws.send(awarenessPacket([[a.doc.clientID, 9999, null], [g.doc.clientID, 9999, { user: { name: 'Fake owner' }, cursor: { x: 2, y: 3 }, secret: 'private' }], [123456, 9999, { user: { name: 'extra' } }]]));
    await until(() => a.provider.awareness.getStates().get(g.doc.clientID)?.cursor?.x === 2, 'sanitized awareness');
    assert.equal(a.provider.awareness.getStates().get(g.doc.clientID).user.name, 'Guest One');
    assert.equal(a.provider.awareness.getStates().get(g.doc.clientID).secret, undefined);
    assert.equal(a.provider.awareness.getStates().has(123456), false);
    assert.equal(g.provider.awareness.getStates().has(a.doc.clientID), true);
    assert.equal(a.provider.wsconnected, true);
    assert.equal(g.provider.wsconnected, true);
    g.provider.disconnect();
    await until(() => a.provider.awareness.getStates().size === 1, 'disconnect cleanup');
}
finally {
    await h.close();
} });
test('S12: guest revocation removes presence and rejects queued edit/ACK while owner continues', async () => { const h = await harness(); let release; try {
    const a = h.client('owner'), g = h.client('guest1');
    await until(() => a.provider.synced && g.provider.synced && a.provider.awareness.getStates().size === 2, 'sync');
    h.controls.delay = new Promise(r => { release = r; });
    note(a.doc, 'owner-first');
    await until(() => h.controls.entered === 1, 'owner in persistence');
    note(g.doc, 'revoked-edit');
    g.confirm(99);
    await pause(50);
    h.guests.delete('guest1');
    h.gateway.rooms.closeGuests(A);
    await until(() => g.closed.includes(4403) && a.provider.awareness.getStates().size === 1, 'revoked');
    release();
    h.controls.delay = null;
    await until(() => h.db.get(A).rev === 1 && a.doc.getMap('nodes').has('owner-first'), 'owner saved');
    await pause(100);
    assert.equal(h.controls.entered, 1);
    assert.equal(h.db.get(A).graph.nodes.some(n => n.id === 'revoked-edit'), false);
    assert.equal(g.receipts.length, 0);
    assert.equal(g.provider.shouldConnect, false);
    note(a.doc, 'owner-after');
    a.confirm(100);
    await until(() => a.receipts.some(r => r.id === 100), 'owner ACK');
    assert.equal(h.db.get(A).rev, 2);
}
finally {
    release?.();
    await h.close();
} });
test('S12: two tabs of same member have independent Undo histories; simultaneous edges and group edits converge', async () => { const h = await harness(); try {
    const a = h.client('owner'), b = h.client('owner');
    await until(() => a.provider.synced && b.provider.synced, 'sync');
    const localA = {}, localB = {};
    const ua = new Y.UndoManager([a.doc.getMap('nodes'), a.doc.getMap('edges'), a.doc.getMap('templateGroups')], { trackedOrigins: new Set([localA]), captureTimeout: 0 });
    const ub = new Y.UndoManager(b.doc.getMap('nodes'), { trackedOrigins: new Set([localB]), captureTimeout: 0 });
    try {
        note(a.doc, 'a', localA);
        note(b.doc, 'b', localB);
        await until(() => h.db.get(A).rev === 2 && a.doc.getMap('nodes').size === 2 && b.doc.getMap('nodes').size === 2, 'nodes');
        a.doc.transact(() => a.doc.getMap('edges').set('e', JSON.stringify({ id: 'e', source: 'a', target: 'b' })), localA);
        b.doc.transact(() => b.doc.getMap('templateGroups').set('g', JSON.stringify({ id: 'g', name: 'Group', nodeIds: ['a', 'b'], edgeIds: [] })), localB);
        await until(() => h.db.get(A).rev === 4 && a.doc.getMap('templateGroups').has('g') && b.doc.getMap('edges').has('e'), 'edges/groups');
        ua.undo();
        await until(() => h.db.get(A).rev === 5 && !b.doc.getMap('edges').has('e'), 'undo A');
        assert.equal(b.doc.getMap('templateGroups').has('g'), true);
        ua.redo();
        await until(() => h.db.get(A).rev === 6 && b.doc.getMap('edges').has('e'), 'redo A');
        b.doc.transact(() => b.doc.getMap('nodes').delete('b'), localB);
        await until(() => h.db.get(A).rev === 7 && !a.doc.getMap('nodes').has('b'), 'delete B');
        assert.deepEqual(projectYjsGraph(a.doc).edges, []);
        assert.deepEqual(projectYjsGraph(a.doc).groups[0].nodeIds, ['a']);
        assert.deepEqual(h.db.get(A).graph.edges, []);
    }
    finally {
        ua.destroy();
        ub.destroy();
    }
}
finally {
    await h.close();
} });
test('S12: account logout closes only that session and preserves independent room', async () => { const h = await harness(); try {
    const a = h.client('owner'), b = h.client('other', B), g = h.client('guest1');
    await until(() => [a, b, g].every(c => c.provider.synced), 'sync');
    h.revoked.add('owner');
    h.gateway.rooms.closeAccountSession(Buffer.from('owner-token'));
    await until(() => a.closed.includes(4401), 'logout');
    assert.equal(a.provider.shouldConnect, false);
    assert.equal(g.provider.wsconnected, true);
    assert.equal(b.provider.wsconnected, true);
    note(g.doc, 'remaining-guest');
    note(b.doc, 'other-note');
    await until(() => h.db.get(A).rev === 1 && h.db.get(B).rev === 1, 'remaining writes');
}
finally {
    await h.close();
} });
test('S12: loading room cannot survive gateway shutdown or be returned after deletion', async () => { let release; const pending = new Promise(r => { release = r; }); const service = { async loadReactFlowBoardGraph() { await pending; return { board: { revision: 1 }, graph: { nodes: [], edges: [], groups: [] }, modules: [] }; }, async loadYjsRecovery() { return { snapshot: null, updates: [] }; }, async persistCollaborativeUpdate() { throw Error('unexpected write'); } }; const rooms = new BoardCollaborationRooms(service); const result = rooms.open(A, {}); rooms.close(); release(); await assert.rejects(result, e => e.status === 503); await assert.rejects(rooms.open(A, {}), e => e.status === 503); const deleted = new BoardCollaborationRooms(service); try {
    const opening = deleted.open(B, {});
    deleted.closeBoard(B);
    await assert.rejects(opening, e => e.status === 404);
    await assert.rejects(deleted.open(B, {}), e => e.status === 404);
}
finally {
    deleted.close();
} });
test('S12: guest authorization is rechecked after an asynchronous room load, before exposing the room', async () => { const h = await harness(); let release; try {
    h.controls.readDelay = new Promise(r => { release = r; });
    const pending = h.denied(`overdrive-${A}`, 'guest1', 403);
    await until(() => h.controls.reads === 1, 'authorized initial read');
    h.guests.delete('guest1');
    h.gateway.rooms.closeGuests(A);
    release();
    h.controls.readDelay = null;
    await pending;
    const owner = h.client('owner');
    await until(() => owner.provider.synced, 'owner can still connect');
    assert.equal(owner.provider.awareness.getStates().size, 1);
    assert.equal(h.db.get(A).rev, 0);
}
finally {
    release?.();
    await h.close();
} });

// S14 integrates the main branch's comment CRDT with S12's durable room.
function thread(doc, id, author, body = '留言 🚀') {
  const message = { id, author, body, createdAt: Date.now() };
  doc.getMap('commentThreads').set(id, new Y.Map([
    ['point', {x: 5, y: 9}], ['messages', new Y.Map([[id,message]])],
    ['deletions', new Y.Map()], ['resolved', false],
  ]));
}
test('S14: authenticated comments are journaled, acknowledged, isolated and recovered; graph is unchanged', async () => {
  const h = await harness();
  try {
    const a=h.client('owner'), g=h.client('guest1'), other=h.client('other',B);
    await until(()=>[a,g,other].every(c=>c.provider.synced),'sync');
    thread(a.doc,'thread-one',{id:'account:owner',name:'Owner'}); a.confirm(71);
    await until(()=>g.doc.getMap('commentThreads').has('thread-one') && a.receipts.some(r=>r.id===71),'comment ACK');
    const messages=g.doc.getMap('commentThreads').get('thread-one').get('messages');
    messages.set('reply-one',{id:'reply-one',author:{id:'guest:guest1',name:'Guest One'},body:'收到',createdAt:Date.now()}); g.confirm(72);
    await until(()=>a.doc.getMap('commentThreads').get('thread-one').get('messages').has('reply-one') && g.receipts.some(r=>r.id===72),'reply ACK');
    assert.deepEqual(h.db.get(A).graph,{nodes:[],edges:[],groups:[]});
    assert.equal(other.doc.getMap('commentThreads').size,0);
    const restored=new Y.Doc();
    Y.applyUpdate(restored,h.db.get(A).snapshot.stateUpdate);
    for (const update of h.db.get(A).updates) Y.applyUpdate(restored,update.updateData);
    assert.deepEqual(restored.getMap('commentThreads').toJSON(),a.doc.getMap('commentThreads').toJSON()); restored.destroy();
    a.doc.getMap('commentThreads').get('thread-one').set('resolved',true); a.confirm(73);
    await until(()=>g.doc.getMap('commentThreads').get('thread-one').get('resolved')===true && a.receipts.some(r=>r.id===73),'resolve ACK');
  } finally {await h.close();}
});
test('S14: forged comment author and edits to another author are rejected before journal/ACK', async () => {
  const h=await harness();
  try {
    const a=h.client('owner'), g=h.client('guest1'), g2=h.client('guest2');
    await until(()=>[a,g,g2].every(c=>c.provider.synced),'sync');
    thread(a.doc,'owner-thread',{id:'account:owner',name:'Owner'});a.confirm(81);
    await until(()=>g.doc.getMap('commentThreads').has('owner-thread') && g2.doc.getMap('commentThreads').has('owner-thread') && a.receipts.some(r=>r.id===81),'root');
    const rev=h.db.get(A).rev;
    thread(g.doc,'fake-thread',{id:'account:owner',name:'Owner'}); g.confirm(82);
    const messages=g2.doc.getMap('commentThreads').get('owner-thread').get('messages');
    messages.set('owner-thread',{...messages.get('owner-thread'),body:'forged'});g2.confirm(83);
    await until(()=>g.closed.includes(4403) && g2.closed.includes(4403),'rejected');
    assert.equal(h.db.get(A).rev,rev);assert.equal(a.doc.getMap('commentThreads').has('fake-thread'),false);
    assert.equal(a.doc.getMap('commentThreads').get('owner-thread').get('messages').get('owner-thread').body,'留言 🚀');
    assert.equal(g.receipts.some(r=>r.id===82)||g2.receipts.some(r=>r.id===83),false);
  } finally {await h.close();}
});
test('1, 3, 5 and 10 collaboration connections synchronize 100, 500 and 1000 objects', async () => {
  const h = await harness();
  try {
    const owner = h.client('owner');
    const peers = [owner];
    let previousSize = 0;
    for (const [connectionCount, objectCount] of [[1,100],[3,500],[5,1000],[10,1000]]) {
      const started = performance.now();
      while (peers.length < connectionCount) peers.push(h.client(peers.length % 2 ? 'viewer' : 'owner'));
      await until(() => peers.every(peer => peer.provider.synced), 'matrix clients connected');
      owner.doc.transact(() => {
        for (let i=previousSize; i<objectCount; i++) note(owner.doc, `matrix-${i}`);
        owner.doc.getMap('nodes').get('matrix-0').set('x', connectionCount * 10);
      });
      await until(() => h.db.get(A).graph.nodes.length === objectCount && peers.every(peer =>
        peer.doc.getMap('nodes').size === objectCount && peer.doc.getMap('nodes').get('matrix-0').get('x') === connectionCount * 10), 'matrix durable graph and peer sync');
      assert(peers.every(peer => peer.closed.length === 0));
      console.log(`S18 matrix ${connectionCount} sockets / ${objectCount} objects: ${Math.round(performance.now()-started)} ms`);
      previousSize = objectCount;
    }
  } finally { await h.close(); }
});

test('viewer sync uses graph-only state and drops only the viewer with a full send queue', async () => {
  const h = await harness();
  try {
    const owner = h.client('owner');
    await until(() => owner.provider.synced, 'owner sync');
    note(owner.doc, 'visible-before-join');
    thread(owner.doc, 'editor-only', {id:'account:owner', name:'Owner'});
    await until(() => h.db.get(A).rev >= 2, 'durable graph and comment');

    const slowViewer = h.client('viewer');
    const healthyViewer = h.client('viewer');
    await until(() => [slowViewer, healthyViewer].every(client => client.provider.synced &&
      client.doc.getMap('nodes').has('visible-before-join')), 'viewer graph-only Step 2');
    assert.equal(slowViewer.doc.getMap('commentThreads').size, 0);
    assert.equal(healthyViewer.doc.getMap('commentThreads').size, 0);

    const room = await h.gateway.rooms.open(A, { authorizeBoard: async () => true });
    assert(room.doc.getMap('commentThreads').has('editor-only'));
    const slowPeer = [...room.connections].find(socket => socket.viewerDoc &&
      socket._socket.remotePort === slowViewer.provider.ws._socket.localPort);
    assert(slowPeer);
    Object.defineProperty(slowPeer, 'bufferedAmount', { value: 17 * 1024 * 1024 });
    const step1 = encoding.createEncoder();
    encoding.writeVarUint(step1, 0);
    syncProtocol.writeSyncStep1(step1, slowViewer.doc);
    slowViewer.provider.ws.send(encoding.toUint8Array(step1));
    await until(() => slowViewer.closed.includes(1006), 'slow viewer terminated during Step 2');
    note(owner.doc, 'after-backpressure');
    await until(() => healthyViewer.doc.getMap('nodes').has('after-backpressure'), 'healthy viewer still receives updates');
    assert.deepEqual(healthyViewer.closed, []);
    assert.equal(healthyViewer.doc.getMap('commentThreads').size, 0);
  } finally { await h.close(); }
});

test('S17 independent execution stream during actual Worker run and durable Yjs updates', async () => {
  const h = await harness();
  const server = http.createServer(), store = new RunStore();
  const runEvents = attachRunEventsGateway(server,{boardStore:store,localStore:new RunStore(),
    allowedOrigins:new Set([origin]),authorize:async()=>({id:'viewer'}),localAllowed:()=>false,batchMs:10});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const ws=new WebSocket(`ws://127.0.0.1:${server.address().port}/api/boards/${A}/run-events`,{headers:{origin}});
  const events=[];ws.on('message',m=>events.push(JSON.parse(m).type));ws.on('open',()=>ws.send(JSON.stringify({type:'subscribe'})));
  let finishFetch;
  const fetchGate = new Promise(resolve => { finishFetch = resolve; });
  try {
    const owner=h.client('owner'), editor=h.client('guest1'), viewer=h.client('viewer');
    await until(()=>[owner,editor,viewer].every(c=>c.provider.synced)&&events.includes('run.ready'));
    note(owner.doc,'owner-drag');
    note(editor.doc,'editor-drag');
    await until(()=>[owner,editor,viewer].every(c=>c.doc.getMap('nodes').size===2));
    let fetchStarted = false;
    const id=randomUUID(),controller=new AbortController();
    assert(store.begin({id,owner:{kind:'account',id:'owner',boardId:A},workflowId:A,controller}));
    const n=(id,type,config={})=>({id,type,data:{config}});
    const execution=runWorkflow({id:A,nodes:[n('t','manualTrigger'),n('h','httpRequest',{url:'https://httpbin.org/data'}),n('o','output')],
      edges:[{id:'e1',source:'t',target:'h',sourceHandle:'main'},{id:'e2',source:'h',target:'o',sourceHandle:'main'}]},
      {runId:id,triggerId:'t',signal:controller.signal,fetchImpl:async()=>{fetchStarted=true;await fetchGate;return new Response(JSON.stringify({value:'x'.repeat(1000000)}),{headers:{'content-type':'application/json'}});},
      onEvent:run=>store.update(id,run)}).finally(()=>store.finish(id));
    await until(()=>fetchStarted&&events.includes('run.invalidate'));
    owner.doc.getMap('nodes').get('owner-drag').set('x', 80);
    editor.doc.getMap('nodes').get('editor-drag').set('y', 90);
    await until(()=>[owner,editor,viewer].every(({doc})=>{
      const nodes=doc.getMap('nodes');
      return nodes.get('owner-drag').get('x')===80&&nodes.get('editor-drag').get('y')===90;
    }));
    ws.terminate(); // execution-only transport failure must not reset collaboration
    note(owner.doc,'after-run-stream-disconnect');
    await until(()=>viewer.doc.getMap('nodes').has('after-run-stream-disconnect'));
    finishFetch();
    await execution;
    const result=store.getBoardRun(id,A,{kind:'account',id:'viewer',boardId:A}); assert.equal(result.status,'success',JSON.stringify(result).slice(0,1500));
    for (const client of [owner,editor,viewer]) assert.deepEqual(client.closed,[]);
    const positions = new Map(h.db.get(A).graph.nodes.map(node=>[node.id,node.position]));
    assert.equal(positions.size,3);
    assert.equal(positions.get('owner-drag').x,80);
    assert.equal(positions.get('editor-drag').y,90);
  } finally {finishFetch();ws.terminate();runEvents.close();await new Promise(r=>server.close(r));await h.close();}
});

}
