import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { WebsocketProvider } from 'y-websocket';
import { BoardCollaborationRooms, attachBoardCollaborationGateway } from '../src/boardModules/boardCollaboration.js';
import { BoardPersistenceService, boardModuleRegistry, splitReactFlowBoardGraph } from '../src/boardModules/index.js';
import { YJS_DURABILITY_MESSAGE, projectYjsGraph } from '../../../packages/shared/src/yjsDurability.js';
import { WebSocketQuotas } from '../src/webSocketQuotas.js';

const boardId = 'board-00000000-4100-4000-8000-000000000001';
const actor = { userId: 'test-user', authorizeBoard: async () => true };
const note = (id, label = id) => ({ id, type: 'stickyNote', position: { x: 1, y: 2 }, data: { label } });
function putNote(doc, id, label = id) {
  doc.transact(() => {
    const n = new Y.Map(); n.set('base', JSON.stringify({ type: 'stickyNote', data: {} })); n.set('label', label); n.set('x', 1); n.set('y', 2); doc.getMap('nodes').set(id, n);
  });
}
function initialState() {
  const doc = new Y.Doc(); doc.getMap('workflowMetadata').set('initialized', true);
  const snapshot = { stateUpdate: Y.encodeStateAsUpdate(doc), stateVector: Y.encodeStateVector(doc), revision: 1, throughUpdateSeq: 0 }; doc.destroy(); return snapshot;
}
function fakeStorage() {
  const db = { graph: { nodes: [], edges: [], groups: [] }, snapshot: initialState(), updates: [], revision: 1, rev: 0, fail: false, delay: null, commitCount: 0 };
  const modules = () => {
    const parts = splitReactFlowBoardGraph(db.graph);
    return ['canvas', 'workflow'].map(type => ({ type, revision: db.rev, data: parts[type] }));
  };
  const service = {
    async loadBoard() { return { board: { id: boardId, revision: db.revision }, modules: modules() }; },
    async loadCollaborationState() { return { ...await this.loadBoard(), graph: structuredClone(db.graph), snapshot: db.snapshot, updates: db.updates.slice() }; },
    async persistCollaborativeUpdate(_id, update, envelopes, expected) {
      if (db.delay) await db.delay;
      if (db.fail) throw new Error('simulated database outage');
      if (expected.canvas !== db.rev || expected.workflow !== db.rev) throw Object.assign(new Error('stale revision'), { status: 409, code: 'REVISION_CONFLICT' });
      const c = envelopes.find(e => e.type === 'canvas').data; const w = envelopes.find(e => e.type === 'workflow').data;
      db.graph = { nodes: [...c.objects, ...w.nodes], edges: [...c.connections, ...w.edges], groups: c.groups };
      db.updates.push({ updateSeq: db.updates.length + 1, updateData: new Uint8Array(update) }); db.rev++; db.revision += 2; db.commitCount++;
      return { updateSeq: db.updates.length, boardRevision: db.revision, moduleRevisions: { canvas: db.rev, workflow: db.rev } };
    },
  };
  return { db, service };
}
async function until(predicate, timeout = 4000) {
  const end = Date.now() + timeout;
  while (!predicate()) { if (Date.now() > end) throw Error('condition timeout'); await new Promise(r => setTimeout(r, 10)); }
}
function providerClient(port, account = 'test-user') {
  const doc = new Y.Doc();
  class ClientSocket extends WebSocket { constructor(url, protocols) { super(url, protocols, { headers: { origin: 'http://localhost:5173', cookie: account } }); } }
  const provider = new WebsocketProvider(`ws://127.0.0.1:${port}/collab`, `overdrive-${boardId}`, doc, { connect: false, disableBc: true, WebSocketPolyfill: ClientSocket });
  const receipts = [];
  provider.messageHandlers[YJS_DURABILITY_MESSAGE] = (_, decoder) => receipts.push(JSON.parse(decoding.readVarString(decoder)));
  const confirm = id => { const enc = encoding.createEncoder(); encoding.writeVarUint(enc, YJS_DURABILITY_MESSAGE); encoding.writeVarUint(enc, id); provider.ws.send(encoding.toUint8Array(enc)); };
  provider.connect(); return { doc, provider, receipts, confirm, destroy() { provider.destroy(); doc.destroy(); } };
}

test('HTTP graph work reserves bytes before room loading and quota rejection does not persist', async () => {
  const { db, service } = fakeStorage(), quotas = new WebSocketQuotas({ accountBytes: 32 });
  let loads = 0;
  service.loadCollaborationState = async () => { loads++; throw new Error('must not load'); };
  const rooms = new BoardCollaborationRooms(service, { quotas });
  try {
    await assert.rejects(rooms.saveGraph(boardId, { nodes: [], edges: [], groups: [] }, {}, actor), error => error.code === 'WS_QUOTA_EXCEEDED');
    assert.equal(loads, 0); assert.equal(db.commitCount, 0); assert.equal(quotas.snapshot().jobs, 0);
  } finally { rooms.close(); }
});

test('formal board rejects a ninth account connection before upgrade and keeps another account connected', async () => {
  const { service } = fakeStorage(), quotas = new WebSocketQuotas(), server = http.createServer();
  const gateway = attachBoardCollaborationGateway(server, {
    service, pool: {}, quotas, aclAdapter: { authorizeBoard: async () => true },
    getSession: async (_, request) => ({ id: request.headers.cookie }), allowedOrigins: ['http://localhost:5173'],
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const clients = [];
  function open(account) {
    const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/collab/overdrive-${boardId}`, { headers: { origin: 'http://localhost:5173', cookie: account } });
    const state = { ws, opened: false, status: null }; clients.push(state);
    ws.on('open', () => { state.opened = true; }); ws.on('error', () => {});
    ws.on('unexpected-response', (_, response) => { state.status = response.statusCode; response.resume(); ws.terminate(); });
    return state;
  }
  try {
    const readers = Array.from({ length: 8 }, () => open('a'));
    await until(() => readers.every(client => client.opened));
    const denied = open('a'), other = open('b');
    await until(() => denied.status && other.opened);
    assert.equal(denied.status, 429); assert.equal(quotas.snapshot().connections, 9);
    readers[0].ws.terminate(); await until(() => quotas.snapshot().connections === 8);
    const replacement = open('a'); await until(() => replacement.opened);
    assert.equal(other.ws.readyState, WebSocket.OPEN);
  } finally { clients.forEach(client => client.ws.terminate()); gateway.close(); await new Promise(resolve => server.close(resolve)); }
  assert.equal(quotas.snapshot().connections, 0);
});

test('quota overflow bounds a slow database queue, isolates the sender, and reconnect recovers unconfirmed edits', { timeout: 10_000 }, async () => {
  const { db, service } = fakeStorage();
  const quotas = new WebSocketQuotas({ socketJobs: 2 });
  const server = http.createServer();
  const gateway = attachBoardCollaborationGateway(server, {
    service, pool: {}, quotas, aclAdapter: { authorizeBoard: async () => true },
    getSession: async (_, request) => ({ id: request.headers.cookie, display_name: 'test' }), allowedOrigins: ['http://localhost:5173'],
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const a = providerClient(server.address().port, 'a'), b = providerClient(server.address().port, 'b');
  const closed = [];
  a.provider.on('connection-close', event => { if (event) { closed.push(event.code); a.provider.shouldConnect = false; } });
  let release;
  try {
    await until(() => a.provider.synced && b.provider.synced && quotas.snapshot().jobs === 0);
    db.delay = new Promise(resolve => { release = resolve; });
    putNote(a.doc, 'accepted');
    await until(() => quotas.snapshot().jobs === 1);
    putNote(a.doc, 'queued'); putNote(a.doc, 'rejected');
    for (let i = 0; i < 5000; i++) a.provider.ws.send(new Uint8Array([127]));
    a.confirm(71);
    await until(() => closed.includes(1013));
    assert(quotas.snapshot().jobs <= 2); assert(quotas.snapshot().bytes <= quotas.limits.socketBytes);
    assert.equal(a.receipts.some(receipt => receipt.id === 71), false);
    assert(b.provider.wsconnected, 'another account remains connected');
    putNote(b.doc, 'healthy'); b.confirm(72);
    release(); db.delay = null;
    await until(() => b.receipts.some(receipt => receipt.id === 72) && quotas.snapshot().jobs === 0);
    assert(db.graph.nodes.some(node => node.id === 'accepted'), 'an in-flight commit can finish');
    assert.equal(db.graph.nodes.some(node => node.id === 'rejected'), false);
    assert.equal(db.graph.nodes.some(node => node.id === 'queued'), false, 'unstarted work from the disconnected sender is skipped');
    a.provider.connect();
    await until(() => a.provider.synced && db.graph.nodes.length === 4 && quotas.snapshot().jobs === 0);
    a.confirm(73); await until(() => a.receipts.some(receipt => receipt.id === 73));
    const sorted = graph => ({ ...graph, nodes: graph.nodes.slice().sort((a, b) => a.id.localeCompare(b.id)) });
    assert.deepEqual(sorted(projectYjsGraph(a.doc)), sorted(projectYjsGraph(b.doc)));
    assert.deepEqual(sorted(projectYjsGraph(a.doc)), sorted(db.graph));
  } finally {
    release?.(); db.delay = null; a.destroy(); b.destroy(); gateway.close();
    await new Promise(resolve => server.close(resolve));
  }
  assert.deepEqual(quotas.snapshot(), { connections: 0, pending: 0, jobs: 0, bytes: 0 });
});

test('room scheduling rotates accounts while preserving each account update order', async () => {
  const { db, service } = fakeStorage(), order = [];
  const persist = service.persistCollaborativeUpdate.bind(service);
  service.persistCollaborativeUpdate = async (...args) => { order.push(args[4].userId); return persist(...args); };
  const quotas = new WebSocketQuotas(), rooms = new BoardCollaborationRooms(service, { quotas });
  const a = { ...actor, userId: 'a' }, b = { ...actor, userId: 'b' };
  const docs = [new Y.Doc(), new Y.Doc()]; let release;
  try {
    const room = await rooms.open(boardId, a);
    db.delay = new Promise(resolve => { release = resolve; });
    const submit = (doc, id, author) => { putNote(doc, id); return rooms.submitUpdate(boardId, room, Y.encodeStateAsUpdate(doc), author); };
    const jobs = [submit(docs[0], 'a1', a), submit(docs[0], 'a2', a), submit(docs[0], 'a3', a), submit(docs[1], 'b1', b), submit(docs[1], 'b2', b)];
    assert.equal(quotas.snapshot().jobs, 5);
    release(); db.delay = null; await Promise.all(jobs);
    assert.deepEqual(order, ['a', 'b', 'a', 'b', 'a']);
    assert.equal(db.graph.nodes.length, 5); assert.equal(quotas.snapshot().jobs, 0);
  } finally { release?.(); docs.forEach(doc => doc.destroy()); rooms.close(); }
});

test('S4: actual y-websocket clients wait for durable ACK; reconnect resends pending edits and does not duplicate a commit', async () => {
  const { db, service } = fakeStorage();
  const server = http.createServer();
  const gateway = attachBoardCollaborationGateway(server, { service, pool: {}, aclAdapter: { authorizeBoard: async () => true }, getSession: async () => ({ id: 'test-user', display_name: 'test' }), allowedOrigins: ['http://localhost:5173'] });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const a = providerClient(server.address().port), b = providerClient(server.address().port);
  try {
    await until(() => a.provider.synced && b.provider.synced);
    a.confirm(1); await until(() => a.receipts.some(r => r.id === 1));
    assert.equal(db.commitCount, 0, 'empty handshake must not bump revision');
    let release; db.delay = new Promise(r => { release = r; });
    putNote(a.doc, 'a'); a.confirm(2);
    await new Promise(r => setTimeout(r, 60));
    assert.equal(a.receipts.some(r => r.id === 2), false); assert.equal(b.doc.getMap('nodes').has('a'), false);
    release(); db.delay = null;
    await until(() => a.receipts.some(r => r.id === 2) && b.doc.getMap('nodes').has('a'));
    assert.equal(a.receipts.find(r => r.id === 2).moduleRevisions.workflow, 1);
    assert.equal(db.commitCount, 1);
    // Separate clients submit simultaneous edits; both survive.
    putNote(a.doc, 'a2'); putNote(b.doc, 'b'); a.confirm(3); b.confirm(1);
    await until(() => a.receipts.some(r => r.id === 3) && b.receipts.some(r => r.id === 1) && db.graph.nodes.length === 3);
    assert.deepEqual(db.graph.nodes.map(n => n.id).sort(), ['a', 'a2', 'b']);
    // Fail after a local edit; the old socket cannot receive a success ACK.
    db.fail = true; putNote(a.doc, 'offline'); a.confirm(4);
    await until(() => !a.provider.wsconnected);
    assert.equal(a.receipts.some(r => r.id === 4), false); assert.equal(db.graph.nodes.some(n => n.id === 'offline'), false);
    db.fail = false;
    await until(() => a.provider.synced && b.provider.synced && db.graph.nodes.some(n => n.id === 'offline'), 8000);
    a.confirm(5); await until(() => a.receipts.some(r => r.id === 5));
    const committed = db.commitCount;
    a.provider.disconnect(); a.provider.connect(); await until(() => a.provider.synced);
    a.confirm(6); await until(() => a.receipts.some(r => r.id === 6));
    assert.equal(db.commitCount, committed, 'reconnect alone does not create another revision');
    assert.equal(a.doc.getMap('nodes').has('offline'), true);
  } finally { db.fail = false; a.destroy(); b.destroy(); gateway.close(); await new Promise(r => server.close(r)); }
});

test('S4: stale REST Graph is rejected, current room is reloaded on a storage revision conflict', async () => {
  const { db, service } = fakeStorage(); const rooms = new BoardCollaborationRooms(service);
  try {
    const room = await rooms.open(boardId, actor);
    const doc = new Y.Doc(); Y.applyUpdate(doc, Y.encodeStateAsUpdate(room.doc)); putNote(doc, 'one');
    await rooms.submitUpdate(boardId, room, Y.encodeStateAsUpdate(doc, Y.encodeStateVector(room.doc)), actor);
    await assert.rejects(rooms.saveGraph(boardId, { nodes: [note('old')], edges: [], groups: [] }, { canvas: 0, workflow: 0 }, actor), e => e.status === 409);
    assert.equal(db.graph.nodes[0].id, 'one');
    // A revision advance without a graph change must invalidate a stale room.
    db.rev++; db.revision += 2;
    await assert.rejects(rooms.confirmDurability(boardId, room, actor, 1), e => e.code === 'REVISION_CONFLICT');
    const recovered = await rooms.open(boardId, actor);
    assert.notEqual(recovered, room); assert.equal(recovered.revisions.workflow, db.rev); assert.equal(recovered.updateSeq, 1);
    doc.destroy();
  } finally { rooms.close(); }
});

test('S4: atomic recovery loads all journal pages and seeds a legacy snapshot once', async () => {
  let snapshot = null, seedWrites = 0, transactions = 0, inTransaction = false, rows = [];
  const repository = { async transaction(work) { transactions++; inTransaction = true; try { return await work({}); } finally { inTransaction = false; } },
    async lockBoard() { assert.equal(inTransaction, true); return { id: boardId, revision: 1 }; }, async listModules() { return []; } };
  const yjsRepository = { async loadSnapshot() { return snapshot; }, async saveSnapshot(_, value) { assert.equal(inTransaction, true); seedWrites++; snapshot = { ...value, revision: 1 }; return 1; },
    async listUpdatesAfter(_, __, cursor, limit) { assert.equal(inTransaction, true); return rows.filter(row => row.updateSeq > cursor).slice(0, limit); } };
  const service = new BoardPersistenceService({ repository, registry: boardModuleRegistry, yjsRepository });
  const first = await service.loadCollaborationState(boardId, actor, { pageSize: 2 });
  assert.equal(seedWrites, 1); assert.equal(first.snapshot.revision, 1);
  rows = Array.from({ length: 1003 }, (_, i) => ({ updateSeq: i + 1, updateData: new Uint8Array([0, 0]) }));
  const next = await service.loadCollaborationState(boardId, actor, { pageSize: 1000 });
  assert.equal(next.updates.length, 1003); assert.equal(next.updates.at(-1).updateSeq, 1003); assert.equal(seedWrites, 1); assert.equal(transactions, 2);
  assert.deepEqual(next.snapshot.stateUpdate, first.snapshot.stateUpdate);
  await assert.rejects(service.loadCollaborationState(boardId, { userId: 'denied', authorizeBoard: async () => false }), e => e.status === 403);
});

test('S4: recovery refuses projection/history mismatch without overwriting stored graph', async () => {
  const { db, service } = fakeStorage(); db.graph.nodes.push(note('SQL-only'));
  const rooms = new BoardCollaborationRooms(service);
  try { await assert.rejects(rooms.open(boardId, actor), e => e.code === 'YJS_RECOVERY_CONFLICT'); assert.equal(db.graph.nodes[0].id, 'SQL-only'); assert.equal(db.commitCount, 0); }
  finally { rooms.close(); }
});

test('recovery accepts MySQL coordinate rounding but rejects a different position', async () => {
  const { db, service } = fakeStorage();
  const doc = new Y.Doc();
  putNote(doc, 'rounded');
  doc.getMap('nodes').get('rounded').set('x', 482.53433990478516);
  db.snapshot = { ...db.snapshot, stateUpdate: Y.encodeStateAsUpdate(doc) };
  db.graph = projectYjsGraph(doc);
  db.graph.nodes[0].position.x = 482.5343399047851;
  doc.destroy();
  const rooms = new BoardCollaborationRooms(service);
  try {
    const room = await rooms.open(boardId, actor);
    assert.equal(projectYjsGraph(room.doc).nodes[0].position.x, 482.53433990478516);
    assert.equal(db.commitCount, 0);
  } finally { rooms.close(); }

  db.graph.nodes[0].position.x += 0.00001;
  const conflictingRooms = new BoardCollaborationRooms(service);
  try {
    await assert.rejects(conflictingRooms.open(boardId, actor), { code: 'YJS_RECOVERY_CONFLICT' });
  } finally { conflictingRooms.close(); }
});

test('replaying an already applied update skips persistence despite different encoded bytes', async () => {
  const { db, service } = fakeStorage();
  const rooms = new BoardCollaborationRooms(service);
  const clone = new Y.Doc();
  try {
    const room = await rooms.open(boardId, actor);
    room.doc.gc = false;
    const metadata = room.doc.getMap('workflowMetadata');
    metadata.set('example', 'first');
    metadata.set('example', 'second');
    const retry = Y.encodeStateAsUpdate(room.doc);
    Y.applyUpdate(clone, retry);
    assert.notDeepEqual(Y.encodeStateAsUpdate(clone), retry);
    const result = await rooms.submitUpdate(boardId, room, retry, actor);
    assert.equal(result.durable, true);
    assert.equal(result.unchanged, true);
    assert.equal(db.commitCount, 0);
    assert.equal(room.invalid, false);
  } finally { clone.destroy(); rooms.close(); }
});

test('S4: projection filters unresolved group and edge references after concurrent deletion', () => {
  const doc = new Y.Doc(); putNote(doc, 'one'); putNote(doc, 'two');
  doc.getMap('edges').set('edge', JSON.stringify({ id: 'edge', source: 'one', target: 'two' }));
  doc.getMap('templateGroups').set('g', JSON.stringify({ id: 'g', name: 'group', nodeIds: ['one', 'two'], edgeIds: ['edge'] }));
  doc.getMap('nodes').delete('two');
  const graph = projectYjsGraph(doc); assert.deepEqual(graph.nodes.map(n => n.id), ['one']); assert.deepEqual(graph.edges, []); assert.deepEqual(graph.groups[0].nodeIds, ['one']); assert.deepEqual(graph.groups[0].edgeIds, []);
  assert.doesNotThrow(() => splitReactFlowBoardGraph(graph)); doc.destroy();
});
