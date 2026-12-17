import { isDeepStrictEqual } from "node:util";
import * as Y from "yjs";
import { BoardPersistenceError } from "./errors.js";

export const commentColumns = Object.freeze([
  "board_id", "comment_id", "thread_id", "user_account_id",
  "author_id", "author_name", "author_avatar", "body",
  "point_x", "point_y", "resolved", "is_deleted", "created_at_ms", "edited_at_ms",
]);

const maxTime = 8_640_000_000_000_000;
const validTime = value => Number.isSafeInteger(value) && value >= 0 && value <= maxTime;
const validPoint = value => Number.isFinite(value) && !Object.is(value, -0);
const record = value => value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
const fits = (value, bytes) => typeof value === "string" && value.isWellFormed() && Buffer.byteLength(value) <= bytes;
const flag = value => value === 0 || value === 1;
const accountId = value => fits(value, 144) && [...value].length === 36 && !value.endsWith(" ");

function invalid(message) {
  throw new BoardPersistenceError("INVALID_COMMENT_PROJECTION", message, 422);
}

export function assertCommentKey(value, field) {
  if (typeof value !== "string" || !/^[A-Za-z0-9-]{1,128}$/.test(value)) invalid(`Invalid ${field}.`);
}

function indexRows(boardId, rows) {
  assertCommentKey(boardId, "board_id");
  const index = new Map();
  for (const row of rows) {
    if (!record(row) || row.board_id !== boardId) invalid("Comment belongs to a different board.");
    assertCommentKey(row.comment_id, "comment_id");
    assertCommentKey(row.thread_id, "thread_id");
    if (index.has(row.comment_id)) invalid(`Duplicate comment ID: ${row.comment_id}.`);
    const root = row.comment_id === row.thread_id;
    if (!fits(row.author_id, 512) || !row.author_id || [...row.author_id].length > 128 ||
        !fits(row.author_name, 65_535) || !row.author_name.trim() ||
        (row.author_avatar !== null && !fits(row.author_avatar, 16_777_215)) ||
        (row.user_account_id !== null && !accountId(row.user_account_id)) ||
        !fits(row.body, 16_777_215) || !flag(row.is_deleted) ||
        (row.is_deleted ? row.body !== "" : !row.body.trim()) ||
        !validTime(row.created_at_ms) || (row.edited_at_ms !== null && !validTime(row.edited_at_ms)) ||
        (root ? !validPoint(row.point_x) || !validPoint(row.point_y) || !flag(row.resolved)
          : row.point_x !== null || row.point_y !== null || row.resolved !== null)) {
      invalid(`Invalid data for comment ${row.comment_id}.`);
    }
    index.set(row.comment_id, row);
  }
  for (const row of index.values()) {
    if (index.get(row.thread_id)?.thread_id !== row.thread_id) invalid(`Missing root for comment ${row.comment_id}.`);
  }
  return index;
}

/** Read raw Yjs maps, including tombstones and threads hidden by the UI. */
export function projectComments(boardId, doc) {
  assertCommentKey(boardId, "board_id");
  if (!(doc instanceof Y.Doc)) invalid("A Yjs document is required.");
  const rows = [];
  // getMap on an absent section would create it, even for a non-comment update.
  if (!doc.share.has("commentThreads")) return rows;
  for (const [threadId, thread] of doc.getMap("commentThreads")) {
    assertCommentKey(threadId, "thread_id");
    if (!(thread instanceof Y.Map)) invalid(`Invalid thread ${threadId}.`);
    const messages = thread.get("messages");
    const deletions = thread.get("deletions");
    const point = thread.get("point");
    const resolved = thread.get("resolved");
    if (!(messages instanceof Y.Map) || !(deletions instanceof Y.Map) || !messages.has(threadId) ||
        !record(point) || !Number.isFinite(point.x) || !Number.isFinite(point.y) || typeof resolved !== "boolean") {
      invalid(`Invalid thread or missing root: ${threadId}.`);
    }
    for (const [id, deleted] of deletions) {
      if (deleted !== true || !messages.has(id)) invalid(`Invalid deletion in thread ${threadId}.`);
    }
    for (const [id, message] of messages) {
      assertCommentKey(id, "comment_id");
      if (!record(message) || message.id !== id || !record(message.author) ||
          !fits(message.body, 16_777_215)) invalid(`Invalid message in thread ${threadId}.`);
      const root = id === threadId;
      const deleted = deletions.has(id);
      if (deleted && message.body !== "") {
        invalid(`Deleted comment must have empty content (board ${boardId}, thread ${threadId}, comment ${id}).`);
      }
      rows.push({
        board_id: boardId, comment_id: id, thread_id: threadId, user_account_id: null,
        author_id: message.author.id, author_name: message.author.name, author_avatar: message.author.avatar ?? null,
        body: message.body, point_x: root ? point.x + 0 : null, point_y: root ? point.y + 0 : null,
        resolved: root ? Number(resolved) : null, is_deleted: Number(deleted),
        created_at_ms: message.createdAt, edited_at_ms: message.editedAt === undefined ? null : message.editedAt,
      });
      if (message.editedAt === null) invalid(`Invalid edit timestamp for comment ${id}.`);
    }
  }
  indexRows(boardId, rows);
  return rows;
}

export function equalCommentRows(left, right, { includeMembership = true } = {}) {
  return commentColumns.every(key => (!includeMembership && key === "user_account_id") ||
    isDeepStrictEqual(left[key], right[key]));
}

/** Full comparison is diagnostic only. It never chooses an overwrite policy. */
export function compareCommentRows(boardId, expected, stored, options) {
  const wanted = indexRows(boardId, expected);
  const actual = indexRows(boardId, stored);
  const result = { missing: [], unchanged: [], different: [], extra: [] };
  for (const [id, row] of wanted) {
    const existing = actual.get(id);
    if (!existing) result.missing.push(row);
    else if (equalCommentRows(row, existing, options)) result.unchanged.push(row);
    else result.different.push({ expected: row, stored: existing });
  }
  for (const [id, row] of actual) if (!wanted.has(id)) result.extra.push(row);
  return result;
}

const immutable = ["thread_id", "author_id", "author_name", "author_avatar", "created_at_ms", "point_x", "point_y"];

export function planCommentChanges(boardId, before, after) {
  const changes = compareCommentRows(boardId, after, before, { includeMembership: false });
  if (changes.extra.length) invalid("Comment history disappeared from the source. Reconciliation is required.");
  for (const { expected, stored } of changes.different) {
    if (immutable.some(key => !isDeepStrictEqual(expected[key], stored[key])) ||
        (stored.is_deleted && !expected.is_deleted) ||
        (stored.is_deleted && expected.edited_at_ms !== stored.edited_at_ms)) {
      invalid(`Invalid change to existing comment ${expected.comment_id}.`);
    }
  }
  return changes;
}

/** The map is supplied by trusted server code, with evidence tied to a new message ID. */
export function verifiedCommentAccount(row, verifiedAuthors) {
  const author = verifiedAuthors.get(row.comment_id);
  if (!author || author.kind !== "member" || !accountId(author.userAccountId) ||
      author.authorId !== row.author_id || row.author_id !== `account:${author.userAccountId}`) return null;
  return author.userAccountId;
}
