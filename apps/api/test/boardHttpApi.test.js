import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { handleBoardApiRequest } from "../src/boardModules/boardHttpApi.js";

function response() {
  return {
    status: 0,
    headers: {},
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.body = body ? JSON.parse(body) : null; },
  };
}

const session = { id: "session-user" };
const getSession = async () => session;

test("Board avatars require access for both accounts and return only the stored image", async () => {
  const boardId = "board-00000000-0000-4000-8000-000000000001";
  const member = { id: "00000000-0000-4000-8000-000000000002", email: "member@example.invalid" };
  const collaborator = { id: "00000000-0000-4000-8000-000000000003", email: "peer@example.invalid" };
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const [viewerAllowed, targetAllowed, expected] of [[true, true, 200], [false, true, 404], [true, false, 404]]) {
    const res = response();
    const reads = [];
    res.end = body => { res.body = body; };
    const db = { async execute(sql, params) {
      assert.deepEqual(params, [collaborator.id]);
      reads.push(sql);
      return sql.startsWith("SELECT id,email") ? [[collaborator]] : [[{ avatar_data: bytes, avatar_mime_type: "image/png" }]];
    } };
    await handleBoardApiRequest({
      req: { method: "GET" }, res, pathname: `/api/boards/${boardId}/avatars/${collaborator.id}`, pool: {},
      service: { repository: { transaction: work => work(db) } }, getSession: async () => member,
      aclAdapter: { revalidateReads: true, async authorizeBoard(_db, actor) {
        assert.equal(actor.boardId, boardId);
        assert.equal(actor.action, "board:read");
        return actor.userId === member.id ? viewerAllowed : targetAllowed;
      } },
    });
    assert.equal(res.status, expected);
    assert.equal(reads.some(sql => sql.includes("avatar_data")), expected === 200);
    if (expected === 200) {
      assert.equal(res.headers["Cache-Control"], "private, no-store");
      assert.equal(res.headers["Content-Type"], "image/png");
      assert.deepEqual(res.body, bytes);
    }
  }
});

test("Board API requires a session and an ACL adapter before exposing storage", async () => {
  const res = response();
  await handleBoardApiRequest({
    req: Object.assign(Readable.from([]), { method: "GET" }), res, pathname: "/api/boards/board-00000000-0000-4000-8000-000000000001",
    pool: {}, service: {}, getSession: async () => null,
  });
  assert.equal(res.status, 401);

  const aclMissing = response();
  await handleBoardApiRequest({
    req: Object.assign(Readable.from([]), { method: "GET" }), res: aclMissing, pathname: "/api/boards/board-00000000-0000-4000-8000-000000000001",
    pool: {}, service: {}, getSession,
  });
  assert.equal(aclMissing.status, 503);
});

test("Board creation requires a session and an injected Project create authorization", async () => {
  const body = JSON.stringify({ projectId: "project-1", name: "Created", graph: { nodes: [], edges: [], groups: [] } });
  let received;
  const service = { async createReactFlowBoard(input, actor) {
    received = { input, allowed: await actor.authorizeProjectCreate({}, input.projectId, "board:create") };
    return { boardId: "board-00000000-0000-4000-8000-000000000003", moduleRevisions: { canvas: 1, workflow: 1 } };
  } };
  const aclMissing = response();
  await handleBoardApiRequest({
    req: Object.assign(Readable.from([body]), { method: "POST" }), res: aclMissing,
    pathname: "/api/boards", pool: {}, service, getSession,
  });
  assert.equal(aclMissing.status, 503);
  assert.equal(received, undefined);

  const allowed = response();
  await handleBoardApiRequest({
    req: Object.assign(Readable.from([body]), { method: "POST" }), res: allowed,
    pathname: "/api/boards", pool: {}, service, getSession,
    aclAdapter: { async authorizeProjectCreate(_connection, principal) {
      return principal.userId === session.id && principal.projectId === "project-1" && principal.action === "board:create";
    } },
  });
  assert.equal(allowed.status, 201);
  assert.equal(received.allowed, true);
});

test("Board API loads one merged Canvas/Workflow graph through the injected ACL", async () => {
  const res = response();
  let actor;
  const service = {
    async loadReactFlowBoardGraph(_id, value) {
      actor = value;
      assert.equal(await value.authorizeBoard({}, "board-00000000-0000-4000-8000-000000000001", "board:read"), true);
      return {
        board: { id: "board-00000000-0000-4000-8000-000000000001", revision: 3 },
        graph: { nodes: [], edges: [], groups: [] },
        modules: [
          { type: "canvas", revision: 2, schemaVersion: 1 },
          { type: "workflow", revision: 1, schemaVersion: 1 },
        ],
      };
    },
  };
  await handleBoardApiRequest({
    req: Object.assign(Readable.from([]), { method: "GET" }), res,
    pathname: "/api/boards/board-00000000-0000-4000-8000-000000000001",
    pool: {}, service, getSession,
    aclAdapter: { authorizeBoard: async (_connection, principal) => principal.userId === session.id },
  });
  assert.equal(actor.userId, session.id);
  assert.deepEqual(res.body.moduleRevisions, { canvas: 2, workflow: 1 });
  assert.deepEqual(res.body.graph, { nodes: [], edges: [], groups: [] });
  assert.equal(res.status, 200);
});

test("Board API rejects malformed save envelopes and forwards valid revisioned graphs", async () => {
  const body = JSON.stringify({ graph: { nodes: [], edges: [], groups: [] }, moduleRevisions: { canvas: 0, workflow: 0 } });
  const res = response();
  let received;
  const collaborationRooms = {
    async saveGraph(id, graph, revisions, actor) {
      received = { id, graph, revisions, actor };
      return { moduleRevisions: { canvas: 1, workflow: 1 }, boardRevision: 2 };
    },
  };
  await handleBoardApiRequest({
    req: Object.assign(Readable.from([body]), { method: "PUT" }), res,
    pathname: "/api/boards/board-00000000-0000-4000-8000-000000000001",
    pool: {}, service: {}, collaborationRooms, getSession, aclAdapter: { authorizeBoard: async () => true },
  });
  assert.equal(res.status, 200);
  assert.equal(received.actor.userId, session.id);
  assert.deepEqual(received.revisions, { canvas: 0, workflow: 0 });
  assert.deepEqual(res.body.moduleRevisions, { canvas: 1, workflow: 1 });

  const malformed = response();
  await handleBoardApiRequest({
    req: Object.assign(Readable.from([JSON.stringify({ graph: {}, moduleRevisions: [] })]), { method: "PUT" }), res: malformed,
    pathname: "/api/boards/board-00000000-0000-4000-8000-000000000001",
    pool: {}, service: {}, collaborationRooms, getSession, aclAdapter: { authorizeBoard: async () => true },
  });
  assert.equal(malformed.status, 400);
});

test("Board JSON import remains fail-closed and delegates the target Project check", async () => {
  const body = JSON.stringify({ targetProjectId: "project-1", document: { format: "overdrive.board" } });
  let calls = 0;
  const service = {
    async importBoardJson(input, actor) {
      calls += 1;
      assert.equal(input.projectId, "project-1");
      assert.equal(await actor.authorizeProjectCreate({}, "project-1", "board:create"), true);
      return { boardId: "board-00000000-0000-4000-8000-000000000002" };
    },
  };
  const denied = response();
  await handleBoardApiRequest({
    req: Object.assign(Readable.from([body]), { method: "POST" }), res: denied,
    pathname: "/api/boards/import", pool: {}, service, getSession,
  });
  assert.equal(denied.status, 503);
  assert.equal(calls, 0);

  const allowed = response();
  await handleBoardApiRequest({
    req: Object.assign(Readable.from([body]), { method: "POST" }), res: allowed,
    pathname: "/api/boards/import", pool: {}, service, getSession,
    aclAdapter: { async authorizeProjectCreate(_connection, principal) {
      return principal.userId === session.id && principal.projectId === "project-1" && principal.action === "board:create";
    } },
  });
  assert.equal(allowed.status, 201);
  assert.equal(calls, 1);
});

test("Board JSON export requires the injected Board ACL and returns the server document", async () => {
  let received;
  const service = { async exportBoardJson(id, actor, options) {
    received = { id, allowed: await actor.authorizeBoard({}, id, "board:read"), options };
    return { format: "overdrive.board", schemaVersion: 1 };
  } };
  const denied = response();
  await handleBoardApiRequest({
    req: Object.assign(Readable.from([]), { method: "GET", url: "/api/boards/board-00000000-0000-4000-8000-000000000001/export" }), res: denied,
    pathname: "/api/boards/board-00000000-0000-4000-8000-000000000001/export", pool: {}, service, getSession,
  });
  assert.equal(denied.status, 503);
  assert.equal(received, undefined);

  const allowed = response();
  await handleBoardApiRequest({
    req: Object.assign(Readable.from([]), { method: "GET", url: "/api/boards/board-00000000-0000-4000-8000-000000000001/export?includePinnedData=true" }), res: allowed,
    pathname: "/api/boards/board-00000000-0000-4000-8000-000000000001/export", pool: {}, service, getSession,
    aclAdapter: { async authorizeBoard(_connection, principal) {
      return principal.userId === session.id && principal.action === "board:read";
    } },
  });
  assert.equal(allowed.status, 200);
  assert.equal(received.allowed, true);
  assert.deepEqual(received.options, { includePinnedData: true });
});

test("anonymous development lists, creates, renames, and soft-deletes using an id-less actor", async () => {
  const actorChecks = [];
  const actor = { id: null, anonymousDev: true, display_name: "匿名協作者" };
  const getAnonymous = async () => actor;
  const aclAdapter = {
    async authorizeBoard(_connection, principal) { actorChecks.push(principal); return true; },
    async authorizeProjectCreate(_connection, principal) { actorChecks.push(principal); return true; },
  };
  const service = {
    async listBoards(value) { assert.equal(value.userId, null); assert.equal(value.anonymousDev, true); return [{ id: "board-test", name: "Shared" }]; },
    async createReactFlowBoard(input, value) { assert.equal(value.userId, null); assert.equal(input.projectId, undefined); return { boardId: "board-created" }; },
    async renameBoard(id, name, value) { assert.equal(value.userId, null); return { id, name }; },
    async deleteBoard(id, value) { assert.equal(value.userId, null); return { id, deleted: true }; },
  };
  const invoke = async (method, pathname, payload) => {
    const req = Object.assign(Readable.from(payload === undefined ? [] : [JSON.stringify(payload)]), { method, url: pathname });
    const res = response();
    const collaborationRooms = { closed: "", closeBoard(id) { this.closed = id; } };
    await handleBoardApiRequest({ req, res, pathname: new URL(pathname, "http://localhost").pathname, pool: {}, service, collaborationRooms, aclAdapter, getSession: getAnonymous });
    return { res, collaborationRooms };
  };
  const list = await invoke("GET", "/api/boards");
  assert.equal(list.res.status, 200);
  assert.equal(list.res.body.boards[0].id, "board-test");
  const created = await invoke("POST", "/api/boards", { name: "new" });
  assert.equal(created.res.status, 201);
  const renamed = await invoke("PATCH", "/api/boards/board-test", { name: "Renamed" });
  assert.deepEqual(renamed.res.body, { id: "board-test", name: "Renamed" });
  const deleted = await invoke("DELETE", "/api/boards/board-test");
  assert.equal(deleted.res.status, 200);
  assert.equal(deleted.collaborationRooms.closed, "board-test");
  assert.ok(actorChecks.every(check => check.userId === null));
});

test("anonymous Board API still fails closed without an injected anonymous adapter", async () => {
  const res = response();
  await handleBoardApiRequest({
    req: Object.assign(Readable.from([]), { method: "GET", url: "/api/boards" }), res,
    pathname: "/api/boards", pool: {}, service: { listBoards: async () => [] }, getSession: async () => null,
  });
  assert.equal(res.status, 401);
});
