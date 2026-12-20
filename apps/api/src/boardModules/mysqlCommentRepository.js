import { commentEvents, notifyComments } from "../commentNotifications.js";
import {
  assertCommentKey, commentColumns, equalCommentRows, planCommentChanges, verifiedCommentAccount,
} from "./commentProjection.js";
import { BoardPersistenceError } from "./errors.js";

const columns = commentColumns.join(", ");
const maxPageSize = 500;
const projectionOnly = { includeMembership: false };
const insert = `INSERT INTO comments (${columns}) VALUES (${commentColumns.map(() => "?").join(", ")})`;
const update = "UPDATE comments SET body = ?, edited_at_ms = ?, is_deleted = ?, resolved = ? WHERE board_id = ? AND comment_id = ?";

function readTimestamp(value) {
  const timestamp = Number(value);
  if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > 8_640_000_000_000_000) {
    throw new BoardPersistenceError("INVALID_COMMENT_PROJECTION", "Stored comment timestamp is out of range.", 422);
  }
  return timestamp;
}

function normalizeRow(row) {
  return {
    ...row,
    created_at_ms: readTimestamp(row.created_at_ms),
    edited_at_ms: row.edited_at_ms === null ? null : readTimestamp(row.edited_at_ms),
  };
}

function conflict(id) {
  return new BoardPersistenceError("COMMENT_PROJECTION_CONFLICT", `Comment state changed or is missing: ${id}.`, 409);
}

/** Every operation uses the supplied executor. Writes require an active caller-owned transaction. */
export class MysqlCommentRepository {
  async getComment(connection, boardId, commentId) {
    assertCommentKey(boardId, "board_id");
    assertCommentKey(commentId, "comment_id");
    const [rows] = await connection.execute(
      `SELECT ${columns} FROM comments WHERE board_id = ? AND comment_id = ?`, [boardId, commentId],
    );
    return rows.length ? normalizeRow(rows[0]) : null;
  }

  /**
   * Root rows (including deleted roots) carry resolution state; deleted filters
   * select tombstones independently. Iterate pages in one transaction for a consistent scan.
   */
  async listComments(connection, boardId, { threadId, resolved, deleted, cursor, limit = 100 } = {}) {
    assertCommentKey(boardId, "board_id");
    if (!Number.isInteger(limit) || limit < 1 || limit > maxPageSize) throw new RangeError("Invalid comment page size.");
    const conditions = ["board_id = ?"];
    const params = [boardId];
    if (threadId !== undefined) {
      assertCommentKey(threadId, "thread_id");
      conditions.push("thread_id = ?");
      params.push(threadId);
    }
    if (resolved !== undefined) {
      if (typeof resolved !== "boolean") throw new TypeError("Invalid resolved filter.");
      conditions.push("root_comment_id IS NOT NULL", "resolved = ?");
      params.push(Number(resolved));
    }
    if (deleted !== undefined) {
      if (typeof deleted !== "boolean") throw new TypeError("Invalid deleted filter.");
      conditions.push("is_deleted = ?");
      params.push(Number(deleted));
    }
    if (cursor !== undefined) {
      if (!cursor || cursor.board_id !== boardId ||
          !Number.isSafeInteger(cursor.created_at_ms) || cursor.created_at_ms < 0 ||
          (threadId !== undefined && threadId !== cursor.thread_id)) throw new TypeError("Invalid comment cursor.");
      assertCommentKey(cursor.thread_id, "cursor thread_id");
      assertCommentKey(cursor.comment_id, "cursor comment_id");
      // Expand the lexicographic comparison so MySQL can start at the
      // composite index range rather than scanning each preceding page.
      conditions.push("(thread_id > ? OR (thread_id = ? AND (created_at_ms > ? OR (created_at_ms = ? AND comment_id > ?))))");
      params.push(cursor.thread_id, cursor.thread_id, cursor.created_at_ms, cursor.created_at_ms, cursor.comment_id);
    }
    const [rows] = await connection.execute(
      `SELECT ${columns} FROM comments WHERE ${conditions.join(" AND ")}
       ORDER BY thread_id, created_at_ms, comment_id LIMIT ?`, [...params, limit + 1],
    );
    const items = rows.slice(0, limit).map(normalizeRow);
    const last = items.at(-1);
    const nextCursor = rows.length > limit ? {
      board_id: last.board_id, thread_id: last.thread_id, created_at_ms: last.created_at_ms, comment_id: last.comment_id,
    } : null;
    return { items, nextCursor };
  }

  // Includes tombstones by default. Keep original thread ID fixed across pages.
  listThread(connection, boardId, threadId, { cursor, limit } = {}) {
    assertCommentKey(threadId, "thread_id");
    return this.listComments(connection, boardId, { threadId, cursor, limit });
  }

  /** Count rows, root rows, live messages, and tombstones respectively. */
  async countComments(connection, boardId) {
    assertCommentKey(boardId, "board_id");
    const [[row]] = await connection.execute(
      `SELECT COUNT(*) AS rows_total, COUNT(root_comment_id) AS threads_total,
              COUNT(CASE WHEN is_deleted = 0 THEN 1 END) AS live_total,
              COUNT(CASE WHEN is_deleted = 1 THEN 1 END) AS deleted_total
       FROM comments WHERE board_id = ?`, [boardId],
    );
    return { rows: Number(row.rows_total), threads: Number(row.threads_total), live: Number(row.live_total), deleted: Number(row.deleted_total) };
  }

  /**
   * An equal target is a replay. A different target must match the known
   * previous projection before it can change. Missing rows require reconciliation.
   */
  async applyChanges(connection, boardId, before, after, { verifiedAuthors = new Map(), actorId, updateSeq } = {}) {
    const { missing, different } = planCommentChanges(boardId, before, after);
    const result = { inserted: 0, updated: 0 };
    if (!missing.length && !different.length) return result;

    // Serialize writers per board, including the first write to an empty board.
    const [boards] = await connection.execute("SELECT id FROM boards WHERE id = ? AND deleted_at IS NULL FOR UPDATE", [boardId]);
    if (!boards.length) throw conflict(boardId);

    const pendingInserts = [];
    const pendingUpdates = [];
    for (const row of missing) {
      const current = await this.#lockComment(connection, row);
      if (!current) pendingInserts.push(row);
      else if (!equalCommentRows(row, current, projectionOnly)) throw conflict(row.comment_id);
    }
    for (const { expected, stored } of different) {
      const current = await this.#lockComment(connection, expected);
      if (current && equalCommentRows(expected, current, projectionOnly)) continue;
      if (!current || !equalCommentRows(stored, current, projectionOnly)) throw conflict(expected.comment_id);
      pendingUpdates.push(expected);
    }

    // The self-FK is immediate. A reply in this batch can reference a new root.
    pendingInserts.sort((a, b) => Number(b.comment_id === b.thread_id) - Number(a.comment_id === a.thread_id));
    for (const row of pendingInserts) {
      const account = verifiedCommentAccount(row, verifiedAuthors);
      await connection.execute(insert, commentColumns.map(key => key === "user_account_id" ? account : row[key]));
      result.inserted++;
    }
    for (const row of pendingUpdates) {
      await connection.execute(update, [row.body, row.edited_at_ms, row.is_deleted, row.resolved, boardId, row.comment_id]);
      result.updated++;
    }
    if (actorId && updateSeq) {
      const changed = new Set(pendingUpdates.map(row => row.comment_id));
      await notifyComments(connection, boardId, actorId, updateSeq,
        commentEvents(pendingInserts, different.filter(({ expected }) => changed.has(expected.comment_id))));
    }
    return result;
  }

  async historicalPageSize(connection, boardId, maxProjectedBytes) {
    const [[row]] = await connection.execute(
      `SELECT COALESCE(MAX(OCTET_LENGTH(body) + OCTET_LENGTH(author_name) + OCTET_LENGTH(author_id)
                           + COALESCE(OCTET_LENGTH(author_avatar), 0)), 0) AS maxBytes
       FROM comments WHERE board_id = ?`, [boardId],
    );
    // Allow for keys, timestamps, and result framing, including the lookahead row.
    const maxRowBytes = Math.max(Number(row.maxBytes), maxProjectedBytes) + 1024;
    return Math.max(1, Math.min(100, Math.floor(2 * 1024 * 1024 / maxRowBytes) - 1));
  }

  /** Insert only the validated missing rows while the caller holds the board lock. */
  async insertHistoricalMissing(connection, rows) {
    const tuple = `(${commentColumns.map(() => "?").join(", ")})`;
    for (const roots of [true, false]) {
      let batch = [];
      let bytes = 0;
      const flush = async () => {
        if (!batch.length) return;
        const values = batch.map(() => tuple).join(", ");
        await connection.execute(`INSERT INTO comments (${columns}) VALUES ${values}`, batch.flat());
        batch = [];
        bytes = 0;
      };
      for (const row of rows) {
        if ((row.comment_id === row.thread_id) !== roots) continue;
        const values = commentColumns.map(key => key === "user_account_id" ? null : row[key]);
        const size = Buffer.byteLength(JSON.stringify(values));
        if (batch.length === 100 || bytes + size > 1024 * 1024) await flush();
        batch.push(values);
        bytes += size;
      }
      await flush();
    }
  }

  // Use a current read even if the caller already established a transaction snapshot.
  async #lockComment(connection, { board_id, comment_id }) {
    const [rows] = await connection.execute(
      `SELECT ${columns} FROM comments WHERE board_id = ? AND comment_id = ? FOR UPDATE`, [board_id, comment_id],
    );
    return rows.length ? normalizeRow(rows[0]) : null;
  }
}
