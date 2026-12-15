import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { addCommentHistoryUpdate, beginCommentHistoryDigest } from "../src/boardModules/commentHistoryEvidence.js";

test("comment history evidence binds the board, snapshot and every journal record, including a missing middle record", () => {
  const boardId = "board-c3e25d87-9a16-4d66-83ee-0a2fe6dfe271";
  const snapshot = {
    revision: 1, throughUpdateSeq: 3, stateUpdate: Buffer.from("base"), stateVector: Buffer.from("vector"),
  };
  const rows = [
    [7, "first"], [9, "middle"], [14, "last"],
  ];
  function digest(input, { id = boardId, revision = 8, base = snapshot } = {}) {
    const hash = beginCommentHistoryDigest(id, revision, base);
    for (const [seq, payload] of input) {
      addCommentHistoryUpdate(hash, seq, createHash("sha256").update(payload).digest());
    }
    return hash.digest("hex");
  }
  const trusted = digest(rows);
  assert.equal(digest(rows), trusted);
  assert.notEqual(digest(rows.slice(0, 2)), trusted);
  assert.notEqual(digest([rows[0], rows[2]]), trusted);
  assert.notEqual(digest([[7, "changed"], ...rows.slice(1)]), trusted);
  assert.notEqual(digest(rows, { revision: 9 }), trusted);
  assert.notEqual(digest(rows, { base: { ...snapshot, stateUpdate: Buffer.from("new base") } }), trusted);
  assert.notEqual(digest(rows, { id: "other-board" }), trusted);
});

test("historical activation requires matching evidence even when an empty projection agrees with storage", async () => {
  const { BoardPersistenceService } = await import("../src/boardModules/boardPersistenceService.js");
  const Y = await import("yjs");
  const boardId = "board-c3e25d87-9a16-4d66-83ee-0a2fe6dfe271";
  const doc = new Y.Doc();
  doc.getMap("workflowMetadata").set("initialized", true);
  const snapshot = { revision: 1, throughUpdateSeq: 0, stateUpdate: Y.encodeStateAsUpdate(doc), stateVector: Y.encodeStateVector(doc) };
  const connection = {};
  let activation = null, insertionCount = 0;
  const service = new BoardPersistenceService({
    repository: {
      transaction: work => work(connection),
      lockBoard: async () => ({ id: boardId, revision: 3 }),
      listModules: async () => [
        { type: "canvas", revision: 1, data: { objects: [], connections: [], groups: [] } },
        { type: "workflow", revision: 1, data: { nodes: [], edges: [] } },
      ],
    },
    yjsRepository: {
      loadSnapshot: async () => snapshot,
      listUpdatesAfter: async () => [],
      getCommittedWatermark: async () => 0,
    },
    readCommentProjectionState: async () => activation,
    activateCommentProjection: async (executor, id, receipt) => {
      assert.equal(executor, connection);
      assert.equal(id, boardId);
      activation = receipt;
    },
  });
  service.commentRepository = {
    historicalPageSize: async () => 10,
    listComments: async () => ({ items: [] }),
    insertHistoricalMissing: async () => { insertionCount++; },
  };
  try {
    await assert.rejects(service.reconcileHistoricalComments(boardId, { apply: true }),
      { code: "HISTORY_EVIDENCE_REQUIRED" });
    const sha256 = beginCommentHistoryDigest(boardId, 3, snapshot).digest("hex");
    await assert.rejects(service.reconcileHistoricalComments(boardId, {
      apply: true, evidence: { boardRevision: 3, throughUpdateSeq: 0, sha256: "0".repeat(64) },
    }), { code: "HISTORY_EVIDENCE_MISMATCH" });
    assert.equal(insertionCount, 0);
    assert.equal(activation, null);
    assert.equal((await service.reconcileHistoricalComments(boardId, {
      apply: true, evidence: { boardRevision: 3, throughUpdateSeq: 0, sha256 },
    })).status, "activated");
    assert.equal((await service.reconcileHistoricalComments(boardId)).status, "reconciled");
  } finally { doc.destroy(); }
});
