import { createHash } from "node:crypto";
import { invalidBoardId } from "./errors.js";
import { isBoardId } from "./mysqlBoardRepository.js";

function asBuffer(update) {
  if (!(update instanceof Uint8Array) || update.byteLength === 0) throw new TypeError("Yjs update must be a non-empty Uint8Array.");
  if (update.byteLength > 8 * 1024 * 1024) throw new TypeError("Yjs update exceeds the 8 MB persistence limit.");
  return Buffer.from(update.buffer, update.byteOffset, update.byteLength);
}

export class MysqlYjsRepository {
  async findUpdate(connection, boardId, update) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const bytes = asBuffer(update);
    const hash = createHash("sha256").update(bytes).digest();
    const [rows] = await connection.execute(
      "SELECT update_seq AS updateSeq FROM board_yjs_updates WHERE board_id = ? AND update_hash = ?",
      [boardId, hash],
    );
    return rows[0] ? { updateSeq: rows[0].updateSeq, duplicate: true } : null;
  }

  async appendUpdate(connection, boardId, update) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const bytes = asBuffer(update);
    const hash = createHash("sha256").update(bytes).digest();
    const [insertResult] = await connection.execute(
      "INSERT IGNORE INTO board_yjs_updates (board_id, update_hash, update_data) VALUES (?, ?, ?)",
      [boardId, hash, bytes],
    );
    if (insertResult.affectedRows === 1 && Number.isSafeInteger(insertResult.insertId) && insertResult.insertId > 0) {
      return { updateSeq: insertResult.insertId, duplicate: false };
    }
    const [rows] = await connection.execute(
      "SELECT update_seq AS updateSeq FROM board_yjs_updates WHERE board_id = ? AND update_hash = ?",
      [boardId, hash],
    );
    return { updateSeq: rows[0]?.updateSeq, duplicate: insertResult.affectedRows === 0 };
  }

  async getCommittedWatermark(connection, boardId) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const [[row]] = await connection.execute(
      `SELECT GREATEST(
        COALESCE((SELECT MAX(update_seq) FROM board_yjs_updates WHERE board_id = ?), 0),
        COALESCE((SELECT through_update_seq FROM board_yjs_snapshots WHERE board_id = ?), 0)
      ) AS updateSeq`,
      [boardId, boardId],
    );
    return Number(row.updateSeq);
  }

  async listUpdatesAfter(connection, boardId, updateSeq = 0, limit = 1000, { includeHash = false } = {}) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    if (!Number.isSafeInteger(updateSeq) || updateSeq < 0 || !Number.isInteger(limit) || limit < 1 || limit > 10_000) {
      throw new TypeError("Invalid Yjs update cursor or page size.");
    }
    const [rows] = await connection.execute(
      `SELECT update_seq AS updateSeq, update_data AS updateData${includeHash ? ", update_hash AS updateHash" : ""} FROM board_yjs_updates WHERE board_id = ? AND update_seq > ? ORDER BY update_seq LIMIT ?`,
      [boardId, updateSeq, limit],
    );
    return rows;
  }

  async loadSnapshot(connection, boardId, { boundBytes = false } = {}) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const [rows] = await connection.execute(
      `SELECT revision, through_update_seq AS throughUpdateSeq,
        ${boundBytes ? "IF(OCTET_LENGTH(state_update) <= 8388608, state_update, NULL)" : "state_update"} AS stateUpdate,
        ${boundBytes ? "IF(OCTET_LENGTH(state_vector) <= 4194304, state_vector, NULL)" : "state_vector"} AS stateVector
       FROM board_yjs_snapshots WHERE board_id = ?`,
      [boardId],
    );
    return rows[0] ?? null;
  }

  async saveSnapshot(connection, { boardId, stateUpdate, stateVector, expectedRevision, throughUpdateSeq }) {
    if (!isBoardId(boardId)) throw invalidBoardId();
    const update = asBuffer(stateUpdate);
    if (!(stateVector instanceof Uint8Array)) throw new TypeError("Yjs state vector must be a Uint8Array.");
    if (stateVector.byteLength > 4 * 1024 * 1024) throw new TypeError("Yjs state vector exceeds the 4 MB persistence limit.");
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new TypeError("Invalid snapshot revision.");
    if (!Number.isSafeInteger(throughUpdateSeq) || throughUpdateSeq < 0) throw new TypeError("Invalid Yjs update sequence.");
    const [snapshots] = await connection.execute(
      "SELECT revision, through_update_seq AS throughUpdateSeq FROM board_yjs_snapshots WHERE board_id = ?",
      [boardId],
    );
    const current = snapshots[0];
    const revision = Number(current?.revision ?? 0);
    if (revision !== expectedRevision) {
      const error = new Error("Yjs snapshot revision conflict.");
      error.code = "REVISION_CONFLICT";
      error.status = 409;
      throw error;
    }
    if (throughUpdateSeq < Number(current?.throughUpdateSeq ?? 0)) {
      const error = new Error("Yjs snapshot cannot move behind an existing snapshot.");
      error.code = "REVISION_CONFLICT";
      error.status = 409;
      throw error;
    }
    const [sequenceRows] = await connection.execute(
      "SELECT COALESCE(MAX(update_seq), 0) AS maxUpdateSeq FROM board_yjs_updates WHERE board_id = ?",
      [boardId],
    );
    if (throughUpdateSeq > Number(sequenceRows[0]?.maxUpdateSeq ?? 0)) {
      throw new TypeError("Yjs snapshot includes updates that have not been durably journaled.");
    }
    const nextRevision = revision + 1;
    if (current) {
      const [result] = await connection.execute(
        "UPDATE board_yjs_snapshots SET through_update_seq = ?, state_update = ?, state_vector = ?, revision = ? WHERE board_id = ? AND revision = ?",
        [throughUpdateSeq, update, Buffer.from(stateVector), nextRevision, boardId, revision],
      );
      if (result.affectedRows !== 1) {
        const error = new Error("Yjs snapshot revision conflict.");
        error.code = "REVISION_CONFLICT";
        error.status = 409;
        throw error;
      }
    } else {
      await connection.execute(
        "INSERT INTO board_yjs_snapshots (board_id, revision, through_update_seq, state_update, state_vector) VALUES (?, ?, ?, ?, ?)",
        [boardId, nextRevision, throughUpdateSeq, update, Buffer.from(stateVector)],
      );
    }
    return nextRevision;
  }
}
