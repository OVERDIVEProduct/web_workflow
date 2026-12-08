import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";
import {
  createComment, deleteComment, editComment, getCommentStore, readCommentThreads,
  replyToComment, resolveComment,
} from "../src/features/workflow/comments/commentStore.ts";

const ada = { id: "ada", name: "Ada" };
const lin = { id: "lin", name: "Lin" };
const sync = (source, target) => Y.applyUpdate(target, Y.encodeStateAsUpdate(source, Y.encodeStateVector(target)));

test("board coordinates, author-only management and root deletion preserve replies", () => {
  const board = new Y.Doc();
  const comments = getCommentStore(board);
  const point = { x: -120.25, y: 409 };
  assert.equal(createComment(comments, ada, point, "   "), undefined);
  const id = createComment(comments, ada, point, " **Hello** ");
  replyToComment(comments, id, lin, "  ");
  replyToComment(comments, id, lin, "Hi");
  editComment(comments, id, id, lin.id, "forbidden");
  deleteComment(comments, id, id, lin.id);
  assert.equal(readCommentThreads(comments)[0].root.body, "**Hello**");
  editComment(comments, id, id, ada.id, "**Edited**");
  assert.ok(readCommentThreads(comments)[0].root.editedAt);
  resolveComment(comments, id, true);
  assert.equal(readCommentThreads(comments)[0].resolved, true);
  resolveComment(comments, id, false);
  deleteComment(comments, id, id, ada.id);
  const [thread] = readCommentThreads(comments);
  assert.deepEqual(thread.point, point);
  assert.equal(thread.root.deleted, true);
  assert.equal(thread.root.body, "");
  assert.equal(thread.replies[0].body, "Hi");
  deleteComment(comments, id, thread.replies[0].id, lin.id);
  assert.deepEqual(readCommentThreads(comments), []);
  board.destroy();
});

test("concurrent replies, reconnect, independent rooms and graph undo", () => {
  const first = new Y.Doc();
  const second = new Y.Doc();
  const otherBoard = new Y.Doc();
  const restored = new Y.Doc();
  const nodes = first.getMap("nodes");
  const undo = new Y.UndoManager(nodes);
  nodes.set("node", "graph");
  const initial = getCommentStore(first);
  const peer = getCommentStore(second);
  const id = createComment(initial, ada, { x: 40, y: 50 }, "Root");
  sync(first, second);
  replyToComment(initial, id, ada, "first reply");
  replyToComment(peer, id, lin, "second reply");
  resolveComment(peer, id, true);
  sync(first, second);
  sync(second, first);
  assert.deepEqual(readCommentThreads(initial), readCommentThreads(peer));
  assert.deepEqual(readCommentThreads(initial)[0].replies.map(reply => reply.body).sort(), ["first reply", "second reply"]);
  undo.undo();
  assert.equal(nodes.size, 0);
  assert.equal(readCommentThreads(initial)[0].replies.length, 2);
  assert.deepEqual(readCommentThreads(getCommentStore(otherBoard)), []);
  sync(first, restored);
  assert.deepEqual(readCommentThreads(getCommentStore(restored)), readCommentThreads(initial));
  for (const doc of [first, second, otherBoard, restored]) doc.destroy();
});

test("a concurrent edit cannot restore a deleted message", () => {
  const first = new Y.Doc();
  const second = new Y.Doc();
  const comments = getCommentStore(first);
  const peer = getCommentStore(second);
  const id = createComment(comments, ada, { x: 0, y: 0 }, "Root");
  replyToComment(comments, id, lin, "Reply");
  sync(first, second);
  deleteComment(comments, id, id, ada.id);
  editComment(peer, id, id, ada.id, "Updated offline");
  sync(second, first);
  sync(first, second);
  assert.equal(readCommentThreads(peer)[0].root.deleted, true);
  assert.equal(readCommentThreads(peer)[0].root.body, "");
  assert.deepEqual(readCommentThreads(comments), readCommentThreads(peer));
  first.destroy();
  second.destroy();
});

test("a stale composer cannot reply after receiving a resolved update", () => {
  const first = new Y.Doc();
  const second = new Y.Doc();
  const comments = getCommentStore(first);
  const peer = getCommentStore(second);
  const id = createComment(comments, ada, { x: 10, y: 20 }, "Root");
  sync(first, second);
  resolveComment(comments, id, true);
  sync(first, second);
  assert.equal(replyToComment(peer, id, lin, "Rejected"), false);
  assert.equal(readCommentThreads(peer)[0].replies.length, 0);
  resolveComment(comments, id, false);
  sync(first, second);
  assert.equal(replyToComment(peer, id, lin, "Accepted"), true);
  first.destroy();
  second.destroy();
});
