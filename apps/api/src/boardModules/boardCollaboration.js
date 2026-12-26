import { monitorSocketHealth, sendCollaborationFrame } from "../socketHealth.js";
import { processWebSocketQuotas, websocketPrincipal, websocketMessageBytes, closeForQuota, rejectWebSocketUpgrade } from "../webSocketQuotas.js";
import { diagnostic, observeSocket } from "../diagnostics/log.js";
import WebSocket from "ws";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { isDeepStrictEqual } from "node:util";
import { createBoardYjsPersistencePipeline, splitReactFlowBoardGraph } from "./index.js";
import { projectYjsGraph, YJS_DURABILITY_MESSAGE } from "../../../../packages/shared/src/yjsDurability.js";
import { validateCommentUpdate } from "./commentAccess.js";
import { projectComments } from "./commentProjection.js";
import { getAccountSession, authorizeBoardSession, isMemberSession, isSameBoardPrincipal } from "../accountSessions.js";

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MAX_AWARENESS_BYTES = 16 * 1024;
const MAX_AWARENESS_ENTRIES = 256;
const SNAPSHOT_INTERVAL = Math.max(1, Number(process.env.BOARD_YJS_SNAPSHOT_INTERVAL ?? 100));

const graphFromDoc = doc => projectYjsGraph(doc);

function seedDoc(doc, graph) {
  const nodes = doc.getMap("nodes");
  const edges = doc.getMap("edges");
  const groups = doc.getMap("templateGroups");
  doc.transact(() => {
    for (const node of graph.nodes) {
      const { selected: _selected, dragging: _dragging, resizing: _resizing, position, data, ...base } = node;
      const { label, ...restData } = data;
      const record = new Y.Map();
      record.set("base", JSON.stringify({ ...base, data: restData }));
      record.set("x", position.x); record.set("y", position.y); record.set("label", label ?? "");
      nodes.set(node.id, record);
    }
    for (const edge of graph.edges) {
      const { selected: _selected, ...shared } = edge;
      edges.set(edge.id, JSON.stringify(shared));
    }
    for (const group of graph.groups ?? []) groups.set(group.id, JSON.stringify(group));
    doc.getMap("workflowMetadata").set("initialized", true);
  }, "mysql-bootstrap");
}

function writeGraphToDoc(doc, graph) {
  const nodes = doc.getMap("nodes");
  const edges = doc.getMap("edges");
  const groups = doc.getMap("templateGroups");
  const wantedNodes = new Set(graph.nodes.map(node => node.id));
  const wantedEdges = new Set(graph.edges.map(edge => edge.id));
  const wantedGroups = new Set((graph.groups ?? []).map(group => group.id));
  for (const id of [...nodes.keys()]) if (!wantedNodes.has(id)) nodes.delete(id);
  for (const id of [...edges.keys()]) if (!wantedEdges.has(id)) edges.delete(id);
  for (const id of [...groups.keys()]) if (!wantedGroups.has(id)) groups.delete(id);
  for (const node of graph.nodes) {
    const { selected: _selected, dragging: _dragging, resizing: _resizing, position, data, ...base } = node;
    const { label, ...restData } = data;
    const baseJson = JSON.stringify({ ...base, data: restData });
    let record = nodes.get(node.id);
    if (!record) { record = new Y.Map(); nodes.set(node.id, record); }
    if (record.get("base") !== baseJson) record.set("base", baseJson);
    if (record.get("x") !== position.x) record.set("x", position.x);
    if (record.get("y") !== position.y) record.set("y", position.y);
    if (record.get("label") !== (label ?? "")) record.set("label", label ?? "");
  }
  for (const edge of graph.edges) {
    const { selected: _selected, ...shared } = edge;
    const value = JSON.stringify(shared);
    if (edges.get(edge.id) !== value) edges.set(edge.id, value);
  }
  for (const group of graph.groups ?? []) {
    const value = JSON.stringify(group);
    if (groups.get(group.id) !== value) groups.set(group.id, value);
  }
  doc.getMap("workflowMetadata").set("initialized", true);
}

function canonicalGraph(graph) {
  return {
    nodes: graph.nodes.map(node => {
      const { selected: _selected, dragging: _dragging, resizing: _resizing, ...shared } = node;
      return shared;
    }),
    edges: graph.edges.map(edge => {
      const { selected: _selected, ...shared } = edge;
      return shared;
    }),
    groups: graph.groups ?? [],
  };
}

function sameRecoveredGraph(stored, recovered) {
  const sortById = graph => Object.fromEntries(Object.entries(graph).map(([key, rows]) =>
    [key, rows.slice().sort((a, b) => a.id.localeCompare(b.id))]));
  const storedPositions = new Map(stored.nodes.map(node => [node.id, node.position]));
  const sameCoordinate = (a, b) => Number.isFinite(a) && Number.isFinite(b) &&
    Math.abs(a - b) <= Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));
  // MySQL JSON can round a coordinate by one floating-point step on readback.
  const recoveredNodes = recovered.nodes.map(node => {
    const position = storedPositions.get(node.id);
    if (!position || !sameCoordinate(position.x, node.position.x) || !sameCoordinate(position.y, node.position.y)) return node;
    return { ...node, position };
  });
  return isDeepStrictEqual(sortById(stored), sortById({ ...recovered, nodes: recoveredNodes }));
}

function sendSyncStep1(socket, doc) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  syncProtocol.writeSyncStep1(encoder, doc);
  sendCollaborationFrame(socket, encoding.toUint8Array(encoder));
}

function sendUpdate(socket, update) {
  if (socket.readyState !== WebSocket.OPEN) return;
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  syncProtocol.writeUpdate(encoder, update);
  sendCollaborationFrame(socket, encoding.toUint8Array(encoder));
}

export class BoardCollaborationRooms {
  #rooms = new Map();
  #deleted = new Set();
  #closed = false;

  constructor(service, { snapshotInterval = SNAPSHOT_INTERVAL, idleRoomMs = 300_000, onBroadcast, quotas = processWebSocketQuotas } = {}) {
    this.quotas = quotas;
    this.idleRoomMs = idleRoomMs;
    this.service = service;
    this.snapshotInterval = snapshotInterval;
    this.pipeline = createBoardYjsPersistencePipeline(service, {
      quotas,
      apply: ({ boardId, update, receipt }) => {
        const room = this.#rooms.get(boardId);
        if (!room || room.invalid) throw new Error("Board room disappeared before apply.");
        if (receipt.duplicate) throw Object.assign(new Error("A durable update is missing from the room; reload the journal."), { code: "REVISION_CONFLICT", status: 409 });
        Y.applyUpdate(room.doc, update, "mysql-pipeline");
      },
      broadcast: async ({ boardId, update }) => {
        const room = this.#rooms.get(boardId);
        onBroadcast?.({ boardId, update, graph: room ? graphFromDoc(room.doc) : null });
        if (!room) return;
        let viewerGraph;
        // Revalidate formal recipients before sending newly committed content. Existing
        // metadata events handle idle connections; this also covers dispatcher lag.
        for (const socket of [...room.connections]) {
          if(socket.boardActor?.revalidateReads&&this.service.repository?.transaction){
            try {
              const allowed=await this.service.repository.transaction(db =>
                socket.boardActor.authorizeBoard(db,boardId,socket.boardCanEdit ? "board:edit" : "board:read"));
              if (!allowed) {
                this.#disconnect(room,socket,4403,"Board access changed");
                continue;
              }
            } catch {
              this.#disconnect(room,socket,1011,"Board access check unavailable");
              continue;
            }
          }
          if (!room.connections.has(socket)) continue;
          if (socket.viewerDoc) {
            viewerGraph ??= graphFromDoc(room.doc);
            socket.viewerDoc.transact(() => writeGraphToDoc(socket.viewerDoc, viewerGraph));
          } else sendUpdate(socket, update);
        }
      },
    });
  }

  async open(boardId, actor) {
    if (this.#closed) throw Object.assign(new Error("Collaboration gateway is closed."), { status: 503 });
    if (this.#deleted.has(boardId)) throw Object.assign(new Error("Board was deleted."), { status: 404, code: "BOARD_NOT_FOUND" });
    const current = this.#rooms.get(boardId);
    if (current) {
      await this.service.loadBoard(boardId, actor);
      if (current.invalid || this.#rooms.get(boardId) !== current) return this.open(boardId, actor);
      this.#scheduleRelease(current);
      return current;
    }
    const loading = this.#rooms.get(`loading:${boardId}`);
    if (loading) {
      await this.service.loadBoard(boardId, actor);
      const room = await loading;
      if (room.invalid || this.#rooms.get(boardId) !== room) return this.open(boardId, actor);
      return room;
    }
    const promise = (async () => {
      // The production service takes a single consistent database snapshot.
      // Legacy injected test adapters continue to implement the older interface.
      const recovery = this.service.loadCollaborationState
        ? await this.service.loadCollaborationState(boardId, actor)
        : { ...await this.service.loadReactFlowBoardGraph(boardId, actor), ...await this.service.loadYjsRecovery(boardId, actor) };
      const { board, graph, modules } = recovery;
      if (this.#closed) throw Object.assign(new Error("Collaboration gateway is closed."), { status: 503 });
      if (this.#deleted.has(boardId)) throw Object.assign(new Error("Board was deleted."), { status: 404, code: "BOARD_NOT_FOUND" });
      const doc = new Y.Doc();
      if (recovery.snapshot?.stateUpdate) Y.applyUpdate(doc, new Uint8Array(recovery.snapshot.stateUpdate));
      let replayBytes = 0;
      for (const row of recovery.updates) {
        Y.applyUpdate(doc, new Uint8Array(row.updateData));
        replayBytes += row.updateData.byteLength;
      }
      if (!recovery.snapshot && recovery.updates.length === 0) seedDoc(doc, graph);
      if (doc.store.pendingStructs || doc.store.pendingDs) {
        doc.destroy(); throw Object.assign(new Error("Incomplete durable Yjs history; restore from a verified backup before editing."), { code: "YJS_RECOVERY_INCOMPLETE", status: 409 });
      }
      if (this.service.loadCollaborationState) {
        // Refuse to silently replace a newer SQL projection with an incomplete
        // old journal. Compare normalized projections, not CRDT array order.
        const check = new Y.Doc();
        try {
          seedDoc(check, graph);
          if (!sameRecoveredGraph(graphFromDoc(check), graphFromDoc(doc))) throw Object.assign(new Error("Stored graph and Yjs history disagree; manual recovery required."), { code: "YJS_RECOVERY_CONFLICT", status: 409 });
        } catch (error) { doc.destroy(); throw error; }
        finally { check.destroy(); }
      }
      const room = {
        invalid: false,
        doc, connections: new Set(), revisions: {
          canvas: 0, workflow: 0,
          ...Object.fromEntries(modules.map(module => [module.type, module.revision])),
        },
        snapshotRevision: Number(recovery.snapshot?.revision ?? 0), updateSeq: Number(recovery.updates.at(-1)?.updateSeq ?? recovery.snapshot?.throughUpdateSeq ?? 0),
        boardRevision: Number(board.revision ?? 0),
        boardId, updateCount: recovery.updates.length, updateBytes: replayBytes,
        tail: Promise.resolve(), awareness: new awarenessProtocol.Awareness(doc), clientOwners: new Map(),
      };
      diagnostic("yjs.recovered", {
        boardId, updateCount: recovery.updates.length, updateBytes: replayBytes,
        bytes: recovery.snapshot?.stateUpdate?.byteLength ?? 0,
        snapshotThroughSeq: Number(recovery.snapshot?.throughUpdateSeq ?? 0),
      });
      // The server is not a participant. Never advertise its internal Y.Doc ID.
      room.awareness.setLocalState(null);
      room.awareness.on("update", ({ added, updated, removed }, origin) => {
        const changed = [...added, ...updated, ...removed];
        if (!changed.length) return;
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(room.awareness, changed));
        const message = encoding.toUint8Array(encoder);
        for (const socket of room.connections) if (socket !== origin && socket.readyState === WebSocket.OPEN) sendCollaborationFrame(socket, message);
      });
      this.#rooms.set(boardId, room);
      this.#scheduleRelease(room);
      return room;
    })();
    this.#rooms.set(`loading:${boardId}`, promise);
    try { return await promise; }
    finally { this.#rooms.delete(`loading:${boardId}`); }
  }

  #scheduleRelease(room) {
    if (room.invalid || room.connections.size) return;
    clearTimeout(room.idleTimer);
    const timer = setTimeout(async () => {
      // Wait for durable writes and snapshots, including work queued while waiting.
      const tail = room.tail;
      await tail;
      if (room.invalid || room.idleTimer !== timer || room.connections.size) return;
      if (tail !== room.tail) return this.#scheduleRelease(room);
      this.#invalidate(room.boardId, room);
    }, this.idleRoomMs);
    room.idleTimer = timer;
    timer.unref?.();
  }

  attach(boardId, room, socket) {
    if (room.invalid) { socket.close(1012, "Room must reconnect"); return; }
    clearTimeout(room.idleTimer);
    room.idleTimer = undefined;
    room.connections.add(socket);
    socket.awarenessClientIds = new Set();
    // Raw Yjs updates can contain comments even if the viewer hides its UI.
    // A separate graph-only document keeps their sync vectors and deltas consistent.
    if (socket.boardCanEdit === false) {
      const view = new Y.Doc();
      seedDoc(view, graphFromDoc(room.doc));
      view.on("update", update => sendUpdate(socket, update));
      socket.viewerDoc = view;
      socket.once("close", () => view.destroy());
    }
    sendSyncStep1(socket, socket.viewerDoc ?? room.doc);
    const states = [...room.awareness.getStates().keys()];
    if (states.length) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(room.awareness, states));
      sendCollaborationFrame(socket, encoding.toUint8Array(encoder));
    }
    socket.on("message", message => {
      if (!this.quotas.consume(socket, websocketPrincipal(socket.boardActor), websocketMessageBytes(message))) {
        closeForQuota(socket, this.quotas.limits.closeMs); return;
      }
      if (typeof message === 'string') { socket.close(1008, 'Binary collaboration frames required'); return; }
      void this.#handleMessage(boardId, room, socket, new Uint8Array(message.buffer, message.byteOffset, message.byteLength));
    });
    socket.on("close", () => this.#detach(room, socket));
  }

  #detach(room, socket) {
    room.connections.delete(socket);
    const owned = [...(socket.awarenessClientIds ?? [])].filter(id => room.clientOwners.get(id) === socket);
    for (const id of owned) room.clientOwners.delete(id);
    socket.awarenessClientIds?.clear();
    if (!room.invalid && owned.length) awarenessProtocol.removeAwarenessStates(room.awareness, owned, socket);
    this.#scheduleRelease(room);
  }

  #disconnect(room, socket, code, reason) {
    this.#detach(room, socket);
    if (socket.readyState === WebSocket.OPEN) socket.close(code, reason);
  }

  #requireSocket(room, socket) {
    if (socket.quotaStopped || !room.connections.has(socket) || socket.readyState !== WebSocket.OPEN) {
      throw Object.assign(new Error("Connection is no longer active."), { status: 403 });
    }
  }

  async submitUpdate(boardId, room, update, actor, socket, queuedBytes = update.byteLength) {
    return this.#enqueue(room, reservation => {
      if (socket) this.#requireSocket(room, socket);
      return this.#submitUpdate(boardId, room, update, actor, reservation);
    }, { actor, socket, bytes: queuedBytes });
  }

  async saveGraph(boardId, graph, expectedRevisions, actor) {
    splitReactFlowBoardGraph(graph);
    // Reserve before loading the room as well as before retaining the graph in a queue.
    const release = this.quotas.reserveWork({ boardId, actor, bytes: Buffer.byteLength(JSON.stringify(graph)) });
    try {
      const room = await this.open(boardId, actor);
      return await this.#enqueue(room, async () => {
        const graphIsCurrent = isDeepStrictEqual(canonicalGraph(graph), canonicalGraph(graphFromDoc(room.doc)));
        const revisionsMatch = ["canvas", "workflow"].every(type => expectedRevisions?.[type] === room.revisions[type]);
        if (graphIsCurrent) return { moduleRevisions: { ...room.revisions }, boardRevision: room.boardRevision, unchanged: true };
        if (!revisionsMatch) {
          const error = new Error("Board data changed; reload before saving.");
          error.status = 409; error.code = "REVISION_CONFLICT"; throw error;
        }
        const candidate = new Y.Doc();
        try {
          Y.applyUpdate(candidate, Y.encodeStateAsUpdate(room.doc));
          const stateVector = Y.encodeStateVector(room.doc);
          candidate.transact(() => writeGraphToDoc(candidate, graph), "board-api-save");
          const update = Y.encodeStateAsUpdate(candidate, stateVector);
          if (!update.byteLength) return { moduleRevisions: { ...room.revisions }, boardRevision: room.boardRevision, unchanged: true };
          return await this.#submitUpdate(boardId, room, update, actor, release);
        } finally { candidate.destroy(); }
      }, { actor, reservation: release });
    } finally { release(); }
  }

  async #enqueue(room, work, { actor, socket, bytes = 0, reservation } = {}) {
    let releaseQuota;
    try {
      if (!this.quotas.hasReservation(reservation, room.boardId)) releaseQuota = this.quotas.reserveWork({ boardId: room.boardId, actor, socket, bytes });
    } catch (error) {
      if (socket) closeForQuota(socket, this.quotas.limits.closeMs);
      throw error;
    }
    const principal = actor ? websocketPrincipal(actor) : 'reserved-http';
    room.workQueues ??= new Map();
    return new Promise((resolve, reject) => {
      const queue = room.workQueues.get(principal) ?? [];
      queue.push(async () => {
        try {
          if (room.invalid) throw Object.assign(new Error("Room must reconnect."), { status: 409, code: "ROOM_RELOAD_REQUIRED" });
          resolve(await work(reservation ?? releaseQuota));
        } catch (error) { reject(error); }
        finally { releaseQuota?.(); }
      });
      room.workQueues.set(principal, queue);
      if (!room.draining) {
        room.draining = true;
        room.tail = new Promise(done => { room.drainDone = done; });
        void this.#drain(room);
      }
    });
  }

  async #drain(room) {
    // Round robin across principals; FIFO within each principal preserves update/ACK order.
    while (room.workQueues.size) {
      const [principal, queue] = room.workQueues.entries().next().value;
      const run = queue.shift();
      await run();
      room.workQueues.delete(principal);
      if (queue.length) room.workQueues.set(principal, queue);
    }
    room.draining = false;
    room.drainDone();
  }

  async #submitUpdate(boardId, room, update, actor, reservation) {
    const candidate = new Y.Doc();
    try {
        Y.applyUpdate(candidate, Y.encodeStateAsUpdate(room.doc));
        // A replay can normalize the encoded state without changing the document.
        const before = Buffer.from(Y.encodeStateAsUpdate(candidate));
        Y.applyUpdate(candidate, update);
        if (candidate.store.pendingStructs || candidate.store.pendingDs) throw Object.assign(new Error("Yjs update has unresolved dependencies."), { code: "YJS_INCOMPLETE_UPDATE", status: 422 });
        if (Buffer.from(Y.encodeStateAsUpdate(candidate)).equals(before)) {
          return { moduleRevisions: { ...room.revisions }, boardRevision: room.boardRevision, updateSeq: room.updateSeq, durable: true, unchanged: true };
        }
        const validation = validateCommentUpdate(room.doc, candidate, actor);
        const commentChange = validation === null ? null : {
          boardRevision: room.boardRevision,
          throughUpdateSeq: room.updateSeq,
          ...validation,
          // Only materialize the whole projection once the locked board is ready.
          project: () => ({
            before: projectComments(boardId, room.doc),
            after: projectComments(boardId, candidate),
          }),
        };
        const modules = splitReactFlowBoardGraph(graphFromDoc(candidate));
        const result = await this.pipeline.submit({
           boardId, update, actor, commentChange, reservation,
          expectedRevisions: room.revisions,
          modules: [
            { type: "canvas", schemaVersion: 1, data: modules.canvas },
            { type: "workflow", schemaVersion: 1, data: modules.workflow },
          ],
        });
        room.revisions = result.moduleRevisions;
        room.boardRevision = result.boardRevision;
        room.updateSeq = Math.max(room.updateSeq, Number(result.updateSeq));
        if (!result.duplicate) {
          room.updateCount++;
          room.updateBytes += update.byteLength;
        }
        if (room.updateCount >= this.snapshotInterval) {
          const metrics = {
            boardId, updateCount: room.updateCount, updateBytes: room.updateBytes,
            snapshotThroughSeq: room.updateSeq,
          };
          try {
            const stateUpdate = Y.encodeStateAsUpdate(room.doc);
            room.snapshotRevision = await this.service.saveYjsSnapshot(boardId, {
              stateUpdate, stateVector: Y.encodeStateVector(room.doc),
              expectedRevision: room.snapshotRevision, throughUpdateSeq: room.updateSeq,
            }, actor);
            diagnostic("yjs.snapshot_saved", { ...metrics, bytes: stateUpdate.byteLength });
            room.updateCount = 0;
            room.updateBytes = 0;
          } catch (error) {
            diagnostic("database.snapshot_error", {
              boardId, updateCount: room.updateCount, updateBytes: room.updateBytes,
              code: error.code,
            }, "error");
            console.error("[board-yjs-snapshot]", error);
          }
        }
        return result;
    } catch (error) {
      // A failed/ambiguous commit may have advanced SQL. Discard the stale
      // in-memory room, never retry against stale revisions or acknowledge it.
      const cause = error.cause ?? error;
      if (cause.status === 404) this.#invalidate(boardId, room, 4404);
      else if (cause.code !== 'WS_QUOTA_EXCEEDED' && (error.durable || ![400, 403, 413, 422].includes(cause.status))) this.#invalidate(boardId, room);
      throw error;
    } finally { candidate.destroy(); }
  }

  #invalidate(boardId, room, code = 1012) {
    if (room.invalid) return;
    clearTimeout(room.idleTimer);
    room.invalid = true;
    if (this.#rooms.get(boardId) === room) this.#rooms.delete(boardId);
    for (const socket of room.connections) {
      if (socket.readyState === WebSocket.OPEN) socket.close(code, "Board persistence requires resync");
    }
    // close handlers may still remove awareness states; destruction after
    // closing is safe because the room can no longer process writes.
    room.awareness.destroy(); room.doc.destroy();
  }

  async confirmDurability(boardId, room, actor, id, socket, queuedBytes = 0) {
    return this.#enqueue(room, async () => {
      if (socket) this.#requireSocket(room, socket);
      const loaded = await this.service.loadBoard(boardId, actor);
      const actual = Object.fromEntries((loaded.modules ?? []).map(module => [module.type, module.revision]));
      if (["canvas", "workflow"].some(type => (actual[type] ?? 0) !== room.revisions[type])) {
        this.#invalidate(boardId, room);
        throw Object.assign(new Error("Board revision changed; reconnect before confirming."), { code: "REVISION_CONFLICT", status: 409 });
      }
      room.boardRevision = Number(loaded.board?.revision ?? room.boardRevision);
      return { id, updateSeq: room.updateSeq, boardRevision: room.boardRevision, moduleRevisions: { ...room.revisions } };
    }, { actor, socket, bytes: queuedBytes });
  }

  closeAccountSession(tokenHash) {
    if (!Buffer.isBuffer(tokenHash)) return;
    for (const room of this.#rooms.values()) for (const socket of room?.connections ?? []) {
      if (Buffer.isBuffer(socket.boardActor?.accountTokenHash) && tokenHash.equals(socket.boardActor.accountTokenHash)) this.#disconnect(room, socket, 4401, "Account session ended");
    }
  }

  closeGuests(boardId) {
    const room = this.#rooms.get(boardId);
    for (const socket of room?.connections ?? []) if (socket.boardActor?.anonymousGuest) this.#disconnect(room, socket, 4403, "Guest access revoked");
  }

  close() {
    this.#closed = true;
    for (const [key, room] of this.#rooms) {
      if (key.startsWith("loading:")) continue;
      clearTimeout(room.idleTimer);
      room.invalid = true;
      for (const socket of room.connections) {
        awarenessProtocol.removeAwarenessStates(room.awareness, [...(socket.awarenessClientIds ?? [])], socket);
        socket.awarenessClientIds?.clear();
        socket.close(1012, "Collaboration server restarting");
      }
      room.awareness.destroy();
      room.doc.destroy();
    }
    this.#rooms.clear();
  }

  async recheckBoardAccess(boardId, recipients) {
    const room = this.#rooms.get(boardId);
    for (const socket of [...(room?.connections ?? [])]) {
      const actor=socket.boardActor;
      if(recipients && !recipients.has(actor?.userId))continue;
      // The common ACL decides effective access, including any surviving inheritance.
      try {
        if(this.service.repository?.transaction&&actor?.authorizeBoard){
          const edit=await this.service.repository.transaction(async db=>{
            if(!await actor.authorizeBoard(db,boardId,"board:read"))return null;
            return Boolean(await actor.authorizeBoard(db,boardId,"board:edit"));
          });
          if(edit===null)this.#disconnect(room,socket,4403,"Board access revoked");
          else if(typeof socket.boardCanEdit==='boolean'&&edit!==socket.boardCanEdit)
            this.#disconnect(room,socket,4410,"Role changed; reconnect");
        }else await this.service.loadBoard(boardId,actor);
      }
      catch { this.#disconnect(room,socket,1011,"Board access check unavailable"); }
    }
  }

  async recheckMetadataRecipients(recipients) {
    for(const [id,room] of this.#rooms)if(!id.startsWith("loading:")&&room?.connections?.size)await this.recheckBoardAccess(id,recipients);
  }

  closeBoard(boardId) {
    this.#deleted.add(boardId);
    const room = this.#rooms.get(boardId);
    if (!room || room instanceof Promise) { this.#rooms.delete(`loading:${boardId}`); this.#rooms.delete(boardId); return; }
    clearTimeout(room.idleTimer);
    room.invalid = true;
    for (const socket of room.connections) {
      awarenessProtocol.removeAwarenessStates(room.awareness, [...(socket.awarenessClientIds ?? [])], socket);
      socket.awarenessClientIds?.clear();
      socket.close(4404, "Board deleted");
    }
    room.connections.clear(); room.awareness.destroy(); room.doc.destroy();
    this.#rooms.delete(boardId);
  }

  async #handleMessage(boardId, room, socket, message) {
    try {
      if (socket.quotaStopped || room.invalid || !room.connections.has(socket) || socket.readyState !== WebSocket.OPEN) return;
      const decoder = decoding.createDecoder(message);
      const messageType = decoding.readVarUint(decoder);
      if (messageType === MESSAGE_AWARENESS) {
        const update = decoding.readVarUint8Array(decoder);
        if (decoding.hasContent(decoder)) throw Object.assign(new Error('Trailing awareness frame data.'), { status: 422 });
        if (update.byteLength > MAX_AWARENESS_BYTES) throw Object.assign(new Error("Awareness update too large."), { status: 413 });
        const awarenessDecoder = decoding.createDecoder(update);
        const count = decoding.readVarUint(awarenessDecoder);
        if (count > MAX_AWARENESS_ENTRIES) throw Object.assign(new Error("Too many awareness entries."), { status: 413 });
        const entries = [];
        // Parse the whole packet before claiming IDs. y-websocket relays remote
        // presence updates too; ignore those rather than disconnecting peers.
        for (let index = 0; index < count; index++) {
          const clientId = decoding.readVarUint(awarenessDecoder);
          const clock = decoding.readVarUint(awarenessDecoder);
          const state = JSON.parse(decoding.readVarString(awarenessDecoder));
          if (state !== null && (typeof state !== "object" || Array.isArray(state))) throw Object.assign(new Error("Invalid awareness state."), { status: 422 });
          entries.push({ clientId, clock, state });
        }
        if (decoding.hasContent(awarenessDecoder)) throw Object.assign(new Error("Trailing awareness data."), { status: 422 });
        let ownId = [...socket.awarenessClientIds][0];
        if (ownId === undefined) {
          // Each browser connection publishes exactly one local awareness ID.
          const first = entries.find(entry => entry.state !== null && entry.clientId !== room.doc.clientID && !room.clientOwners.has(entry.clientId));
          if (!first) return;
          ownId = first.clientId;
          room.clientOwners.set(ownId, socket);
          socket.awarenessClientIds.add(ownId);
        }
        const local = entries.filter(entry => entry.clientId === ownId);
        if (!local.length) return;
        const trusted = encoding.createEncoder();
        encoding.writeVarUint(trusted, local.length);
        for (const { clientId, clock, state } of local) {
          const cursor = state?.cursor;
          const position = Number.isFinite(cursor?.x) && Number.isFinite(cursor?.y) && Math.abs(cursor.x) < 1e7 && Math.abs(cursor.y) < 1e7 ? { x: cursor.x, y: cursor.y } : undefined;
          const color = socket.boardActor.color;
          const accountId = socket.boardActor.presenceAccountId;
          const avatarVersion = state?.user?.avatarVersion;
          const validAvatarVersion = Number.isSafeInteger(avatarVersion) && avatarVersion > 0;
          const user = {
            name: String(socket.boardActor.displayName ?? "").slice(0, 40),
            ...(/^#[0-9a-f]{6}$/i.test(color ?? "") ? { color } : {}),
            ...(accountId ? { accountId, hasAvatar: socket.boardActor.hasAvatar || validAvatarVersion } : {}),
            ...(accountId && validAvatarVersion ? { avatarVersion } : {}),
          };
          const safeState = state === null ? null : { user, ...(position ? { cursor: position } : {}) };
          encoding.writeVarUint(trusted, clientId);
          encoding.writeVarUint(trusted, clock);
          encoding.writeVarString(trusted, JSON.stringify(safeState));
        }
        awarenessProtocol.applyAwarenessUpdate(room.awareness, encoding.toUint8Array(trusted), socket);
        return;
      }
      if (messageType === YJS_DURABILITY_MESSAGE) {
        const id = decoding.readVarUint(decoder);
        if (decoding.hasContent(decoder)) throw Object.assign(new Error('Trailing durability frame data.'), { status: 422 });
        const receipt = await this.confirmDurability(boardId, room, socket.boardActor, id, socket, message.byteLength);
        if (socket.quotaStopped || room.invalid || socket.readyState !== WebSocket.OPEN) return;
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, YJS_DURABILITY_MESSAGE);
        encoding.writeVarString(encoder, JSON.stringify(receipt));
        sendCollaborationFrame(socket, encoding.toUint8Array(encoder));
        return;
      }
      if (messageType !== MESSAGE_SYNC) return;
      const syncType = decoding.readVarUint(decoder);
      if (syncType === syncProtocol.messageYjsSyncStep1) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        const vector = decoding.readVarUint8Array(decoder);
        if (decoding.hasContent(decoder)) throw Object.assign(new Error('Trailing sync frame data.'), { status: 422 });
        await this.#enqueue(room, async () => {
          this.#requireSocket(room, socket);
          if (socket.boardActor.revalidateReads) {
            await this.service.loadBoard(boardId, socket.boardActor);
            if (socket.boardCanEdit && !await this.service.repository.transaction(db =>
              socket.boardActor.authorizeBoard(db, boardId, "board:edit"))) {
              throw Object.assign(new Error("Comment access revoked"), { status: 403 });
            }
          }
          this.#requireSocket(room, socket);
          syncProtocol.writeSyncStep2(encoder, socket.viewerDoc ?? room.doc, vector);
          sendCollaborationFrame(socket, encoding.toUint8Array(encoder));
        }, { actor: socket.boardActor, socket, bytes: message.byteLength });
        return;
      }
      if (syncType !== syncProtocol.messageYjsSyncStep2 && syncType !== syncProtocol.messageYjsUpdate) return;
      // A viewer's Step 2 is a protocol handshake, not permission to merge
      // browser-local edits into the authoritative room. Ignore that payload;
      // reject subsequent update frames while keeping the read connection usable.
      if (!socket.boardCanEdit) {
        if (syncType === syncProtocol.messageYjsSyncStep2) return;
        throw Object.assign(new Error("Board is read-only."), { status: 403 });
      }
      const update = decoding.readVarUint8Array(decoder);
      if (decoding.hasContent(decoder)) throw Object.assign(new Error('Trailing update frame data.'), { status: 422 });
      await this.submitUpdate(boardId, room, update, socket.boardActor, socket, message.byteLength);
    } catch (error) {
      if (error.code === 'WS_QUOTA_EXCEEDED') { closeForQuota(socket, this.quotas.limits.closeMs); return; }
      if (socket.quotaStopped || socket.readyState !== WebSocket.OPEN) return;
      diagnostic("yjs.update_error", {boardId,code:error.code,status:error.cause?.status??error.status}, "error");
      if((error.cause?.status??error.status)===403)diagnostic("acl.denied",{boardId,status:403},"warn");
      console.error("[board-yjs-update]", error);
      const cause = error.cause ?? error;
      this.#disconnect(room, socket, cause.status === 403 ? 4403 : cause.status === 404 ? 4404 : [400, 413, 422].includes(cause.status) ? 4422 : 1011, "Board update was not persisted");
    }
  }
}

export function attachBoardCollaborationGateway(server, { pool, service, aclAdapter, allowedOrigins = [], anonymousDev = false, getSession = getAccountSession, quotas = processWebSocketQuotas }) {
  const rooms = new BoardCollaborationRooms(service, { quotas });
  const wss = new WebSocket.Server({ noServer: true, maxPayload: 8 * 1024 * 1024, perMessageDeflate: false });
  const admissions = new Set();
  let closed = false;
  const originAllowlist = new Set(allowedOrigins.filter(value => typeof value === "string" && value && value !== "*"));
  const upgrade = async (request, socket, head) => {
    let url, roomName;
    let admission;
    try {
      if (closed) return rejectWebSocketUpgrade(socket, 503);
      url = new URL(request.url ?? "/", "http://localhost");
      if (!url.pathname.startsWith("/collab/") || url.pathname === "/collab/metadata") return;
      roomName = decodeURIComponent(url.pathname.slice("/collab/".length));
    } catch { socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n"); socket.destroy(); return; }
    const boardId = roomName.startsWith("overdrive-") ? roomName.slice("overdrive-".length) : "";
    if (!boardId || typeof aclAdapter?.authorizeBoard !== "function") {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n"); socket.destroy(); return;
    }
    try {
      if (!request.headers.origin || !originAllowlist.has(request.headers.origin)) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); socket.destroy(); return;
      }
      admission = quotas.reserveConnection('board', socket); admissions.add(admission);
      const session = await getSession(pool, request);
      if (!admission.active) return;
      if (!session) { socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n"); socket.destroy(); return; }
      if (session.anonymousDev && !anonymousDev) { socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); socket.destroy(); return; }
      const actor = {
        userId: session.id,
        presenceAccountId: isMemberSession(session) ? session.id : undefined,
        hasAvatar: Boolean(session.has_avatar),
        anonymousDev: session.anonymousDev === true,
        anonymousGuest: session.anonymousGuest === true,
        anonymousSessionId: session.anonymousSessionId,
        displayName: session.display_name,
        accountTokenHash: session.tokenHash,
        revalidateReads: aclAdapter.revalidateReads === true,
        color: session.color,
        authorizeBoard: (connection, id, action) => authorizeBoardSession({
          adapter: aclAdapter, getSession, connection, request, expected: session, boardId: id, action,
        }),
      };
      admission.identify(websocketPrincipal(actor), boardId);
      const room = await rooms.open(boardId, actor);
      if (!admission.active || closed) return;
      // Recheck after all asynchronous room loading has completed, immediately
      // before upgrading the socket. The original read check may now be stale.
      const stillAuthorized = service.repository?.transaction
        ? await service.repository.transaction(connection => actor.authorizeBoard(connection, boardId, "board:read"))
        : await actor.authorizeBoard(pool, boardId, "board:read");
      if (!stillAuthorized) {
        diagnostic("acl.denied",{boardId,status:403},"warn");
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      const mayEdit = service.repository?.transaction
        ? await service.repository.transaction(connection => actor.authorizeBoard(connection, boardId, "board:edit"))
        : await actor.authorizeBoard(pool, boardId, "board:edit");
      if (!admission.active || closed) return;
      wss.handleUpgrade(request, socket, head, ws => {
        if (!admission.bind(ws)) return;
        ws.once('close', () => admissions.delete(admission));
        observeSocket(ws, "board", boardId, request);
        monitorSocketHealth(ws, {kind:"board", boardId});
        ws.boardActor = actor;
        ws.boardCanEdit = mayEdit;
        rooms.attach(boardId, room, ws);
        if (actor.anonymousDev || actor.anonymousGuest || actor.userId) {
          // A connected browser must not keep using an expired or revoked credential.
          let checking = false;
          const timer = setInterval(async () => {
            if (checking || ws.readyState !== WebSocket.OPEN) return;
            checking = true;
            try {
              const current = await getSession(pool, request);
              if (!isSameBoardPrincipal(session, current)) { ws.close(4401, "Session expired"); return; }
              if (aclAdapter.revalidateReads === true && !await service.repository.transaction(connection => actor.authorizeBoard(connection, boardId, "board:read"))) ws.close(4403, "Board access revoked");
            } catch { ws.close(1011, "Unable to verify collaboration session"); }
            finally { checking = false; }
          }, 60_000);
          timer.unref?.();
          ws.once("close", () => clearInterval(timer));
        }
      });
    } catch (error) {
      if (socket.destroyed) return;
      if (error.code === 'WS_QUOTA_EXCEEDED') return rejectWebSocketUpgrade(socket, error.status);
      diagnostic("yjs.connect_error", {boardId,code:error.code}, "warn");
      console.error("[board-yjs-connect]", error);
      // These errors occur only after an authorized board read. Provide a
      // terminal WebSocket reason without exposing stored data or SQL details.
      if (["YJS_RECOVERY_CONFLICT", "YJS_RECOVERY_INCOMPLETE"].includes(error.code)) {
        wss.handleUpgrade(request, socket, head, ws => {
          if (admission?.bind(ws)) {
            ws.once('close', () => admissions.delete(admission));
            ws.close(4409, "Board recovery needs administrator review");
          }
        });
      } else {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); socket.destroy();
      }
    } finally {
      admission?.finish();
      if (admission && !admission.active) admissions.delete(admission);
    }
  };
  server.on('upgrade', upgrade);
  return { rooms, close: () => { closed = true; server.off('upgrade', upgrade); for (const admission of admissions) admission.cancel(); admissions.clear(); rooms.close(); wss.close(); } };
}
