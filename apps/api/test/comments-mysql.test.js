import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import mysql from "mysql2/promise";
import { MysqlBoardRepository } from "../src/boardModules/mysqlBoardRepository.js";
import { MysqlCommentRepository } from "../src/boardModules/mysqlCommentRepository.js";
import { compareCommentRows } from "../src/boardModules/commentProjection.js";

const port = process.env.MYSQL_COMMENT_TEST_PORT;
const database = "overdrive";
const member = "67111111-1111-4111-8111-111111111111";
const other = "67222222-2222-4222-8222-222222222222";
const gone = "67333333-3333-4333-8333-333333333333";
const buyer = "67444444-4444-4444-8444-444444444444";
const missing = "67555555-5555-4555-8555-555555555555";

const row = (boardId, id, threadId = id, changes = {}) => ({
  board_id: boardId, comment_id: id, thread_id: threadId, user_account_id: null,
  author_id: `account:${member}`, author_name: "Ada 🦉", author_avatar: "test",
  body: "**文字**", created_at_ms: 3, edited_at_ms: null, is_deleted: 0,
  point_x: id === threadId ? -1.25 : null, point_y: id === threadId ? 6 : null,
  resolved: id === threadId ? 0 : null, ...changes,
});

const proof = userAccountId => ({ kind: "member", userAccountId, authorId: `account:${userAccountId}` });

test("comment data access against isolated MySQL 8.4 with 004 and payment schema", { skip: !port }, async t => {
  assert.ok(Number(port) >= 1024 && Number(port) !== 3306);
  const password = process.env.MYSQL_COMMENT_TEST_PASSWORD;
  assert.match(password, /^[a-f0-9]{32}$/);
  const pool = mysql.createPool({
    host: "127.0.0.1", port: Number(port), database, user: "probe", password, allowPublicKeyRetrieval: true,
    supportBigNumbers: true, bigNumberStrings: true,
  });
  t.after(() => pool.end());
  const [[info]] = await pool.query("SELECT VERSION() AS version, @@hostname AS host");
  assert.match(info.version, /^8\.4\./);
  assert.equal(info.host, "issue74-comments-isolated");
  const boards = new MysqlBoardRepository(pool);
  const comments = new MysqlCommentRepository();
  const write = (id, before, after, options) => boards.transaction(connection => comments.applyChanges(connection, id, before, after, options));
  const newBoard = async () => {
    const id = randomUUID();
    await pool.execute("INSERT INTO boards (id, created_by_user_id, metadata_json) VALUES (?, ?, '{}')", [id, member]);
    return id;
  };
  for (const id of [member, other, gone, buyer]) {
    await pool.execute("INSERT INTO user_accounts (id, email, display_name) VALUES (?, ?, 'Tester')", [id, `${id}@example.invalid`]);
  }

  await t.test("root-first insert, concurrent replay, no extra writes, and stable paginated queries", async () => {
    const id = await newBoard();
    const otherBoard = await newBoard();
    const root = row(id, "Root");
    const reply = row(id, "Reply", "Root");
    const guest = row(id, "guest", "Root", { author_id: "guest:someone" });
    const second = row(id, "Other", "Other", { resolved: 1 });
    const rows = [reply, root, guest, second];
    const verifiedAuthors = new Map([["Root", proof(member)], ["Reply", proof(other)], ["guest", proof(member)]]);
    const replay = await Promise.all([write(id, [], rows, { verifiedAuthors }), write(id, [], rows, { verifiedAuthors })]);
    assert.deepEqual(replay.map(result => result.inserted).sort(), [0, 4]);
    assert.equal((await comments.getComment(pool, id, "Root")).user_account_id, member);
    assert.equal((await comments.getComment(pool, id, "Reply")).user_account_id, null);
    assert.equal((await comments.getComment(pool, id, "guest")).user_account_id, null);
    const first = await comments.listThread(pool, id, "Root", { limit: 1 });
    const rest = await comments.listThread(pool, id, "Root", { cursor: first.nextCursor, limit: 2 });
    assert.deepEqual([...first.items, ...rest.items].map(item => item.comment_id), ["Reply", "Root", "guest"]);
    assert.equal(rest.nextCursor, null);
    assert.deepEqual((await comments.listComments(pool, id, { resolved: true })).items.map(item => item.comment_id), ["Other"]);
    assert.deepEqual((await comments.listComments(pool, id, { resolved: false })).items.map(item => item.comment_id), ["Root"]);
    assert.deepEqual(await comments.countComments(pool, id), { rows: 4, threads: 2, live: 4, deleted: 0 });
    await assert.rejects(comments.listComments(pool, id, { limit: 501 }), RangeError);
    await assert.rejects(comments.listComments(pool, id, { limit: 0 }), RangeError);
    await assert.rejects(comments.listComments(pool, otherBoard, { cursor: first.nextCursor }), TypeError);
    await write(otherBoard, [], [row(otherBoard, "Root")]);
    assert.equal(await comments.getComment(pool, otherBoard, "Reply"), null);
    assert.equal((await comments.getComment(pool, otherBoard, "Root")).board_id, otherBoard);

    const edited = { ...reply, body: "編輯", edited_at_ms: 42 };
    const resolved = { ...root, resolved: 1 };
    const deleted = { ...guest, body: "", is_deleted: 1 };
    const changed = [edited, resolved, deleted, second];
    assert.deepEqual(await write(id, rows, changed, { verifiedAuthors }), { inserted: 0, updated: 3 });
    assert.deepEqual(await write(id, rows, changed, { verifiedAuthors }), { inserted: 0, updated: 0 });
    assert.equal((await comments.getComment(pool, id, "Root")).user_account_id, member);
    assert.equal((await comments.getComment(pool, id, "Reply")).user_account_id, null);
    assert.deepEqual((await comments.listComments(pool, id, { deleted: true })).items, [deleted]);
    assert.deepEqual(await comments.countComments(pool, id), { rows: 4, threads: 2, live: 3, deleted: 1 });
    assert.equal((await comments.getComment(pool, id, "Reply")).edited_at_ms, 42);
    const reopened = { ...resolved, resolved: 0 };
    const rootDeleted = { ...reopened, body: "", is_deleted: 1 };
    await write(id, changed, [edited, reopened, deleted, second]);
    await write(id, [edited, reopened, deleted, second], [edited, rootDeleted, deleted, second]);
    await assert.rejects(write(id, rows, changed), { code: "COMMENT_PROJECTION_CONFLICT" });
    const actual = (await comments.listComments(pool, id)).items;
    const comparison = compareCommentRows(id, [reply, rootDeleted, second, row(id, "missing")], actual, { includeMembership: false });
    assert.equal(comparison.unchanged.length, 2);
    assert.equal(comparison.different[0].stored.body, "編輯");
    assert.equal(comparison.missing[0].comment_id, "missing");
    assert.equal(comparison.extra[0].comment_id, "guest");
    await comments.applyChanges({ execute() { assert.fail("identical projection must not use SQL"); } }, id, changed, changed);
  });

  await t.test("competing edits with the same previous row serialize and reject the loser", async () => {
    const id = await newBoard();
    const original = row(id, "Root");
    await write(id, [], [original]);
    const winner = { ...original, body: "committed edit", edited_at_ms: 10 };
    const loser = { ...original, body: "conflicting edit", edited_at_ms: 11 };

    const firstWrite = Promise.withResolvers();
    const secondConnection = Promise.withResolvers();
    const allowCommit = Promise.withResolvers();
    const first = boards.transaction(async connection => {
      const result = await comments.applyChanges(connection, id, [original], [winner]);
      firstWrite.resolve(connection.threadId);
      await allowCommit.promise;
      return result;
    });
    first.catch(firstWrite.reject);
    const second = boards.transaction(async connection => {
      secondConnection.resolve(connection.threadId);
      await firstWrite.promise;
      return comments.applyChanges(connection, id, [original], [loser, row(id, "LosingReply", "Root")]);
    });
    second.catch(secondConnection.reject);
    const settled = Promise.allSettled([first, second]);

    try {
      const [owner, contender] = await Promise.all([firstWrite.promise, secondConnection.promise]);
      assert.notEqual(owner, contender);
      let observed = false;
      for (let attempt = 0; attempt < 100 && !observed; attempt++) {
        const [connections] = await pool.query("SHOW FULL PROCESSLIST");
        observed = connections.some(entry => Number(entry.Id) === contender &&
          entry.Info?.includes("SELECT id FROM boards") && entry.Info.includes("FOR UPDATE"));
        if (!observed) await delay(25);
      }
      assert.ok(observed, "the contender must reach the board lock before the first transaction commits");
    } finally {
      allowCommit.resolve();
      await settled;
    }

    const [committed, rejected] = await settled;
    assert.deepEqual(committed, { status: "fulfilled", value: { inserted: 0, updated: 1 } });
    assert.equal(rejected.status, "rejected");
    assert.equal(rejected.reason.code, "COMMENT_PROJECTION_CONFLICT");
    assert.deepEqual((await comments.listComments(pool, id)).items, [winner]);
    assert.equal(await comments.getComment(pool, id, "LosingReply"), null);
  });

  await t.test("explicit reversal preserves tombstone and its thread and author fields", async () => {
    const id = await newBoard();
    const root = row(id, "Root");
    const reply = row(id, "Reply", "Root");
    const tombstone = { ...root, body: "", is_deleted: 1, user_account_id: member };
    await write(id, [], [root, reply], { verifiedAuthors: new Map([["Root", proof(member)]]) });
    await write(id, [root, reply], [tombstone, reply]);
    await assert.rejects(write(id, [tombstone, reply], [root, reply]), { code: "INVALID_COMMENT_PROJECTION" });
    assert.deepEqual(await comments.getComment(pool, id, "Root"), tombstone);
    assert.deepEqual(await comments.getComment(pool, id, "Reply"), reply);
  });

  await t.test("replayed original insertion after deletion preserves the tombstone and null membership", async () => {
    const id = await newBoard();
    const original = row(id, "Root");
    const tombstone = { ...original, body: "", is_deleted: 1 };
    await write(id, [], [original]);
    await write(id, [original], [tombstone]);
    await assert.rejects(write(id, [], [original], { verifiedAuthors: new Map([["Root", proof(member)]]) }),
      { code: "COMMENT_PROJECTION_CONFLICT" });
    assert.deepEqual((await comments.listComments(pool, id)).items, [tombstone]);
    assert.deepEqual(await comments.countComments(pool, id), { rows: 1, threads: 1, live: 0, deleted: 1 });
  });

  await t.test("caller transaction controls commit, complete rollback and SQL error propagation", async () => {
    const id = await newBoard();
    const root = row(id, "Root");
    const reply = row(id, "Reply", "Root", { author_id: `account:${missing}` });
    await assert.rejects(write(id, [], [reply, root], { verifiedAuthors: new Map([["Reply", proof(missing)]]) }),
      { code: "ER_NO_REFERENCED_ROW_2" });
    assert.equal((await comments.countComments(pool, id)).rows, 0);
    await assert.rejects(boards.transaction(async connection => {
      await comments.applyChanges(connection, id, [], [root, reply]);
      assert.equal((await comments.countComments(connection, id)).rows, 2);
      assert.equal((await comments.countComments(pool, id)).rows, 0);
      throw new Error("external rollback");
    }), /external rollback/);
    assert.equal((await comments.countComments(pool, id)).rows, 0);
    await write(id, [], [root, reply]);
    assert.equal((await comments.countComments(pool, id)).rows, 2);
  });

  await t.test("unsafe historical timestamps fail closed instead of losing precision", async () => {
    const id = await newBoard();
    await write(id, [], [row(id, "Root")]);
    await pool.execute("UPDATE comments SET created_at_ms = 9007199254740993 WHERE board_id = ?", [id]);
    await assert.rejects(comments.getComment(pool, id, "Root"), { code: "INVALID_COMMENT_PROJECTION" });
  });

  await t.test("account removal and replays never rebind members; payments can restrict deletion", async () => {
    const id = await newBoard();
    const root = row(id, "Root", "Root", { author_id: `account:${gone}` });
    const paid = row(id, "Paid", "Paid", { author_id: `account:${buyer}` });
    const rows = [root, paid];
    const options = { verifiedAuthors: new Map([["Root", proof(gone)], ["Paid", proof(buyer)]]) };
    await write(id, [], rows, options);
    assert.equal((await comments.getComment(pool, id, "Root")).user_account_id, gone);
    await pool.execute("DELETE FROM user_accounts WHERE id = ?", [gone]);
    await write(id, [], rows, options);
    await write(id, rows, [{ ...root, body: "edited", edited_at_ms: 10 }, paid], options);
    assert.equal((await comments.getComment(pool, id, "Root")).user_account_id, null);
    await pool.execute("INSERT INTO orders (id,user_account_id,idempotency_key,total_amount,environment) VALUES (?,?,'comment-test',100,'stage')", [randomUUID(), buyer]);
    await assert.rejects(pool.execute("DELETE FROM user_accounts WHERE id = ?", [buyer]), { code: "ER_ROW_IS_REFERENCED_2" });
    assert.equal((await comments.getComment(pool, id, "Paid")).user_account_id, buyer);
  });
});
