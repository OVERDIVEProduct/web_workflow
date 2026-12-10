import test from "node:test";
import assert from "node:assert/strict";
import { createAnonymousDevAclAdapter, isAnonymousDevEnabled } from "../src/boardModules/anonymousDevAcl.js";
import { handleAnonymousSessionRequest } from "../src/anonymousSessions.js";
import { boardRunOwner, sameBoardRunOwner } from "../src/boardModules/boardRunOwnership.js";
import { createServer } from "node:http";
import WebSocket from "ws";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { attachBoardCollaborationGateway } from "../src/boardModules/boardCollaboration.js";

const dev = { OVERDRIVE_ANONYMOUS_DEV: "1", NODE_ENV: "development", OVERDRIVE_ANONYMOUS_DEV_ALLOWED_ORIGINS: "http://127.0.0.1:5173" };
const localOrigin = dev.OVERDRIVE_ANONYMOUS_DEV_ALLOWED_ORIGINS;
const request = (cookie, origin = localOrigin) => ({ method: "POST", headers: { origin, cookie }, socket: { remoteAddress: "127.0.0.1" } });
const cookiePair = value => value.split(";")[0];
// In-memory test double for the SQL contract; real MySQL integration is separate.
function fakePool() {
  const rows = new Map();
  const active = row => row && !row.expired && !row.revoked && !row.absoluteExpired;
  return { rows, async execute(sql, params) {
    if (sql.includes("INSERT INTO anonymous_sessions")) {
      const [id, token_hash, display_name, color] = params;
      rows.set(token_hash.toString("hex"), { id, token_hash, display_name, color });
      return [{ affectedRows: 1 }];
    }
    if (sql.includes("UPDATE anonymous_sessions")) {
      const row = rows.get(params[1].toString("hex"));
      if (active(row)) row.renewed = true;
      return [{ affectedRows: active(row) ? 1 : 0 }];
    }
    if (sql.includes("WHERE token_hash = ?")) {
      const row = rows.get(params[0].toString("hex"));
      return [active(row) ? [row] : []];
    }
    if (sql.includes("FROM anonymous_sessions")) return [[...rows.values()].filter(row => active(row) && row.id === params[0])];
    if (sql.includes("FROM boards")) return [[{ id: params[0] }]];
    throw new Error("Unexpected SQL in test");
  } };
}

test("S2: anonymous development mode is opt-in and forbidden in production", () => {
  assert.equal(isAnonymousDevEnabled({}), false);
  assert.equal(isAnonymousDevEnabled({ OVERDRIVE_ANONYMOUS_DEV: "1" }), false);
  assert.equal(isAnonymousDevEnabled(dev), true);
  assert.equal(isAnonymousDevEnabled({ ...dev, NODE_ENV: "production" }), false);
  assert.throws(() => createAnonymousDevAclAdapter({}, { ...dev, NODE_ENV: "production" }));
});

test("S2: bootstrap separates browsers, restores same identity through independent adapters, stores hash only", async () => {
  const pool = fakePool();
  const a = createAnonymousDevAclAdapter(pool, dev);
  const b = createAnonymousDevAclAdapter(pool, dev);
  assert.equal(await a.getSession(pool, request()), null);
  const first = await a.establishSession(request());
  const second = await a.establishSession(request());
  assert.notEqual(first.session.anonymousSessionId, second.session.anonymousSessionId);
  assert.equal(first.session.id, null);
  assert.match(first.cookie, /HttpOnly; SameSite=Lax; Max-Age=2592000/);
  assert.doesNotMatch(first.cookie, /; Secure/);
  const cookie = cookiePair(first.cookie);
  assert.deepEqual(await b.getSession(pool, request(cookie)), first.session);
  const restored = await b.establishSession(request(cookie));
  assert.deepEqual(restored.session, first.session);
  assert.equal(cookiePair(restored.cookie), cookie);
  assert.equal(pool.rows.size, 2);
  const row = [...pool.rows.values()][0];
  assert.equal(row.token_hash.length, 32);
  assert.notEqual(row.token_hash.toString("base64url"), cookie.split("=")[1]);
  assert.equal(row.renewed, true);
  assert.equal(await a.authorizeBoard(pool, { boardId: "board-a", anonymousSessionId: first.session.anonymousSessionId }), true);
  assert.equal(await a.authorizeBoard(pool, { boardId: "board-a" }), false);
});

test("S2: invalid, expired, revoked and hard-expired cookies cannot authorize; explicit bootstrap issues a new identity", async () => {
  const pool = fakePool();
  const adapter = createAnonymousDevAclAdapter(pool, dev);
  assert.equal(await adapter.getSession(pool, request("overdrive_anon=forged")), null);
  for (const status of ["expired", "revoked", "absoluteExpired"]) {
    const result = await adapter.establishSession(request());
    const row = [...pool.rows.values()].find(row => row.id === result.session.anonymousSessionId);
    row[status] = true;
    assert.equal(await adapter.getSession(pool, request(cookiePair(result.cookie))), null);
    assert.equal(await adapter.authorizeBoard(pool, { boardId: "board-a", anonymousSessionId: row.id }), false);
    const replacement = await adapter.establishSession(request(cookiePair(result.cookie)));
    assert.notEqual(replacement.session.anonymousSessionId, row.id);
  }
});

test("S2: ingress requires loopback proxy, exact allowed origin and Cloudflare IP; HTTPS uses Secure", async () => {
  const pool = fakePool();
  const local = createAnonymousDevAclAdapter(pool, dev);
  assert.equal(await local.establishSession(request(undefined, "https://outside.example")), null);
  assert.equal(await local.establishSession({ ...request(), headers: {} }), null);
  const remote = createAnonymousDevAclAdapter(pool, { ...dev, OVERDRIVE_ANONYMOUS_DEV_ALLOWED_ORIGINS: "https://dev.example.test", OVERDRIVE_ANONYMOUS_DEV_ALLOWED_IPS: "203.0.113.8" });
  const remoteRequest = ip => ({ ...request(undefined, "https://dev.example.test"), headers: { origin: "https://dev.example.test", "cf-ray": "test-ray", "cf-connecting-ip": ip } });
  assert.equal(await remote.establishSession(remoteRequest("203.0.113.9")), null);
  assert.equal(await remote.establishSession({ ...remoteRequest("203.0.113.8"), socket: { remoteAddress: "192.0.2.1" } }), null);
  const result = await remote.establishSession(remoteRequest("203.0.113.8"));
  assert.match(result.cookie, /; Secure$/);
  const valid = remoteRequest("203.0.113.8");
  valid.headers.cookie = cookiePair(result.cookie);
  delete valid.headers.origin;
  valid.headers.referer = "https://dev.example.test/boards";
  assert.deepEqual(await remote.getSession(pool, valid), result.session);
  delete valid.headers.referer;
  assert.equal(await remote.getSession(pool, valid), null);
});

test("S2: real HTTP bootstrap sets cookie, omits secret in JSON, does not create sessions outside anonymous mode", async () => {
  const pool = fakePool();
  const adapter = createAnonymousDevAclAdapter(pool, dev);
  const server = createServer((req, res) => { void handleAnonymousSessionRequest(req, res, req.url === "/disabled" ? null : adapter); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}`;
    const disabled = await fetch(url + "/disabled", { method: "POST", headers: { origin: localOrigin } });
    assert.equal(disabled.status, 404);
    assert.equal(pool.rows.size, 0);
    const response = await fetch(url, { method: "POST", headers: { origin: localOrigin } });
    assert.equal(response.status, 200);
    const cookie = response.headers.get("set-cookie");
    const body = await response.json();
    assert.deepEqual(Object.keys(body).sort(), ["color", "displayName", "id"]);
    assert.ok(!JSON.stringify(body).includes(cookiePair(cookie).split("=")[1]));
    const next = await fetch(url, { method: "POST", headers: { origin: localOrigin, cookie: cookiePair(cookie) } });
    assert.deepEqual(await next.json(), body);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test("S2: private Run owner requires same kind, session and board, never NULL", () => {
  const a = boardRunOwner({ anonymousDev: true, id: null, anonymousSessionId: "a" }, "board-1");
  assert.equal(sameBoardRunOwner(a, boardRunOwner({ anonymousDev: true, anonymousSessionId: "a" }, "board-1")), true);
  assert.equal(sameBoardRunOwner(a, boardRunOwner({ anonymousDev: true, anonymousSessionId: "b" }, "board-1")), false);
  assert.equal(sameBoardRunOwner(a, boardRunOwner({ anonymousDev: true, anonymousSessionId: "a" }, "board-2")), false);
  assert.equal(sameBoardRunOwner(a, boardRunOwner({ id: "a" }, "board-1")), false);
  assert.throws(() => boardRunOwner({ anonymousDev: true, id: null }, "board-1"));
});

function openSocket(url, cookie) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers: { origin: localOrigin, ...(cookie ? { cookie } : {}) } });
    ws.once("error", reject); ws.once("open", () => resolve(ws));
  });
}
function awarenessMessage(doc, awareness) {
  const e = encoding.createEncoder(); encoding.writeVarUint(e, 1);
  encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(awareness, [doc.clientID]));
  return encoding.toUint8Array(e);
}
function receiveWhere(ws, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.off("message", onMessage); reject(new Error("Expected WebSocket message not received")); }, 3000);
    function onMessage(data) { if (!predicate(new Uint8Array(data))) return; clearTimeout(timer); ws.off("message", onMessage); resolve(data); }
    ws.on("message", onMessage);
  });
}

test("S2: two real WebSocket clients share the board with verified distinct identities and server-trusted presence", async () => {
  const pool = fakePool();
  const adapter = createAnonymousDevAclAdapter(pool, dev);
  const a = await adapter.establishSession(request());
  const b = await adapter.establishSession(request());
  let editedBy;
  const service = {
    async loadBoard(id, actor) { assert.equal(await actor.authorizeBoard(pool, id, "board:read"), true); },
    async loadReactFlowBoardGraph(id, actor) {
      assert.equal(actor.anonymousDev, true);
      assert.equal(await actor.authorizeBoard(pool, id, "board:read"), true);
      return { board: { revision: 1 }, graph: { nodes: [], edges: [], groups: [] }, modules: [{ type: "canvas", revision: 0 }, { type: "workflow", revision: 0 }] };
    },
    async loadYjsRecovery() { return { snapshot: null, updates: [] }; },
    async persistCollaborativeUpdate(id, update, modules, revisions, actor) {
      assert.equal(await actor.authorizeBoard(pool, id, "board:edit"), true);
      editedBy = actor.anonymousSessionId;
      return { boardId: id, updateSeq: 1, duplicate: false, moduleRevisions: { canvas: 1, workflow: 1 }, boardRevision: 3 };
    },
  };
  const server = createServer();
  const gateway = attachBoardCollaborationGateway(server, { pool, service, aclAdapter: adapter, allowedOrigins: adapter.allowedOrigins, anonymousDev: true, getSession: adapter.getSession });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `ws://127.0.0.1:${server.address().port}/collab/overdrive-board-a`;
  const doc = new Y.Doc(); const awareness = new awarenessProtocol.Awareness(doc);
  let wsA, wsB;
  try {
    await assert.rejects(openSocket(url), /401/);
    wsA = await openSocket(url, cookiePair(a.cookie));
    wsB = await openSocket(url, cookiePair(b.cookie));
    awareness.setLocalState({ user: { name: "偽造名字", color: "#000000" }, cursor: { x: 10, y: 20 } });
    const presence = receiveWhere(wsB, data => {
      const d = decoding.createDecoder(data); if (decoding.readVarUint(d) !== 1) return false;
      const inner = decoding.createDecoder(decoding.readVarUint8Array(d));
      const count = decoding.readVarUint(inner);
      for (let i = 0; i < count; i++) {
        decoding.readVarUint(inner); decoding.readVarUint(inner);
        const state = JSON.parse(decoding.readVarString(inner));
        if (state?.user?.name === a.session.display_name) {
          assert.equal(state.user.color, a.session.color); assert.deepEqual(state.cursor, { x: 10, y: 20 }); return true;
        }
      }
      return false;
    });
    wsA.send(awarenessMessage(doc, awareness)); await presence;
    const note = new Y.Map(); note.set("base", JSON.stringify({ type: "stickyNote", data: {} }));
    note.set("x", 12); note.set("y", 24); note.set("label", "from anonymous B"); doc.getMap("nodes").set("note-s2", note);
    const encoder = encoding.createEncoder(); encoding.writeVarUint(encoder, 0); syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(doc));
    const synced = receiveWhere(wsA, data => { const d = decoding.createDecoder(data); return decoding.readVarUint(d) === 0 && decoding.readVarUint(d) === syncProtocol.messageYjsUpdate; });
    wsB.send(encoding.toUint8Array(encoder)); await synced;
    assert.equal(editedBy, b.session.anonymousSessionId);
  } finally { wsA?.close(); wsB?.close(); gateway.close(); awareness.destroy(); doc.destroy(); await new Promise(resolve => server.close(resolve)); }
});

test("S2: Board API Run lookup, cancel and partial-execution cache are isolated over real HTTP", async () => {
  const { createBoardRunHandler } = await import("../src/boardModules/boardRunHandler.js");
  const pool = fakePool();
  const adapter = createAnonymousDevAclAdapter(pool, dev);
  const a = await adapter.establishSession(request()); const b = await adapter.establishSession(request());
  const graph = { id: "shared-workflow", nodes: [
    { id: "t", type: "manualTrigger", data: { config: { initialItems: [{ value: 8 }] } } },
    { id: "l", type: "limit", data: { config: { count: 1 } } },
    { id: "o", type: "output", data: { config: {} } },
  ], edges: [{ id: "tl", source: "t", target: "l", sourceHandle: "main" }, { id: "lo", source: "l", target: "o", sourceHandle: "main" }] };
  const service = { async loadWorkflowExecutionSnapshot(id, actor) {
    assert.equal(await actor.authorizeBoard(pool, id, "workflow:execute"), true);
    return { graph, workflowId: graph.id, boardRevision: 1, workflowRevision: 1 };
  } };
  const json = (res, status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  const handler = createBoardRunHandler({ mysqlPool: pool, boardPersistence: service, boardAclAdapter: adapter, anonymousDevAdapter: adapter,
    boardExecutionOrigins: new Set(adapter.allowedOrigins), active: new Map(), watchBoardDeletion: () => () => {}, json });
  const server = createServer((req, res) => {
    const match = req.url.match(/^\/api\/boards\/([^/]+)\/runs(?:\/([^/]+)(\/cancel)?)?$/);
    if (match) void handler(req, res, match); else json(res, 404, { error: "Not found" });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, session, payload, method) => fetch(base + path, { method: method || (payload ? "POST" : "GET"),
    headers: { origin: localOrigin, ...(session ? { cookie: cookiePair(session.cookie) } : {}), "content-type": "application/json" }, ...(payload ? { body: JSON.stringify(payload) } : {}) });
  const runPath = "/api/boards/board-a/runs";
  async function start(session, target, path = runPath) {
    const response = await call(path, session, { triggerId: "t", expectedVersion: { boardRevision: 1, workflowRevision: 1 }, ...(target ? { targetNodeId: target } : {}) });
    assert.equal(response.status, 202); const { runId } = await response.json();
    for (let i = 0; i < 50; i++) {
      const status = await call(`${path}/${runId}`, session); assert.equal(status.status, 200);
      const run = await status.json(); if (run.status === "success") return run;
      assert.notEqual(run.status, "failed", run.error); await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error("Run did not finish");
  }
  try {
    const first = await start(a);
    assert.equal((await call(`${runPath}/${first.id}`, b)).status, 404);
    assert.equal((await call(`${runPath}/${first.id}/cancel`, b, {}, "POST")).status, 404);
    assert.equal((await call(`/api/boards/board-b/runs/${first.id}`, a)).status, 404);
    assert.equal((await call(`${runPath}/${first.id}`, null)).status, 401);
    const second = await start(a, "o");
    assert.equal(second.nodeRuns.find(run => run.nodeId === "t").reused, true);
    const other = await start(b, "o");
    assert.equal(Boolean(other.nodeRuns.find(run => run.nodeId === "t").reused), false);
    const otherBoard = await start(a, "o", "/api/boards/board-b/runs");
    assert.equal(Boolean(otherBoard.nodeRuns.find(run => run.nodeId === "t").reused), false);
    const historyA = await call(`${runPath}/history`, a); assert.equal(historyA.status, 200);
    assert.deepEqual((await historyA.json()).runs.map(run => run.id), [first.id, second.id]);
    const historyB = await call(`${runPath}/history`, b); assert.deepEqual((await historyB.json()).runs.map(run => run.id), [other.id]);
    assert.equal((await call(`${runPath}/history`, null)).status, 401);
    const row = [...pool.rows.values()].find(row => row.id === a.session.anonymousSessionId); row.revoked = true;
    assert.equal((await call(`${runPath}/history`, a)).status, 401);
    assert.equal((await call(`${runPath}/${first.id}`, a)).status, 401);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
