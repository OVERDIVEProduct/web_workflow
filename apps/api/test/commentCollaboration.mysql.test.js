import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addCommentHistoryUpdate, beginCommentHistoryDigest } from "../src/boardModules/commentHistoryEvidence.js";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { execFile, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import mysql from "mysql2/promise";
import WebSocket from "ws";
import * as Y from "yjs";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import * as sync from "y-protocols/sync";
import { WebsocketProvider } from "y-websocket";
import { createAccountSession } from "../src/accountSessions.js";
import { establishAnonymousSession } from "../src/anonymousSessions.js";
import { attachBoardCollaborationGateway } from "../src/boardModules/boardCollaboration.js";
import { BoardPersistenceService, createBoardPersistenceService, splitReactFlowBoardGraph } from "../src/boardModules/index.js";
import { createTeamBoardAclAdapter } from "../src/boardModules/teamBoardAcl.js";
import { createPersonalBoardAclAdapter } from "../src/boardModules/personalBoardAcl.js";
import { compareCommentRows, projectComments } from "../src/boardModules/commentProjection.js";
import { YJS_DURABILITY_MESSAGE } from "../../../packages/shared/src/yjsDurability.js";

const port = Number(process.env.MYSQL_COMMENT_TEST_PORT);
const origin = "http://localhost:5173";
const owner = randomUUID();
const ownerAuthor = { id: `account:${owner}`, name: "Owner" };
const graph = { nodes: [], edges: [], groups: [] };
const actor = { userId: owner, personalBoard: true, authorizeProjectCreate: async () => true, authorizeBoard: async () => true };

async function until(predicate, label) {
  for (let count = 0; count < 200; count++) {
    if (await predicate()) return;
    await delay(25);
  }
  assert.fail(`Timed out: ${label}`);
}

function addThread(doc, id, author = ownerAuthor) {
  doc.getMap("commentThreads").set(id, new Y.Map([
    ["point", { x: 10, y: 20 }], ["resolved", false], ["deletions", new Y.Map()],
    ["messages", new Y.Map([[id, { id, author, body: "首則", createdAt: 1 }]])],
  ]));
}

function addNote(doc, id) {
  doc.getMap("nodes").set(id, new Y.Map([
    ["base", JSON.stringify({ type: "stickyNote", data: {} })], ["x", 10], ["y", 20], ["label", id],
  ]));
}

function sendUpdate(provider, update) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 0);
  sync.writeUpdate(encoder, update);
  provider.ws.send(encoding.toUint8Array(encoder));
}

test("comment collaboration over WebSocket and isolated MySQL", { skip: !port, timeout: 180_000 }, async t => {
  const password = process.env.MYSQL_COMMENT_TEST_PASSWORD;
  assert.ok(port >= 1024 && port <= 65535 && port !== 3306);
  assert.match(password, /^[a-f0-9]{32}$/);
  const pool = mysql.createPool({ host: "127.0.0.1", port, database: "overdrive", user: "probe", password, allowPublicKeyRetrieval: true });
  t.after(() => pool.end());
  const [[identity]] = await pool.query("SELECT @@hostname AS host, VERSION() AS version");
  assert.equal(identity.host, "issue74-comments-isolated");
  assert.match(identity.version, /^8\.4\./);
  await pool.execute("INSERT INTO user_accounts (id,email,display_name) VALUES (?, ?, 'Owner')", [owner, `${owner}@example.invalid`]);
  const account = await createAccountSession(pool, owner);
  const ownerCookie = `overdrive_account_session=${account.token}`;
  const guest = await establishAnonymousSession(pool, { headers: {} });
  const guestAuthor = { id: `guest:${guest.session.anonymousSessionId}`, name: guest.session.display_name };
  const guestCookie = guest.cookie.split(";")[0];

  let reads = 0;
  function service() {
    const persistence = createBoardPersistenceService(pool);
    const read = persistence.readCommentProjectionState;
    persistence.readCommentProjectionState = async (connection, boardId) => {
      reads++;
      return read(connection, boardId);
    };
    return persistence;
  }
  let persistence = service();
  const query = async (sql, params) => (await pool.execute(sql, params))[0];
  const { repository, registry, yjsRepository } = persistence;
  const legacyCreator = new BoardPersistenceService({ repository, registry, yjsRepository });
  async function prepare(boardId) {
    await repository.transaction(async connection => {
      const board = await repository.lockBoard(connection, boardId);
      const [[journal]] = await connection.execute("SELECT COALESCE(MAX(update_seq),0) AS seq FROM board_yjs_updates WHERE board_id = ?", [boardId]);
      await connection.execute("INSERT INTO board_comment_projection_state (board_id, board_revision, through_update_seq) VALUES (?, ?, ?)", [boardId, board.revision, journal.seq]);
    });
  }
  async function board(ready = true) {
    const creator = ready ? persistence : legacyCreator;
    const result = await creator.createReactFlowBoard({ name: "Test", graph, metadata: { commentsReady: true } }, actor);
    const invite = randomUUID();
    await query("INSERT INTO board_guest_invites (id,board_id,token_hash,expires_at) VALUES (?,?,UNHEX(SHA2(?,256)),NOW()+INTERVAL 1 DAY)", [invite, result.boardId, invite]);
    await query("INSERT INTO board_guest_grants (board_id,invite_id,anonymous_session_id) VALUES (?,?,?)", [result.boardId, invite, guest.session.anonymousSessionId]);
    return result.boardId;
  }
  const baseline = async id => (await query("SELECT board_revision, through_update_seq, activated_at FROM board_comment_projection_state WHERE board_id = ?", [id]))[0];
  const rows = async id => (await persistence.commentRepository.listComments(pool, id)).items;
  async function counts(id) {
    return {
      board: await query("SELECT revision FROM boards WHERE id = ?", [id]),
      modules: await query("SELECT module_type,revision FROM board_modules WHERE board_id = ? ORDER BY module_type", [id]),
      journal: await query("SELECT update_seq FROM board_yjs_updates WHERE board_id = ?", [id]),
      comments: await rows(id),
    };
  }
  let server, gateway;
  const clients = [];
  async function start(useTeamAcl = false) {
    server = http.createServer();
    const aclAdapter = useTeamAcl ? createTeamBoardAclAdapter(pool) : createPersonalBoardAclAdapter(pool);
    gateway = attachBoardCollaborationGateway(server, { pool, service: persistence, aclAdapter, getSession: aclAdapter.getSession, allowedOrigins: [origin] });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
  }
  async function stop() {
    for (const client of clients.splice(0)) {
      client.provider.destroy();
      client.doc.destroy();
    }
    gateway?.close();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
  }
  t.after(stop);
  async function client(id, cookie = ownerCookie, { defaultReconnect = false, socketPort = server.address().port } = {}) {
    const doc = new Y.Doc();
    class Socket extends WebSocket {
      constructor(url, protocols) { super(url, protocols, { headers: { origin, cookie } }); }
    }
    const provider = new WebsocketProvider(`ws://127.0.0.1:${socketPort}/collab`, `overdrive-${id}`, doc,
      {
        connect: false, disableBc: true, WebSocketPolyfill: Socket,
        ...(!defaultReconnect && { shouldReconnect: () => false }),
      });
    const closed = [], receipts = [];
    provider.on("connection-close", event => { if (event) closed.push(event.code); });
    provider.messageHandlers[YJS_DURABILITY_MESSAGE] = (_, decoder) => receipts.push(JSON.parse(decoding.readVarString(decoder)));
    const result = { provider, doc, closed, receipts };
    clients.push(result);
    provider.connect();
    await until(() => provider.synced, "socket initial sync");
    return result;
  }
  function sendConfirmation(client, number) {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, YJS_DURABILITY_MESSAGE);
    encoding.writeVarUint(encoder, number);
    client.provider.ws.send(encoding.toUint8Array(encoder));
  }
  async function confirm(client, number) {
    sendConfirmation(client, number);
    await until(() => client.receipts.some(receipt => receipt.id === number), "durability receipt");
  }

  await start();
  function changeThread(doc, action, rootId = "Root") {
    const thread = doc.getMap("commentThreads").get(rootId);
    const messages = thread.get("messages");
    if (action === "reply") messages.set("Reply", { id: "Reply", author: ownerAuthor, body: "reply", createdAt: 2 });
    if (action === "edit") messages.set(rootId, { ...messages.get(rootId), body: "edited", editedAt: 3 });
    if (action === "resolve") thread.set("resolved", true);
    if (action === "delete") doc.transact(() => {
      for (const [id, message] of messages) {
        thread.get("deletions").set(id, true);
        messages.set(id, { ...message, body: "" });
      }
    });
  }

  // Synthetic reference evidence captured before the fault for each disposable fixture.
  async function fixtureEvidence(boardId) {
    const state = await persistence.loadCollaborationState(boardId, actor);
    const boardRevision = Number(state.board.revision);
    const throughUpdateSeq = Number(state.updates.at(-1)?.updateSeq ?? state.snapshot.throughUpdateSeq);
    const hash = beginCommentHistoryDigest(boardId, boardRevision, state.snapshot);
    for (const update of state.updates) {
      addCommentHistoryUpdate(hash, Number(update.updateSeq), createHash("sha256").update(update.updateData).digest());
    }
    return { boardId, boardRevision, throughUpdateSeq, sha256: hash.digest("hex") };
  }

  await t.test("historical activation rejects lost comment-only tails and synthesized empty baselines", async () => {
    for (const damage of ["tail", "reseed", "middle"]) {
      const id = await board(false);
      const writer = await client(id);
      addThread(writer.doc, "KeptUntilFault");
      await confirm(writer, 894);
      const tailWriter = damage === "middle" ? await client(id) : writer;
      addThread(tailWriter.doc, "LostTail");
      await confirm(tailWriter, 895);
      const evidence = await fixtureEvidence(id);
      await stop();
      if (damage === "reseed") {
        await query("DELETE FROM board_yjs_snapshots WHERE board_id = ?", [id]);
        await query("DELETE FROM board_yjs_updates WHERE board_id = ?", [id]);
        await assert.rejects(persistence.reconcileHistoricalComments(id, { apply: true, evidence }),
          { code: "HISTORY_BASELINE_MISSING" });
        await persistence.loadCollaborationState(id, actor);
      } else {
        const journal = await counts(id);
        const seq = damage === "middle" ? journal.journal[0].update_seq : evidence.throughUpdateSeq;
        await query("DELETE FROM board_yjs_updates WHERE board_id = ? AND update_seq = ?", [id, seq]);
        if (damage === "middle") {
          assert.equal(await yjsRepository.getCommittedWatermark(pool, id), evidence.throughUpdateSeq);
        }
      }
      const snapshotBefore = await yjsRepository.loadSnapshot(pool, id);
      const before = await counts(id);
      await assert.rejects(persistence.reconcileHistoricalComments(id, { apply: true }),
        { code: "HISTORY_EVIDENCE_REQUIRED" });
      await assert.rejects(persistence.reconcileHistoricalComments(id, { apply: true, evidence }),
        { code: "HISTORY_EVIDENCE_MISMATCH" });
      assert.deepEqual(await counts(id), before);
      assert.deepEqual(await yjsRepository.loadSnapshot(pool, id), snapshotBefore);
      assert.equal(await baseline(id), undefined);
      await start();
    }
  });

  await t.test("team and invited roles preserve verified authors and reject a queued comment after revocation", async () => {
    await stop();
    await start(true);
    const team = randomUUID(), project = randomUUID();
    const id = await board();
    await query("INSERT INTO teams (id,name,owner_email) VALUES (?, 'Team', ?)", [team, `${owner}@example.invalid`]);
    await query("INSERT INTO projects (id,team_id,name) VALUES (?, ?, 'Project')", [project, team]);
    await query("UPDATE boards SET project_id = ? WHERE id = ?", [project, id]);
    const identities = {};
    const acl = createTeamBoardAclAdapter(pool);
    for (const [role, member, edit] of [["member-editor", true, true], ["member-viewer", true, false], ["invited-editor", false, true], ["invited-viewer", false, false]]) {
      const userId = randomUUID(), email = `${userId}@example.invalid`;
      await query("INSERT INTO user_accounts (id,email,display_name) VALUES (?, ?, ?)", [userId, email, role]);
      if (member) await query("INSERT INTO team_members (team_id,email,role) VALUES (?, ?, ?)", [team, email, edit ? "編輯者" : "檢視者"]);
      else await query("INSERT INTO board_team_guest_invitations (id,board_id,email,permission,status,expires_at) VALUES (?, ?, ?, ?, '已接受', NOW()+INTERVAL 1 DAY)", [randomUUID(), id, email, edit ? "編輯者" : "檢視者"]);
      const args = {boardId:id,userId,email};
      assert.equal(await acl.authorizeBoard(pool, {...args,action:"board:read"}), true, role);
      assert.equal(await acl.authorizeBoard(pool, {...args,action:"board:edit"}), edit, role);
      const session = await createAccountSession(pool,userId);
      identities[role] = {userId,email,cookie:`overdrive_account_session=${session.token}`};
    }
    assert.equal(await acl.authorizeBoard(pool, {boardId:id,anonymousSessionId:guest.session.anonymousSessionId,action:"board:edit"}), false);
    const editor = identities["invited-editor"];
    const peer = await client(id,editor.cookie);
    const author = {id:`account:${editor.userId}`,name:"invited-editor"};
    addThread(peer.doc,"InvitedAuthor",author);
    await confirm(peer,851);
    assert.equal((await rows(id))[0].user_account_id,editor.userId);
    const before = await counts(id);
    const nonOwner = await client(id, identities["member-editor"].cookie);
    changeThread(nonOwner.doc, "resolve", "InvitedAuthor");
    await until(() => nonOwner.closed.includes(4403), "editor cannot resolve another user's thread");
    assert.deepEqual(await counts(id), before);
    const control = await pool.getConnection();
    try {
      await control.beginTransaction();
      await repository.lockBoard(control,id);
      addThread(peer.doc,"QueuedAfterRevoke",author);
      await until(async () => (await query("SHOW FULL PROCESSLIST")).some(row => row.Info?.includes(id) && row.Info.includes("FOR UPDATE")), "queued comment reaches board lock");
      await query("UPDATE board_team_guest_invitations SET revoked_at = NOW(), status = '已撤銷' WHERE board_id = ? AND email = ?", [id,editor.email]);
    } finally { await control.rollback(); control.release(); }
    await until(() => peer.closed.includes(4403),"guest is denied after revoke");
    assert.deepEqual(await counts(id),before);

    await query("UPDATE board_team_guest_invitations SET revoked_at = NULL, status = '已接受' WHERE board_id = ? AND email = ?", [id,editor.email]);
    const inFlight = await client(id, editor.cookie);
    const entered = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const append = yjsRepository.appendUpdate;
    yjsRepository.appendUpdate = async function (connection, boardId, update) {
      if (boardId === id) {
        entered.resolve();
        await resume.promise;
      }
      return append.call(this, connection, boardId, update);
    };
    try {
      addThread(inFlight.doc,"AuthorizedBeforeRevoke",author);
      await Promise.race([entered.promise, delay(5000).then(() => { throw new Error("Authorized append not reached"); })]);
      await query("UPDATE board_team_guest_invitations SET revoked_at = NOW(), status = '已撤銷' WHERE board_id = ? AND email = ?", [id,editor.email]);
      assert.deepEqual(await counts(id),before);
    } finally { yjsRepository.appendUpdate = append; resume.resolve(); }
    await until(async () => (await rows(id)).some(row => row.comment_id === "AuthorizedBeforeRevoke"),
      "previously authorized transaction commits");
    const committed = await counts(id);
    assert.equal(committed.journal.length, before.journal.length + 1);
    assert.equal((await rows(id)).find(row => row.comment_id === "AuthorizedBeforeRevoke").user_account_id,editor.userId);
    addThread(inFlight.doc,"DeniedOnNextWrite",author);
    await until(() => inFlight.closed.includes(4403),"subsequent write rechecks revoked invitation");
    assert.deepEqual(await counts(id),committed);
    await stop();
    await start();
  });

  await t.test("historical maintenance checks, fills only missing rows and atomically activates an open room", async () => {
    const id = await board(false);
    const writer = await client(id);
    addThread(writer.doc, "Root");
    await confirm(writer, 801);
    for (const [index, action] of ["reply", "edit", "resolve", "delete"].entries()) {
      changeThread(writer.doc, action);
      await confirm(writer, 802 + index);
    }
    const before = await counts(id);
    const evidence = await fixtureEvidence(id);
    assert.equal((await persistence.reconcileHistoricalComments(id, { evidence })).missing, 2);
    assert.deepEqual(await counts(id), before);
    assert.equal(await baseline(id), undefined);
    const projection = projectComments(id, writer.doc);
    await repository.transaction(connection =>
      persistence.commentRepository.applyChanges(connection, id, [], projection.filter(row => row.comment_id === "Root")));
    assert.equal((await persistence.reconcileHistoricalComments(id, { evidence })).missing, 1);
    const existing = await counts(id);
    const activate = persistence.activateCommentProjection;
    persistence.activateCommentProjection = async () => { throw new Error("test activation failure"); };
    try {
      await assert.rejects(persistence.reconcileHistoricalComments(id, { apply: true, evidence }), /test activation failure/);
      assert.deepEqual(await counts(id), existing);
      assert.equal(await baseline(id), undefined);
    } finally { persistence.activateCommentProjection = activate; }
    const result = await persistence.reconcileHistoricalComments(id, { apply: true, evidence });
    assert.equal(result.status, "activated");
    assert.equal(result.throughUpdateSeq, Number(before.journal.at(-1).update_seq));
    assert.deepEqual(await rows(id), projection);
    const fixed = await baseline(id);
    assert.equal((await persistence.reconcileHistoricalComments(id, { apply: true, evidence })).status, "reconciled");
    addThread(writer.doc, "AfterActivation");
    await confirm(writer, 807);
    assert.equal((await rows(id)).find(row => row.comment_id === "AfterActivation").user_account_id, owner);
    assert.deepEqual(await baseline(id), fixed);
    const beforeCompact = await counts(id);
    const through = Number(beforeCompact.journal.at(-1).update_seq);
    const snapshot = await yjsRepository.loadSnapshot(pool, id);
    await persistence.saveYjsSnapshot(id, {
      expectedRevision: Number(snapshot.revision), throughUpdateSeq: through,
      stateUpdate: Y.encodeStateAsUpdate(writer.doc), stateVector: Y.encodeStateVector(writer.doc),
    }, actor);
    // Simulate a maintenance cleanup of updates already covered by the snapshot.
    await query("DELETE FROM board_yjs_updates WHERE board_id = ? AND update_seq <= ?", [id, through]);
    await repository.transaction(async connection => {
      await repository.lockBoard(connection, id);
      assert.equal(await yjsRepository.getCommittedWatermark(connection, id), through);
    });
    await stop();
    await start();
    const recovered = await client(id);
    const reconciled = compareCommentRows(id, projectComments(id, recovered.doc), beforeCompact.comments,
      { includeMembership: false });
    assert.equal(reconciled.unchanged.length, 3);
    assert.equal(reconciled.missing.length + reconciled.extra.length + reconciled.different.length, 0);
    assert.equal((await persistence.reconcileHistoricalComments(id)).status, "reconciled");
    assert.deepEqual(await baseline(id), fixed);
  });

  await t.test("historical maintenance rejects a missing baseline or untrusted membership without writes", async () => {
    const absent = await board(false);
    await query("DELETE FROM board_yjs_snapshots WHERE board_id = ?", [absent]);
    await assert.rejects(persistence.reconcileHistoricalComments(absent, { apply: true }), { code: "HISTORY_BASELINE_MISSING" });
    assert.equal(await baseline(absent), undefined);
    const id = await board(false);
    const writer = await client(id);
    addThread(writer.doc, "Root");
    await confirm(writer, 808);
    const projected = projectComments(id, writer.doc);
    await repository.transaction(connection => persistence.commentRepository.applyChanges(connection, id, [], projected));
    await query("UPDATE comments SET user_account_id = ? WHERE board_id = ?", [owner, id]);
    const before = await counts(id);
    await assert.rejects(persistence.reconcileHistoricalComments(id, { apply: true }), error =>
      error.code === "HISTORY_PROJECTION_CONFLICT" && error.issues[0].type === "unverified-membership");
    assert.deepEqual(await counts(id), before);
    assert.equal(await baseline(id), undefined);
    await persistence.deleteBoard(id, actor);
    assert.equal((await persistence.reconcileHistoricalComments(id, { apply: true })).status, "skipped");
  });

  await t.test("formal import activates the new graph and leaves the source untouched", async () => {
    const id = await board();
    const writer = await client(id);
    addNote(writer.doc, "SourceNote");
    addThread(writer.doc, "SourceComment");
    await confirm(writer, 809);
    const before = await counts(id);
    const document = await persistence.exportBoardJson(id, actor);
    const result = await persistence.importBoardJson({ document }, actor);
    assert.notEqual(result.boardId, id);
    assert.equal(Number((await baseline(result.boardId)).through_update_seq), 0);
    assert.deepEqual(await rows(result.boardId), []);
    assert.deepEqual(await counts(id), before);
    const imported = await client(result.boardId);
    assert.equal(imported.doc.getMap("nodes").size, 1);
    assert.equal(imported.doc.getMap("nodes").has("SourceNote"), false);
    addThread(imported.doc, "ImportedComment");
    await confirm(imported, 810);
    assert.equal((await rows(result.boardId))[0].comment_id, "ImportedComment");
  });

  await t.test("import and formal copy accept omitted, empty and populated labels, and activation failure rolls back", async () => {
    const source = await board();
    const writer = await client(source);
    addNote(writer.doc, "SourceGraph");
    addThread(writer.doc, "SourceDiscussion");
    await confirm(writer, 896);
    const sourceRows = await rows(source);
    assert.equal(sourceRows.length, 1);
    const before = await counts(source);
    const exportDocument = await persistence.exportBoardJson(source, actor);
    for (const label of [undefined, "", "Existing"]) {
      const document = structuredClone(exportDocument);
      const data = document.modules.canvas.data.objects[0].data;
      if (label === undefined) delete data.label;
      else data.label = label;
      const result = await persistence.importBoardJson({ document }, actor);
      assert.ok(await baseline(result.boardId));
      const graph = await persistence.loadReactFlowBoardGraph(result.boardId, actor);
      assert.equal(graph.graph.nodes[0].data.label, label ?? "");
      assert.deepEqual(await rows(result.boardId), []);
      assert.deepEqual(await rows(source), sourceRows);
      assert.deepEqual(await counts(source), before);
    }
    const activate = persistence.activateCommentProjection;
    const tables = ["boards", "board_modules", "workflows", "board_yjs_snapshots", "board_comment_projection_state"];
    const totals = () => Promise.all(tables.map(async table => (await query(`SELECT COUNT(*) AS total FROM ${table}`))[0].total));
    const saved = await totals();
    persistence.activateCommentProjection = async () => { throw new Error("test import activation failure"); };
    try {
      await assert.rejects(persistence.importBoardJson({ document: exportDocument }, actor), /test import activation failure/);
      assert.deepEqual(await totals(), saved);
    } finally { persistence.activateCommentProjection = activate; }
  });

  await t.test("historical SQL extra rows and field differences fail without partial writes", async () => {
    for (const kind of ["extra", "different"]) {
      const id = await board(false);
      const writer = await client(id);
      addThread(writer.doc, "KnownHistory");
      addThread(writer.doc, "StillMissing");
      await confirm(writer, 897);
      const evidence = await fixtureEvidence(id);
      const row = projectComments(id, writer.doc).find(row => row.comment_id === "KnownHistory");
      const injected = kind === "extra" ? { ...row, comment_id: "Extra", thread_id: "Extra" } : { ...row, body: "different" };
      await repository.transaction(async connection => {
        await repository.lockBoard(connection, id);
        await persistence.commentRepository.insertHistoricalMissing(connection, [injected]);
      });
      const before = await counts(id);
      await assert.rejects(persistence.reconcileHistoricalComments(id, { apply: true, evidence }), error =>
        error.code === "HISTORY_PROJECTION_CONFLICT" && error.issues.some(issue => issue.type === kind));
      assert.deepEqual(await counts(id), before);
      assert.equal(await baseline(id), undefined);
    }
  });

  await t.test("large committed snapshots reconcile and oversized snapshots leave stored state untouched", async () => {
    const id = await board(false);
    const snapshot = await yjsRepository.loadSnapshot(pool, id);
    const doc = new Y.Doc();
    let evidence;
    try {
      Y.applyUpdate(doc, snapshot.stateUpdate);
      addThread(doc, "Large");
      const messages = doc.getMap("commentThreads").get("Large").get("messages");
      messages.set("Large", { ...messages.get("Large"), body: "a".repeat(2 * 1024 * 1024) });
      await persistence.saveYjsSnapshot(id, {
        expectedRevision: Number(snapshot.revision), throughUpdateSeq: 0,
        stateUpdate: Y.encodeStateAsUpdate(doc), stateVector: Y.encodeStateVector(doc),
      }, actor);
      evidence = await fixtureEvidence(id);
    } finally { doc.destroy(); }
    assert.equal((await persistence.reconcileHistoricalComments(id, { evidence })).missing, 1);
    await query("UPDATE board_yjs_snapshots SET state_update = REPEAT('x', 8388609) WHERE board_id = ?", [id]);
    const before = await counts(id);
    await assert.rejects(persistence.reconcileHistoricalComments(id, { apply: true, evidence }), {code: "HISTORY_RESOURCE_LIMIT"});
    assert.deepEqual(await counts(id), before);
    assert.equal(await baseline(id), undefined);
    assert.equal(Number((await query("SELECT OCTET_LENGTH(state_update) AS size FROM board_yjs_snapshots WHERE board_id = ?", [id]))[0].size), 8388609);
  });

  await t.test("maintenance CLI has an explicit write gate and returns machine-readable reports", async () => {
    const id = await board(false);
    const command = (...args) => promisify(execFile)(process.execPath, [
      fileURLToPath(new URL("../scripts/backfillComments.js", import.meta.url)), ...args,
    ], { env: { PATH: process.env.PATH, MYSQL_HOST: "127.0.0.1", MYSQL_PORT: String(port),
      MYSQL_DATABASE: "overdrive", MYSQL_USER: "probe", MYSQL_PASSWORD: password } });
    const dir = await mkdtemp(join(tmpdir(), "comment-evidence-fixture-"));
    const file = join(dir, "evidence.json");
    try {
      await writeFile(file, JSON.stringify({version: 1, boards: [await fixtureEvidence(id)]}));
      await assert.rejects(command("--board", id, "--apply"), { code: 2 });
      await assert.rejects(command("--board", id, "--apply", "--writers-stopped"), error =>
        error.code === 1 && JSON.parse(error.stdout).boards[0].code === "HISTORY_EVIDENCE_REQUIRED");
      assert.equal(JSON.parse((await command("--board", id, "--evidence", file)).stdout).boards[0].status, "ready");
      assert.equal(await baseline(id), undefined);
      const another = await board(false);
      await writeFile(file, JSON.stringify({version: 1, boards: await Promise.all([id, another].map(fixtureEvidence))}));
      const batch = await command("--all", "--apply", "--writers-stopped", "--evidence", file).catch(error => {
        assert.equal(error.code, 1);
        return error;
      });
      const report = JSON.parse(batch.stdout);
      for (const boardId of [id, another]) {
        assert.equal(report.boards.find(row => row.boardId === boardId).status, "activated");
      }
      assert.doesNotMatch(JSON.stringify(report), new RegExp(password));
      assert.equal(JSON.parse((await command("--board", id)).stdout).boards[0].status, "reconciled");
      const concurrent = await board(false);
      await writeFile(file, JSON.stringify({version: 1, boards: [await fixtureEvidence(concurrent)]}));
      const results = await Promise.all(Array.from({ length: 2 }, () =>
        command("--board", concurrent, "--apply", "--writers-stopped", "--evidence", file)));
      assert.deepEqual(results.map(result => JSON.parse(result.stdout).boards[0].status).sort(),
        ["activated", "reconciled"]);
    } finally { await rm(dir, { recursive: true, force: true }); }

  });

  await t.test("CLI SIGKILL rolls back and unconfirmable COMMIT is reported separately", async () => {
    const dir = await mkdtemp(join(tmpdir(), "comment-cli-fault-"));
    const manifest = join(dir, "manifest.json");
    const fault = join(dir, "fault.mjs");
    const mysqlUrl = import.meta.resolve("mysql2/promise");
    const cli = new URL("../scripts/backfillComments.js", import.meta.url).pathname;
    const env = { PATH: process.env.PATH, MYSQL_HOST: "127.0.0.1", MYSQL_PORT: String(port),
      MYSQL_DATABASE: "overdrive", MYSQL_USER: "probe", MYSQL_PASSWORD: password };
    try {
      await writeFile(fault, `
        import mysql from ${JSON.stringify(mysqlUrl)};
        const create = mysql.createPool;
        mysql.createPool = (...args) => {
          const pool = create(...args);
          const get = pool.getConnection.bind(pool);
          let lost = false;
          pool.getConnection = async () => {
            if (lost) throw Object.assign(new Error("synthetic disconnect"), {code:"ECONNRESET"});
            const connection = await get();
            const commit = connection.commit.bind(connection);
            connection.commit = async () => {
              if (process.env.FAULT_MODE === "kill") {
                console.error("FAULT_BEFORE_COMMIT");
                await new Promise(resolve => setTimeout(resolve, 30000));
                return commit();
              }
              await commit();
              lost = true;
              connection.destroy();
              throw Object.assign(new Error("COMMIT response lost"), {code:"ECONNRESET"});
            };
            return connection;
          };
          return pool;
        };
      `);
      for (const mode of ["kill", "unknown"]) {
        const id = await board(false);
        const writer = await client(id);
        addThread(writer.doc, "FaultComment");
        await confirm(writer, 898);
        await writeFile(manifest, JSON.stringify({ version: 1, boards: [await fixtureEvidence(id)] }));
        const args = [cli, "--board", id, "--evidence", manifest, "--apply", "--writers-stopped"];
        const child = spawn(process.execPath, ["--import", fault, ...args], { env: {...env, FAULT_MODE: mode} });
        let stdout = "", stderr = "";
        child.stdout.on("data", chunk => stdout += chunk);
        child.stderr.on("data", chunk => stderr += chunk);
        const ended = once(child, "close");
        if (mode === "kill") {
          try { await until(() => stderr.includes("FAULT_BEFORE_COMMIT"), "CLI reached COMMIT boundary"); }
          finally { child.kill("SIGKILL"); }
          assert.equal((await ended)[1], "SIGKILL");
          await until(async () => !(await baseline(id)) && (await rows(id)).length === 0, "killed transaction has no partial state");
        } else {
          assert.equal((await ended)[0], 2);
          const report = JSON.parse(stdout);
          assert.equal(report.boards[0].status, "commit-unknown");
          assert.equal(report.summary.lastReportedBoardId, id);
          assert.ok(await baseline(id));
          assert.equal((await rows(id)).length, 1);
        }
        const { stdout: retried } = await promisify(execFile)(process.execPath, args, { env });
        assert.equal(JSON.parse(retried).boards[0].status, mode === "kill" ? "activated" : "reconciled");
        assert.equal((await rows(id)).length, 1);
      }
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  await t.test("isolated historical datasets of 100, 1000 and 10000 rows reconcile", async () => {
    let measuredTotalMs = 0;
    for (const size of [100, 1000, 10000]) {
      const id = await board(false);
      const doc = new Y.Doc();
      try {
        const snapshot = await yjsRepository.loadSnapshot(pool, id);
        Y.applyUpdate(doc, snapshot.stateUpdate);
        await repository.transaction(async connection => {
          await repository.lockBoard(connection, id);
          for (let n = 0; n < size / 2; n++) {
            const vector = Y.encodeStateVector(doc);
            const root = `Root-${n}`;
            const reply = `Reply-${n}`;
            doc.transact(() => {
              addThread(doc, root, { ...guestAuthor, ...(n % 25 === 0 && { avatar: "a".repeat(4096) }) });
              const thread = doc.getMap("commentThreads").get(root);
              thread.set("resolved", n % 2 === 0);
              const deleted = n % 4 === 0;
              const messages = thread.get("messages");
              if (deleted) {
                thread.get("deletions").set(root, true);
                messages.set(root, { ...messages.get(root), body: "" });
                thread.get("deletions").set(reply, true);
              }
              messages.set(reply, { id: reply, author: guestAuthor,
                body: deleted ? "" : "reply".repeat(n % 25 === 0 ? 1000 : 1), createdAt: n + 2 });
            });
            await yjsRepository.appendUpdate(connection, id, Y.encodeStateAsUpdate(doc, vector));
          }
        });
        const evidence = await fixtureEvidence(id);
        const start = performance.now();
        const resultPromise = persistence.reconcileHistoricalComments(id, { apply: true, evidence });
        const otherBoardStart = performance.now();
        const healthy = await board();
        const otherBoardMs = performance.now() - otherBoardStart;
        const result = await resultPromise;
        assert.equal(result.metrics.projectedRows, size);
        assert.equal(result.metrics.journalRows, size / 2);
        const applyMs = performance.now() - start;
        const recheckStart = performance.now();
        const rechecked = await persistence.reconcileHistoricalComments(id);
        assert.equal(rechecked.status, "reconciled");
        const recheckMs = performance.now() - recheckStart;
        assert.equal((await persistence.commentRepository.countComments(pool, id)).rows, size);
        assert.ok(await baseline(healthy));
        const elapsedMs = performance.now() - start;
        measuredTotalMs += elapsedMs;
        console.info("BACKFILL_MEASUREMENT", JSON.stringify({
          rows: size, version: identity.version, node: process.version, elapsedMs, applyMs, recheckMs, recheckLockHeldMs: rechecked.metrics.lockHeldMs, otherBoardMs,
          peakRssKiB: process.resourceUsage().maxRSS, ...result.metrics,
        }));
      } finally { doc.destroy(); }
    }
    console.info("BACKFILL_TOTAL_MS", measuredTotalMs);
  });

  for (const damage of ["root-tail", "reply", "edit", "delete", "resolve", "field", "malformed", "missing", "extra"]) {
    await t.test(`recovery rejects ${damage} divergence without changing either source`, async () => {
      const id = await board();
      const writer = await client(id);
      addThread(writer.doc, "Root");
      await confirm(writer, 201);
      if (["reply", "edit", "delete", "resolve"].includes(damage)) {
        changeThread(writer.doc, damage);
        await confirm(writer, 202);
      }
      if (damage === "field") await query("UPDATE comments SET point_x = 111 WHERE board_id = ?", [id]);
      else if (damage === "malformed") await query("UPDATE comments SET body = '' WHERE board_id = ?", [id]);
      else if (damage === "missing") await query("DELETE FROM comments WHERE board_id = ?", [id]);
      else if (damage === "extra") {
        await query("INSERT INTO comments (board_id, comment_id, thread_id, author_id, author_name, body, point_x, point_y, resolved, created_at_ms) VALUES (?, 'Extra', 'Extra', 'guest:extra', 'Extra', 'diff', 0, 0, 0, 1)", [id]);
      } else {
        await query("DELETE FROM board_yjs_updates WHERE board_id = ? ORDER BY update_seq DESC LIMIT 1", [id]);
      }
      await stop();
      await start();
      const before = await counts(id);
      const durableBytes = async () => Promise.all([
        query("SELECT revision, through_update_seq, state_update, state_vector FROM board_yjs_snapshots WHERE board_id = ?", [id]),
        query("SELECT update_seq, update_hash, update_data FROM board_yjs_updates WHERE board_id = ? ORDER BY update_seq", [id]),
      ]);
      const historyBefore = await durableBytes();
      if (["edit", "delete", "resolve", "field", "malformed"].includes(damage)) assert.equal(before.comments.length, 1);
      await assert.rejects(persistence.loadYjsRecovery(id, actor, { afterUpdateSeq: 1, limit: 1 }), { code: "YJS_RECOVERY_CONFLICT" });
      const rejected = new WebSocket(`ws://127.0.0.1:${server.address().port}/collab/overdrive-${id}`, {
        headers: { origin, cookie: ownerCookie },
      });
      const [code] = await once(rejected, "close");
      assert.equal(code, 4409);
      assert.deepEqual(await counts(id), before);
      assert.deepEqual(await durableBytes(), historyBefore);
      if (damage === "root-tail") {
        const healthy = await board();
        const peer = await client(healthy);
        addThread(peer.doc, "Healthy");
        await confirm(peer, 203);
        assert.equal((await rows(healthy)).length, 1);
      }
    });
  }

  await t.test("recovery keeps complete tombstones, ignores server membership and propagates SQL lookup errors", async () => {
    const id = await board();
    const writer = await client(id);
    addThread(writer.doc, "Root");
    changeThread(writer.doc, "reply");
    await confirm(writer, 204);
    changeThread(writer.doc, "delete");
    await confirm(writer, 205);
    // SET NULL has the same observable state when the verified account is deleted.
    await query("UPDATE comments SET user_account_id = NULL WHERE board_id = ?", [id]);
    await stop();
    await start();
    const recovered = await client(id);
    assert.deepEqual(projectComments(id, recovered.doc), await rows(id));
    assert.equal((await rows(id)).filter(row => row.is_deleted === 1).length, 2);

    const original = persistence.commentRepository.listComments;
    persistence.commentRepository.listComments = (connection, ...args) => {
      if (args[0] === id) return connection.execute("SELECT 1 FROM non_existing_comment_recovery_fixture");
      return original.call(persistence.commentRepository, connection, ...args);
    };
    try {
      await assert.rejects(persistence.loadCollaborationState(id, actor), { code: "ER_NO_SUCH_TABLE" });
      await assert.rejects(persistence.loadYjsRecovery(id, actor), { code: "ER_NO_SUCH_TABLE" });
    } finally { persistence.commentRepository.listComments = original; }
  });

  await t.test("recovery and a parallel comment write share the same board lock", async () => {
    const id = await board();
    const writer = await client(id);
    addThread(writer.doc, "Root");
    await confirm(writer, 206);
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const writeEntered = Promise.withResolvers();
    const read = persistence.commentRepository.listComments;
    const lock = repository.lockBoard;
    let verifying = false;
    persistence.commentRepository.listComments = async function (connection, boardId, ...args) {
      if (boardId === id) {
        entered.resolve();
        await release.promise;
      }
      return read.call(this, connection, boardId, ...args);
    };
    repository.lockBoard = function (connection, boardId) {
      if (verifying && boardId === id) writeEntered.resolve();
      return lock.call(this, connection, boardId);
    };
    const recovery = persistence.loadCollaborationState(id, actor);
    recovery.catch(entered.reject);
    try {
      await entered.promise;
      verifying = true;
      changeThread(writer.doc, "reply");
      sendConfirmation(writer, 207);
      await writeEntered.promise;
      const [before] = await query("SELECT COUNT(*) AS total FROM comments WHERE board_id = ?", [id]);
      assert.equal(Number(before.total), 1);
      assert.deepEqual(writer.receipts.filter(receipt => receipt.id === 207), []);
    } finally {
      release.resolve();
      persistence.commentRepository.listComments = read;
      repository.lockBoard = lock;
    }
    const recovered = await recovery;
    assert.equal(recovered.updates.length, 1);
    await until(() => writer.receipts.some(receipt => receipt.id === 207), "parallel update confirmed");
    assert.equal((await rows(id)).length, 2);
  });

  await t.test("open rooms keep writing after renames, including concurrent guest writes and a failed rename", async () => {
    for (const ready of [true, false]) {
      const id = await board(ready);
      const writer = await client(id);
      const visitor = await client(id, guestCookie);
      await persistence.renameBoard(id, "first rename", actor);
      addThread(writer.doc, "Root");
      await confirm(writer, 208);
      await until(() => visitor.doc.getMap("commentThreads").has("Root"), "visitor receives root");
      const renamedUnderLock = Promise.withResolvers();
      const letRenameCommit = Promise.withResolvers();
      const writeReachedLock = Promise.withResolvers();
      const rename = repository.renameBoard;
      const lock = repository.lockBoard;
      let renameHoldingLock = false;
      repository.renameBoard = async function (...args) {
        const result = await rename.apply(this, args);
        renameHoldingLock = true;
        renamedUnderLock.resolve();
        await letRenameCommit.promise;
        return result;
      };
      repository.lockBoard = function (connection, boardId) {
        if (renameHoldingLock && boardId === id) writeReachedLock.resolve();
        return lock.call(this, connection, boardId);
      };
      const renamed = persistence.renameBoard(id, "guest race", actor);
      renamed.catch(renamedUnderLock.reject);
      try {
        await renamedUnderLock.promise;
        addThread(visitor.doc, "Guest", guestAuthor);
        sendConfirmation(visitor, 209);
        await writeReachedLock.promise;
        assert.equal(visitor.receipts.some(receipt => receipt.id === 209), false);
      } finally {
        letRenameCommit.resolve();
        repository.renameBoard = rename;
        repository.lockBoard = lock;
      }
      await renamed;
      await until(() => visitor.receipts.some(receipt => receipt.id === 209), "guest write after rename commits");
      await until(() => writer.doc.getMap("commentThreads").has("Guest"), "owner receives guest comment");

      for (const [index, action] of ["reply", "edit", "resolve", "delete"].entries()) {
        await persistence.renameBoard(id, `rename ${action}`, actor);
        changeThread(writer.doc, action);
        await confirm(writer, 210 + index);
      }
      await pool.query("CREATE TRIGGER p1_rename_failure BEFORE UPDATE ON boards FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test rename failure'");
      try {
        await assert.rejects(persistence.renameBoard(id, "failed", actor), /test rename failure/);
      } finally { await pool.query("DROP TRIGGER p1_rename_failure"); }
      await persistence.renameBoard(id, "success after fault", actor);
      addNote(writer.doc, "Moved");
      await confirm(writer, 214);
      await persistence.renameBoard(id, "before move", actor);
      writer.doc.getMap("nodes").get("Moved").set("x", 50);
      await confirm(writer, 215);
      assert.deepEqual(writer.closed, []);
      assert.deepEqual(visitor.closed, []);
      const stored = await rows(id);
      if (ready) {
        const difference = compareCommentRows(id, projectComments(id, writer.doc), stored, { includeMembership: false });
        assert.equal(difference.unchanged.length, 3);
        assert.equal(difference.extra.length + difference.missing.length + difference.different.length, 0);
      } else assert.deepEqual(stored, []);
    }
  });

  await t.test("independent API process can rename safely, but its committed collaboration invalidates a stale room", async () => {
    const id = await board();
    const first = await client(id);
    const reservation = http.createServer().listen(0, "127.0.0.1");
    await once(reservation, "listening");
    const apiPort = reservation.address().port;
    await new Promise(resolve => reservation.close(resolve));
    const api = spawn(process.execPath, [fileURLToPath(new URL("../src/server.js", import.meta.url))], {
      env: { PATH: process.env.PATH, PORT: String(apiPort), API_BIND_HOST: "127.0.0.1", API_CORS_ORIGIN: origin,
        MYSQL_HOST: "127.0.0.1", MYSQL_PORT: String(port), MYSQL_DATABASE: "overdrive", MYSQL_USER: "probe", MYSQL_PASSWORD: password },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stopped = once(api, "exit");
    let output = "";
    api.stdout.on("data", chunk => { output += chunk; });
    api.stderr.on("data", chunk => { output += chunk; });
    const endpoint = `http://127.0.0.1:${apiPort}/api/boards/${id}`;
    const request = (method, body) => fetch(endpoint, {
      method, headers: { cookie: ownerCookie, origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    try {
      await until(() => api.exitCode !== null || output.includes("API listening"), "second API startup");
      assert.equal(api.exitCode, null, output);
      assert.equal((await request("PATCH", { name: "renamed from another process" })).status, 200);
      addThread(first.doc, "AfterRename");
      await confirm(first, 216);

      const [renamed, saved] = await Promise.all([
        request("PATCH", { name: "rename and HTTP graph save" }),
        request("PUT", {
          graph: {
            nodes: [
              { id: "Http", type: "stickyNote", position: { x: 1, y: 2 }, data: { label: "HTTP" } },
              { id: "Annotation", type: "stickyNote", position: { x: 160, y: 60 }, data: { label: "Annotation" } },
            ],
            edges: [{ id: "ToolEdge", type: "arrow", source: "Http", target: "Annotation", sourceHandle: "out-bottom", targetHandle: "in-top" }],
            groups: [{ id: "ToolGroup", name: "Expanded", nodeIds: ["Http", "Annotation"], edgeIds: ["ToolEdge"] }],
          },
          moduleRevisions: { canvas: 2, workflow: 2 },
        }),
      ]);
      assert.equal(renamed.status, 200);
      assert.equal(saved.status, 200);
      const second = await client(id, ownerCookie, { socketPort: apiPort });
      addThread(second.doc, "OtherProcess");
      await confirm(second, 217);
      addThread(first.doc, "Stale");
      await until(() => first.closed.includes(1012), "stale room requires reload");
      assert.deepEqual((await rows(id)).map(row => row.comment_id), ["AfterRename", "OtherProcess"]);
      assert.ok(second.doc.getMap("nodes").has("Http"));
      const reloaded = await client(id);
      assert.equal(JSON.parse(reloaded.doc.getMap("edges").get("ToolEdge")).sourceHandle, "out-bottom");
      assert.deepEqual(JSON.parse(reloaded.doc.getMap("templateGroups").get("ToolGroup")).nodeIds, ["Http", "Annotation"]);
      for (const kind of ["comment", "graph"]) {
        const isolated = await board();
        const stale = await client(isolated);
        const fresh = await client(isolated, ownerCookie, { socketPort: apiPort });
        if (kind === "comment") addThread(fresh.doc, "CrossProcess");
        else addNote(fresh.doc, "CrossProcess");
        await confirm(fresh, 830);
        const readDurable = async () => ({
          rows: await counts(isolated),
          snapshot: await query("SELECT * FROM board_yjs_snapshots WHERE board_id = ?", [isolated]),
          workflow: await query("SELECT revision, graph_json FROM workflows WHERE board_id = ?", [isolated]),
          journal: await query("SELECT * FROM board_yjs_updates WHERE board_id = ? ORDER BY update_seq", [isolated]),
          state: await baseline(isolated),
        });
        const before = await readDurable();
        addThread(stale.doc, "Rejected");
        await until(() => stale.closed.includes(1012), `stale room after pure ${kind}`);
        assert.deepEqual(await readDurable(), before);
      }
      const legacy = await board(false);
      const waiting = await client(legacy, ownerCookie, { socketPort: apiPort });
      addThread(waiting.doc, "BeforeCutover");
      await confirm(waiting, 831);
      const evidence = await fixtureEvidence(legacy);
      const entered = Promise.withResolvers();
      const released = Promise.withResolvers();
      const read = persistence.commentRepository.listComments;
      persistence.commentRepository.listComments = async function (connection, boardId, ...options) {
        if (boardId === legacy) {
          entered.resolve();
          await released.promise;
        }
        return read.call(this, connection, boardId, ...options);
      };
      const maintenance = persistence.reconcileHistoricalComments(legacy, { apply: true, evidence });
      maintenance.catch(entered.reject);
      try {
        await entered.promise;
        addThread(waiting.doc, "DuringCutover");
        sendConfirmation(waiting, 832);
        // Wait for the independent API server to reach the actual InnoDB row lock.
        await until(async () => {
          const pending = await query("SHOW FULL PROCESSLIST");
          return pending.some(thread => thread.Info?.includes("deleted_at IS NULL FOR UPDATE"));
        }, "independent API is waiting on the board lock");
        assert.deepEqual((await read.call(persistence.commentRepository, pool, legacy)).items, []);
        assert.equal(waiting.receipts.some(receipt => receipt.id === 832), false);
      } finally {
        released.resolve();
        persistence.commentRepository.listComments = read;
      }
      assert.equal((await maintenance).status, "activated");
      await until(() => waiting.receipts.some(receipt => receipt.id === 832), "post-cutover persisted receipt");
      const cutover = await rows(legacy);
      assert.equal(cutover.find(row => row.comment_id === "BeforeCutover").user_account_id, null);
      assert.equal(cutover.find(row => row.comment_id === "DuringCutover").user_account_id, owner);

      const waitForOtherLock = boardId => until(async () => (await query("SHOW FULL PROCESSLIST")).some(
        row => row.Info?.includes(boardId) && row.Info.includes("deleted_at IS NULL FOR UPDATE")),
      "independent process reaches the board lock");
      async function whileHolding(holder, method, run, concurrent) {
        const entered = Promise.withResolvers(), release = Promise.withResolvers();
        const original = holder[method];
        holder[method] = async function (...args) {
          entered.resolve();
          await release.promise;
          return original.apply(this, args);
        };
        const work = run();
        work.catch(entered.reject);
        try {
          await entered.promise;
          await concurrent();
        } finally {
          holder[method] = original;
          release.resolve();
        }
        return work;
      }
      const compactable = await board();
      const prior = await client(compactable, ownerCookie, { socketPort: apiPort });
      const vector = Y.encodeStateVector(prior.doc);
      addThread(prior.doc, "BeforeCompact");
      const oldUpdate = Y.encodeStateAsUpdate(prior.doc, vector);
      await confirm(prior, 833);
      const base = await yjsRepository.loadSnapshot(pool, compactable);
      const beforeCompact = await counts(compactable);
      const through = Number(beforeCompact.journal.at(-1).update_seq);
      await whileHolding(yjsRepository, "saveSnapshot", () => persistence.saveYjsSnapshot(compactable, {
        stateUpdate: Y.encodeStateAsUpdate(prior.doc), stateVector: Y.encodeStateVector(prior.doc),
        throughUpdateSeq: through, expectedRevision: Number(base.revision),
      }, actor), async () => {
        addThread(prior.doc, "DuringCompact");
        sendConfirmation(prior, 834);
        await waitForOtherLock(compactable);
        assert.deepEqual(await counts(compactable), beforeCompact);
      });
      await until(() => prior.receipts.some(receipt => receipt.id === 834), "write survives snapshot lock");
      assert.equal(Number((await yjsRepository.loadSnapshot(pool, compactable)).throughUpdateSeq), through);
      await query("DELETE FROM board_yjs_updates WHERE board_id = ? AND update_seq <= ?", [compactable, through]);
      const cleaned = await counts(compactable);
      sendUpdate(prior.provider, oldUpdate);
      await confirm(prior, 835);
      assert.deepEqual(await counts(compactable), cleaned);

      const restored = await whileHolding(persistence.commentRepository, "listComments",
        () => persistence.loadCollaborationState(compactable, actor), async () => {
          addThread(prior.doc, "DuringRecovery");
          sendConfirmation(prior, 836);
          await waitForOtherLock(compactable);
          assert.equal((await persistence.commentRepository.countComments(pool, compactable)).rows, cleaned.comments.length);
          assert.equal((await query("SELECT COUNT(*) AS n FROM board_yjs_updates WHERE board_id = ?", [compactable]))[0].n, cleaned.journal.length);
        });
      await until(() => prior.receipts.some(receipt => receipt.id === 836), "write survives recovery lock");
      assert.equal(restored.updates.length, 1);
      assert.equal((await rows(compactable)).length, 3);

      for (const operation of ["graph", "snapshot", "recover", "rename", "delete"]) {
        const target = await board(false);
        const trusted = await fixtureEvidence(target);
        const before = await yjsRepository.loadSnapshot(pool, target);
        const url = `http://127.0.0.1:${apiPort}/api/boards/${target}`;
        let other;
        await whileHolding(persistence.commentRepository, "listComments",
          () => persistence.reconcileHistoricalComments(target, {apply:true, evidence:trusted}), async () => {
            if (operation === "recover") {
              other = client(target, ownerCookie, { socketPort: apiPort });
            } else if (operation === "snapshot") {
              other = promisify(execFile)(process.execPath, ["--input-type=module", "-e", `
                import mysql from "mysql2/promise";
                import { createBoardPersistenceService } from "./apps/api/src/boardModules/index.js";
                import { createMysqlPoolOptions } from "./apps/api/src/mysqlConfig.js";
                const pool = mysql.createPool(createMysqlPoolOptions());
                try {
                  const service = createBoardPersistenceService(pool);
                  const snap = JSON.parse(process.argv[1]);
                  await service.saveYjsSnapshot(snap.id, {
                    expectedRevision: snap.revision, throughUpdateSeq: snap.seq,
                    stateUpdate: Buffer.from(snap.update,"base64"), stateVector: Buffer.from(snap.vector,"base64"),
                  }, {userId: snap.owner, authorizeBoard: async () => true});
                } finally { await pool.end(); }
              `, JSON.stringify({id:target, owner, revision:Number(before.revision), seq:0,
                update:before.stateUpdate.toString("base64"), vector:before.stateVector.toString("base64")})], {
                cwd: fileURLToPath(new URL("../../../", import.meta.url)),
                env: { PATH: process.env.PATH, MYSQL_HOST:"127.0.0.1", MYSQL_PORT:String(port),
                  MYSQL_DATABASE:"overdrive", MYSQL_USER:"probe", MYSQL_PASSWORD:password },
              });
            } else {
              other = fetch(url, {
                method: {graph:"PUT",rename:"PATCH",delete:"DELETE"}[operation],
                headers: {cookie:ownerCookie,origin,"content-type":"application/json"},
                body: operation === "delete" ? undefined : JSON.stringify(operation === "rename" ?
                  {name:"after backfill"} : {graph:{nodes:[{id:"CutoverGraph",type:"stickyNote",
                    position:{x:0,y:0},data:{ label:"after backfill" }}],edges:[],groups:[]},
                  moduleRevisions:{canvas:1,workflow:1}}),
              });
            }
            other.catch(() => {});
            await waitForOtherLock(target);
            assert.equal(await baseline(target), undefined);
          });
        const result = await other;
        if (["graph","rename","delete"].includes(operation)) assert.equal(result.status, 200, operation);
        assert.ok(await baseline(target), operation);
      }



    } finally {
      api.kill("SIGTERM");
      await stopped;
    }
  });

  await t.test("member and visitor collaboration, tombstones, board isolation and reload", async () => {
    const id = await board();
    const isolated = await board();
    const fixed = await baseline(id);
    assert.equal(Number(fixed.board_revision), 3);
    assert.equal(Number(fixed.through_update_seq), 0);
    await assert.rejects(persistence.appendYjsUpdate(id, new Uint8Array([1]), actor), { code: "COLLABORATIVE_WRITE_REQUIRED" });
    const ownerClient = await client(id);
    const guestClient = await client(id, guestCookie);
    const otherClient = await client(isolated);
    const before = reads;
    addNote(ownerClient.doc, "only-graph");
    await until(() => guestClient.doc.getMap("nodes").has("only-graph"), "graph broadcast");
    assert.ok(reads > before);
    assert.deepEqual(await rows(id), []);

    ownerClient.doc.transact(() => { addNote(ownerClient.doc, "mixed"); addThread(ownerClient.doc, "Root"); });
    addThread(guestClient.doc, "Guest", guestAuthor);
    addThread(otherClient.doc, "Root");
    await until(() => guestClient.doc.getMap("commentThreads").has("Root") &&
      ownerClient.doc.getMap("commentThreads").has("Guest") && guestClient.doc.getMap("nodes").has("mixed"), "mixed commit and concurrent comments");
    await until(async () => (await rows(isolated)).length === 1, "independent board");
    assert.equal((await rows(isolated))[0].comment_id, "Root");

    function reply(doc, id, author) {
      doc.getMap("commentThreads").get("Root").get("messages").set(id, { id, author, body: id, createdAt: 2 });
    }
    reply(ownerClient.doc, "OwnerReply", ownerAuthor);
    reply(guestClient.doc, "GuestReply", guestAuthor);
    await until(async () => (await rows(id)).length === 4, "concurrent replies");
    const initial = await rows(id);
    assert.equal(initial.find(row => row.comment_id === "OwnerReply").user_account_id, owner);
    assert.equal(initial.find(row => row.comment_id === "GuestReply").user_account_id, null);
    assert.equal(initial.find(row => row.comment_id === "Guest").user_account_id, null);

    const root = ownerClient.doc.getMap("commentThreads").get("Root");
    const messages = root.get("messages");
    const edited = { ...messages.get("Root"), body: "edited", editedAt: 3 };
    let edit;
    ownerClient.doc.once("update", value => { edit = value; });
    messages.set("Root", edited);
    await until(() => guestClient.doc.getMap("commentThreads").get("Root").get("messages").get("Root").body === "edited", "edit");
    let resolution;
    ownerClient.doc.once("update", value => { resolution = value; });
    root.set("resolved", true);
    await until(async () => (await rows(id)).find(row => row.comment_id === "Root").resolved === 1, "resolve");
    root.set("resolved", false);
    await until(async () => (await rows(id)).find(row => row.comment_id === "Root").resolved === 0, "reopen");
    const reopened = await counts(id);
    sendUpdate(ownerClient.provider, resolution);
    await confirm(ownerClient, 122);
    assert.deepEqual(await counts(id), reopened);
    ownerClient.doc.transact(() => {
      for (const key of ["Root", "OwnerReply"]) {
        root.get("deletions").set(key, true);
        messages.set(key, { ...messages.get(key), body: "" });
      }
    });
    await until(() => guestClient.doc.getMap("commentThreads").get("Root").get("deletions").has("Root"), "root tombstone");
    assert.equal((await rows(id)).find(row => row.comment_id === "GuestReply").body, "GuestReply");
    const guestRoot = guestClient.doc.getMap("commentThreads").get("Root");
    guestClient.doc.transact(() => {
      guestRoot.get("deletions").set("GuestReply", true);
      const threadMessages = guestRoot.get("messages");
      threadMessages.set("GuestReply", { ...threadMessages.get("GuestReply"), body: "" });
    });
    await until(async () => (await rows(id)).filter(row => row.thread_id === "Root").every(row => row.is_deleted === 1), "all comments tombstoned");

    const saved = await counts(id);
    sendUpdate(ownerClient.provider, edit);
    await confirm(ownerClient, 123);
    assert.deepEqual(await counts(id), saved);
    assert.equal(saved.comments.find(row => row.comment_id === "Root").user_account_id, owner);
    assert.ok(saved.comments.filter(row => row.thread_id === "Root").every(row => row.body === ""));
    const tail = Number(saved.journal.at(-1).update_seq);
    assert.equal(await persistence.saveYjsSnapshot(id, {
      stateUpdate: Y.encodeStateAsUpdate(ownerClient.doc), stateVector: Y.encodeStateVector(ownerClient.doc),
      expectedRevision: 1, throughUpdateSeq: tail,
    }, actor), 2);
    await stop();
    persistence = service();
    await start();
    const rejoined = await client(id);
    const matched = compareCommentRows(id, projectComments(id, rejoined.doc), await rows(id), { includeMembership: false });
    assert.equal(matched.unchanged.length, 4);
    assert.deepEqual([matched.missing, matched.different, matched.extra], [[], [], []]);
    addThread(rejoined.doc, "Restart");
    await until(async () => (await rows(id)).length === 5, "database readiness survives service restart");
    assert.deepEqual(await baseline(id), fixed);
  });

  await t.test("unprepared boards remain Yjs-only despite empty comments and client settings", async () => {
    const id = await board(false);
    const visitor = await client(id);
    addThread(visitor.doc, "History");
    await confirm(visitor, 124);
    assert.deepEqual(await rows(id), []);
    assert.equal((await counts(id)).journal.length, 1);
  });

  await t.test("activation insert failure rolls back initial board, modules and snapshot", async () => {
    const total = async () => (await query(`SELECT
      (SELECT COUNT(*) FROM boards) AS boards, (SELECT COUNT(*) FROM board_modules) AS modules,
      (SELECT COUNT(*) FROM workflows) AS workflows, (SELECT COUNT(*) FROM board_yjs_snapshots) AS snapshots,
      (SELECT COUNT(*) FROM board_comment_projection_state) AS baselines`, []))[0];
    const before = await total();
    await pool.query("CREATE TRIGGER test_activation_failure BEFORE INSERT ON board_comment_projection_state FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test activation failure'");
    try {
      const seeded = { ...graph, nodes: [{ id: "seed", type: "stickyNote", position: { x: 0, y: 0 }, data: {} }] };
      for (const initialGraph of [graph, seeded]) {
        await assert.rejects(persistence.createReactFlowBoard({ name: "Rollback", graph: initialGraph }, actor), /test activation failure/);
        assert.deepEqual(await total(), before);
      }
    } finally { await pool.query("DROP TRIGGER test_activation_failure"); }
  });

  await t.test("a preloaded room reads activation again on its next comment write", async () => {
    const id = await board(false);
    const activeRoom = await client(id);
    assert.equal(await baseline(id), undefined);
    await prepare(id);
    addThread(activeRoom.doc, "AfterActivation");
    await confirm(activeRoom, 125);
    assert.equal((await rows(id))[0].comment_id, "AfterActivation");
  });

  await t.test("a new seeded board activates from verified state, independently of client metadata", async () => {
    const { boardId } = await persistence.createReactFlowBoard({
      name: "Seeded", metadata: { commentsReady: false, board_revision: 99, through_update_seq: 99 },
      graph: { ...graph, nodes: [{ id: "seed", type: "stickyNote", position: { x: 0, y: 0 }, data: {} }] },
    }, actor);
    const state = await baseline(boardId);
    assert.equal(Number(state.board_revision), 3);
    assert.equal(Number(state.through_update_seq), 0);
    assert.equal((await persistence.loadReactFlowBoardGraph(boardId, actor)).graph.nodes[0].data.label, "");
    assert.deepEqual(await rows(boardId), []);
  });

  await t.test("new board uses its own zero Journal baseline after other boards write", async () => {
    const id = await board();
    const state = await baseline(id);
    assert.equal(Number(state.through_update_seq), 0);
    assert.ok((await query("SELECT MAX(update_seq) AS seq FROM board_yjs_updates", []))[0].seq > 0);
    const doc = new Y.Doc();
    try {
      addThread(doc, "NotDurable");
      await assert.rejects(persistence.saveYjsSnapshot(id, {
        stateUpdate: Y.encodeStateAsUpdate(doc), stateVector: Y.encodeStateVector(doc),
        expectedRevision: 1, throughUpdateSeq: 0,
      }, actor), { code: "YJS_RECOVERY_CONFLICT" });
      assert.deepEqual(await rows(id), []);
    } finally { doc.destroy(); }
  });

  await t.test("mixed rejected updates persist locally, are rejected on manual reconnect, and can be left behind with a clean document", async () => {
    const id = await board();
    const peer = await client(id);
    const tainted = await client(id, guestCookie, { defaultReconnect: true });
    const before = await counts(id);
    tainted.provider.disconnect();
    tainted.doc.transact(() => {
      addNote(tainted.doc, "offline-legal");
      addThread(tainted.doc, "forged-offline");
    });
    tainted.provider.connect();
    await until(() => tainted.closed.includes(4403), "mixed offline batch rejection");
    assert.equal(tainted.provider.shouldConnect, false);
    assert.deepEqual(await counts(id), before);
    assert.equal(tainted.doc.getMap("nodes").has("offline-legal"), true);
    assert.equal(tainted.doc.getMap("commentThreads").has("forged-offline"), true);
    assert.equal(peer.doc.getMap("nodes").has("offline-legal"), false);

    addNote(tainted.doc, "later-legal");
    tainted.provider.connect();
    await until(() => tainted.closed.filter(code => code === 4403).length === 2, "same dirty document rejected again");
    assert.equal(tainted.provider.shouldConnect, false);
    assert.deepEqual(await counts(id), before);

    const clean = await client(id, guestCookie);
    addNote(clean.doc, "fresh-legal");
    await until(() => peer.doc.getMap("nodes").has("fresh-legal"), "legal update from clean document");
    assert.equal(clean.doc.getMap("nodes").has("offline-legal"), false);
    assert.equal(clean.doc.getMap("nodes").has("later-legal"), false);
  });

  for (const fault of ["journal", "comments", "readiness", "forged", "duplicate-id", "revision"]) {
    await t.test(`mixed update with ${fault} failure has no partial writes or successful receipt`, async () => {
      const id = await board();
      const writer = await client(id);
      const observer = await client(id, guestCookie);
      let undo;
      if (fault === "journal" || fault === "comments") {
        const table = fault === "journal" ? "board_yjs_updates" : "comments";
        await pool.query(`CREATE TRIGGER test_stage3_failure BEFORE INSERT ON ${table} FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test write failure'`);
        undo = () => pool.query("DROP TRIGGER test_stage3_failure");
      } else if (fault === "readiness") {
        await pool.query("RENAME TABLE board_comment_projection_state TO board_comment_projection_state_unavailable");
        undo = () => pool.query("RENAME TABLE board_comment_projection_state_unavailable TO board_comment_projection_state");
      } else if (fault === "revision") {
        await query("UPDATE board_modules SET revision = revision + 1 WHERE board_id = ? AND module_type = 'canvas'", [id]);
      }
      try {
        const before = await counts(id);
        writer.doc.transact(() => {
          addNote(writer.doc, "not-durable");
          addThread(writer.doc, "Fault", fault === "forged" ? guestAuthor : ownerAuthor);
          if (fault === "duplicate-id") {
            addThread(writer.doc, "Other");
            writer.doc.getMap("commentThreads").get("Other").get("messages")
              .set("Fault", { id: "Fault", author: ownerAuthor, body: "duplicate", createdAt: 1 });
          }
        });
        sendConfirmation(writer, 126);
        await until(() => writer.closed.length > 0, "failure close");
        assert.deepEqual(writer.receipts, []);
        assert.equal(observer.doc.getMap("nodes").has("not-durable"), false);
        assert.equal(observer.doc.getMap("commentThreads").has("Fault"), false);
        assert.deepEqual(await counts(id), before);
      } finally { await undo?.(); }
    });
  }

  await t.test("a lost broadcast after commit recovers on reconnect without writing twice", async () => {
    const id = await board();
    const writer = await client(id);
    const broadcast = gateway.rooms.pipeline.broadcast;
    gateway.rooms.pipeline.broadcast = async payload => {
      if (payload.boardId === id) throw new Error("test interrupted broadcast");
      return broadcast(payload);
    };
    try {
      addThread(writer.doc, "Committed");
      await until(() => writer.closed.length > 0, "room invalidated after broadcast interruption");
      assert.deepEqual(writer.receipts, []);
      const saved = await counts(id);
      assert.equal(saved.journal.length, 1);
      assert.equal(saved.comments.length, 1);
      assert.equal(saved.comments[0].comment_id, "Committed");
      const rejoined = await client(id);
      assert.ok(rejoined.doc.getMap("commentThreads").has("Committed"));
      assert.deepEqual(await counts(id), saved);
    } finally { gateway.rooms.pipeline.broadcast = broadcast; }
  });

  await t.test("uncertain commit is resolved from the journal after reloading the room", async () => {
    const id = await board();
    const writer = await client(id);
    const persist = persistence.persistCollaborativeUpdate;
    persistence.persistCollaborativeUpdate = async function (boardId, ...args) {
      const committed = await persist.call(this, boardId, ...args);
      if (boardId === id) throw new Error("test ambiguous commit acknowledgement");
      return committed;
    };
    try {
      addThread(writer.doc, "Uncertain");
      await until(() => writer.closed.length > 0, "ambiguous commit invalidates room");
      assert.deepEqual(writer.receipts, []);
    } finally { persistence.persistCollaborativeUpdate = persist; }
    const persisted = await counts(id);
    assert.equal(persisted.journal.length, 1);
    assert.equal(persisted.comments[0].comment_id, "Uncertain");
    const rejoined = await client(id);
    assert.ok(rejoined.doc.getMap("commentThreads").has("Uncertain"));
    assert.deepEqual(await counts(id), persisted);
  });

  await t.test("database connection loss before commit rolls back mixed writes", async () => {
    const id = await board();
    const writer = await client(id);
    const before = await counts(id);
    const original = persistence.commentRepository.applyChanges;
    persistence.commentRepository.applyChanges = async function (connection, boardId, ...args) {
      if (boardId === id) {
        assert.ok(Number.isSafeInteger(connection.threadId));
        await pool.query(`KILL CONNECTION ${connection.threadId}`);
      }
      return original.call(this, connection, boardId, ...args);
    };
    try {
      writer.doc.transact(() => {
        addNote(writer.doc, "interrupted");
        addThread(writer.doc, "Interrupted");
      });
      await until(() => writer.closed.length > 0, "connection loss invalidates room");
      assert.deepEqual(writer.receipts, []);
      assert.deepEqual(await counts(id), before);
    } finally { persistence.commentRepository.applyChanges = original; }
  });

  await t.test("a transient connection loss still allows the same client to reconnect and persist legal edits", async () => {
    const id = await board();
    const writer = await client(id, ownerCookie, { defaultReconnect: true });
    const apply = persistence.commentRepository.applyChanges;
    let failedOnce = false;
    persistence.commentRepository.applyChanges = async function (connection, boardId, ...args) {
      if (boardId === id && !failedOnce) {
        failedOnce = true;
        assert.ok(Number.isSafeInteger(connection.threadId));
        await pool.query(`KILL CONNECTION ${connection.threadId}`);
      }
      return apply.call(this, connection, boardId, ...args);
    };
    try {
      writer.doc.transact(() => { addThread(writer.doc, "Retry"); addNote(writer.doc, "RetryNote"); });
      await until(async () => (await rows(id)).length === 1, "legal edit automatically recommitted");
      assert.ok(failedOnce);
      assert.ok(writer.closed.includes(1012));
      assert.equal((await counts(id)).journal.length, 1);
      const clean = await client(id);
      assert.ok(clean.doc.getMap("nodes").has("RetryNote"));
      assert.ok(clean.doc.getMap("commentThreads").has("Retry"));
    } finally { persistence.commentRepository.applyChanges = apply; }
  });

  await t.test("pre-activation duplicate is classified without re-projecting or advancing revisions", async () => {
    const id = await board(false);
    const raw = new Y.Doc();
    t.after(() => raw.destroy());
    addNote(raw, "legacy");
    const update = Y.encodeStateAsUpdate(raw);
    const parts = splitReactFlowBoardGraph({
      nodes: [{ id: "legacy", type: "stickyNote", position: { x: 10, y: 20 }, data: { label: "legacy" } }], edges: [], groups: [],
    });
    const modules = ["canvas", "workflow"].map(type => ({ type, schemaVersion: 1, data: parts[type] }));
    await persistence.persistCollaborativeUpdate(id, update, modules, { canvas: 1, workflow: 1 }, actor);
    await prepare(id);
    const before = await counts(id);
    const result = await persistence.persistCollaborativeUpdate(id, update, modules, { canvas: 1, workflow: 1 }, actor,
      { project() { assert.fail("legacy duplicate must not materialize comments"); } });
    assert.equal(result.commentJournal, "pre-activation");
    assert.equal(result.duplicate, true);
    assert.deepEqual(await counts(id), before);
  });
});
