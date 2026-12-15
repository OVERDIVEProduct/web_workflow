import test from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { validateCommentUpdate } from "../src/boardModules/commentAccess.js";
import { compareCommentRows, planCommentChanges, projectComments, verifiedCommentAccount } from "../src/boardModules/commentProjection.js";

const member = "11111111-1111-4111-8111-111111111111";
const author = { id: `account:${member}`, name: "Ada 你好", avatar: "頭像" };
const message = (id, overrides) => ({ id, author, body: "**你好** Hello 🦉", createdAt: 3, editedAt: 5, ...overrides });
function thread(id = "Root", messages = [message("Root"), message("Reply"), message("reply")]) {
  const doc = new Y.Doc();
  doc.getMap("commentThreads").set(id, new Y.Map([
    ["point", { x: -1.25, y: 4 }],
    ["resolved", false],
    ["messages", new Y.Map(messages.map(item => [item.id, item]))],
    ["deletions", new Y.Map()],
  ]));
  return doc;
}
const rawThread = doc => doc.getMap("commentThreads").get("Root");
const project = doc => projectComments("Board", doc);

test("projects a decoded Yjs update preserving Markdown, Unicode, author, coordinates and times", () => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(thread()));
  const rows = project(doc);
  assert.deepEqual(rows.map(row => row.comment_id), ["Root", "Reply", "reply"]);
  assert.deepEqual(rows[0], {
    board_id: "Board", comment_id: "Root", thread_id: "Root", user_account_id: null,
    author_id: author.id, author_name: author.name, author_avatar: author.avatar,
    body: "**你好** Hello 🦉", point_x: -1.25, point_y: 4, resolved: 0, is_deleted: 0,
    created_at_ms: 3, edited_at_ms: 5,
  });
  assert.ok(rows.slice(1).every(row => row.thread_id === "Root" && row.point_x === null && row.point_y === null && row.resolved === null));
  assert.equal(projectComments("Other", doc)[0].board_id, "Other");
});

function markDeleted(doc, id) {
  const record = rawThread(doc);
  const messages = record.get("messages");
  messages.set(id, { ...messages.get(id), body: "" });
  record.get("deletions").set(id, true);
}

test("retains a deleted root with live replies, and an entirely hidden thread", () => {
  const doc = thread();
  const original = project(doc);
  markDeleted(doc, "Root");
  assert.deepEqual(project(doc), [{ ...original[0], body: "", is_deleted: 1 }, ...original.slice(1)]);
  markDeleted(doc, "Reply");
  markDeleted(doc, "reply");
  assert.deepEqual(project(doc), original.map(item => ({ ...item, is_deleted: 1, body: "" })));
});

for (const id of ["Root", "Reply"]) {
  test(`rejects nonempty deleted ${id} content without leaking it`, () => {
    const doc = thread();
    rawThread(doc).get("deletions").set(id, true);
    assert.throws(() => project(doc), {
      code: "INVALID_COMMENT_PROJECTION",
      message: `Deleted comment must have empty content (board Board, thread Root, comment ${id}).`,
    });
    assert.equal(rawThread(doc).get("messages").get(id).body, message(id).body);
  });
}

test("checks malformed tombstones inside an entirely hidden thread", () => {
  const doc = thread();
  markDeleted(doc, "Root");
  markDeleted(doc, "Reply");
  rawThread(doc).get("deletions").set("reply", true);
  assert.throws(() => project(doc), {
    code: "INVALID_COMMENT_PROJECTION",
    message: "Deleted comment must have empty content (board Board, thread Root, comment reply).",
  });
});

test("matches collaboration validation for both valid and malformed tombstones", () => {
  const sessionAuthor = { id: author.id, name: author.name };
  const before = thread("Root", [message("Root", { author: sessionAuthor }), message("Reply", { author: sessionAuthor })]);
  const candidate = new Y.Doc();
  Y.applyUpdate(candidate, Y.encodeStateAsUpdate(before));
  const actor = { userId: member, displayName: author.name };
  markDeleted(candidate, "Root");
  assert.doesNotThrow(() => validateCommentUpdate(before, candidate, actor));
  assert.equal(project(candidate)[0].is_deleted, 1);

  rawThread(candidate).get("deletions").set("Reply", true);
  assert.throws(() => validateCommentUpdate(before, candidate, actor), {
    code: "COMMENT_ACCESS", message: "Deleted comment must have empty content.",
  });
  assert.throws(() => project(candidate), { code: "INVALID_COMMENT_PROJECTION" });
});

test("rejects an explicit tombstone reversal in an incremental plan", () => {
  const doc = thread();
  const original = project(doc);
  markDeleted(doc, "Root");
  assert.throws(() => planCommentChanges("Board", project(doc), original), { code: "INVALID_COMMENT_PROJECTION" });
});

test("malformed historical tombstones cannot be normalized into a match with SQL", () => {
  const history = thread();
  markDeleted(history, "Root");
  const sql = project(history);
  const messages = rawThread(history).get("messages");
  messages.set("Root", { ...messages.get("Root"), body: "unexpected historical body" });
  assert.throws(() => compareCommentRows("Board", project(history), sql), { code: "INVALID_COMMENT_PROJECTION" });
  assert.equal(messages.get("Root").body, "unexpected historical body");
});

test("resolution and reopening change only the root; no changes and unrelated maps do not write", () => {
  const doc = thread();
  const before = project(doc);
  rawThread(doc).set("resolved", true);
  const resolved = project(doc);
  assert.deepEqual(planCommentChanges("Board", before, resolved).different.map(pair => pair.expected.comment_id), ["Root"]);
  rawThread(doc).set("resolved", false);
  assert.equal(planCommentChanges("Board", resolved, project(doc)).different[0].expected.resolved, 0);
  doc.getMap("nodes").set("node", 1);
  assert.equal(planCommentChanges("Board", before, project(doc)).unchanged.length, 3);
  const empty = new Y.Doc();
  assert.deepEqual(project(empty), []);
  assert.equal(empty.share.has("commentThreads"), false);
});

test("reports missing, unchanged, differing and extra rows without overwriting", () => {
  const rows = project(thread());
  const stored = [rows[0], { ...rows[1], body: "other" }, { ...rows[2], comment_id: "extra" }];
  const comparison = compareCommentRows("Board", rows, stored);
  assert.equal(comparison.unchanged[0].comment_id, "Root");
  assert.equal(comparison.missing[0].comment_id, "reply");
  assert.equal(comparison.different[0].stored.body, "other");
  assert.equal(comparison.extra[0].comment_id, "extra");
  assert.throws(() => compareCommentRows("Board", rows, stored.slice(1)), /Missing root/);
  assert.throws(() => planCommentChanges("Board", rows, rows.slice(0, 2)), /history disappeared/);
});

test("accepts only per-message trusted member evidence; guest and matching account prefix alone are insufficient", () => {
  const [row] = project(thread());
  const evidence = { kind: "member", userAccountId: member, authorId: author.id };
  assert.equal(verifiedCommentAccount(row, new Map()), null);
  assert.equal(verifiedCommentAccount(row, new Map([["Reply", evidence]])), null);
  assert.equal(verifiedCommentAccount(row, new Map([["Root", { ...evidence, kind: "guest" }]])), null);
  assert.equal(verifiedCommentAccount(row, new Map([["Root", evidence]])), member);
  assert.equal(verifiedCommentAccount({ ...row, author_id: "guest:one" }, new Map([["Root", evidence]])), null);
  const doc = thread("Root", [message("Root", { user_account_id: member, boardId: "Other" })]);
  assert.equal(project(doc)[0].user_account_id, null);
  assert.equal(project(doc)[0].board_id, "Board");
});

const malformed = {
  "invalid ID": doc => rawThread(doc).get("messages").set("bad id", message("bad id")),
  "overlong ID": doc => rawThread(doc).get("messages").set("a".repeat(129), message("a".repeat(129))),
  "missing root": doc => rawThread(doc).get("messages").delete("Root"),
  "cross-thread duplicate": doc => doc.getMap("commentThreads").set("Other", new Y.Map([
    ["point", { x: 1, y: 1 }], ["resolved", true], ["deletions", new Y.Map()],
    ["messages", new Y.Map([["Other", message("Other")], ["Reply", message("Reply")]])],
  ])),
  "nonfinite coordinate": doc => rawThread(doc).set("point", { x: Infinity, y: 0 }),
  "nonboolean resolution": doc => rawThread(doc).set("resolved", 1),
  "nonboolean deletion": doc => rawThread(doc).get("deletions").set("Reply", false),
  "orphan deletion": doc => rawThread(doc).get("deletions").set("Missing", true),
  "invalid timestamp": doc => rawThread(doc).get("messages").set("Root", message("Root", { editedAt: -1 })),
  "invalid body": doc => rawThread(doc).get("messages").set("Root", message("Root", { body: [] })),
  "oversized UTF-8 name": doc => rawThread(doc).get("messages").set("Root", message("Root", { author: { ...author, name: "漢".repeat(22_000) } })),
};
for (const [name, damage] of Object.entries(malformed)) {
  test(`rejects ${name}`, () => {
    const doc = thread();
    damage(doc);
    assert.throws(() => project(doc), { code: "INVALID_COMMENT_PROJECTION" });
  });
}

test("resolve and reopen require owner authorization, ordinary replies do not", () => {
  const actor = { userId: member, displayName: author.name };
  const sessionAuthor = { id: author.id, name: author.name };
  for (const resolved of [true, false]) {
    const before = thread();
    rawThread(before).set("resolved", !resolved);
    const candidate = thread();
    rawThread(candidate).set("resolved", resolved);
    assert.equal(validateCommentUpdate(before, candidate, actor).requiresOwner, true);
    assert.throws(() => validateCommentUpdate(before, candidate, { anonymousSessionId: "guest" }), { status: 403 });
  }
  const before = thread();
  const candidate = thread();
  rawThread(candidate).get("messages").set("New", message("New", { author: sessionAuthor }));
  assert.equal(validateCommentUpdate(before, candidate, actor).requiresOwner, false);
});

test("a stale reply cannot unhide a fully deleted discussion, but live replies keep it open", () => {
  const actor = { userId: member, displayName: author.name };
  const before = thread(), candidate = thread();
  for (const doc of [before, candidate]) markDeleted(doc, "Root");
  rawThread(candidate).get("messages").set("New", message("New", { author: { id: author.id, name: author.name } }));
  assert.doesNotThrow(() => validateCommentUpdate(before, candidate, actor));
  for (const doc of [before, candidate]) for (const id of ["Reply", "reply"]) markDeleted(doc, id);
  assert.throws(() => validateCommentUpdate(before, candidate, actor), { status: 403 });
});
