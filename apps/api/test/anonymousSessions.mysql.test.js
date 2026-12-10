import test from "node:test";
import assert from "node:assert/strict";
import mysql from "mysql2/promise";
import { createAnonymousDevAclAdapter } from "../src/boardModules/anonymousDevAcl.js";
import { assertAnonymousSessionSchema } from "../src/anonymousSessions.js";

// Opt-in only: operator must pre-create and migrate a dedicated test schema.
const enabled = process.env.MYSQL_S2_TEST_HOST === "127.0.0.1" && process.env.MYSQL_S2_TEST_DATABASE === "overdrive_v411_s2_test" &&
  process.env.MYSQL_S2_TEST_USER === "overdrive_v411_s2_test" && Boolean(process.env.MYSQL_S2_TEST_PASSWORD);
test("S2: real MySQL anonymous sessions survive pool restart and expire/revoke", { skip: !enabled }, async () => {
  const opts = { host: "127.0.0.1", port: Number(process.env.MYSQL_S2_TEST_PORT || 3306), database: "overdrive_v411_s2_test",
    user: "overdrive_v411_s2_test", password: process.env.MYSQL_S2_TEST_PASSWORD };
  const env = { NODE_ENV: "development", OVERDRIVE_ANONYMOUS_DEV: "1" };
  const request = cookie => ({ method: "POST", headers: { origin: "http://127.0.0.1:5173", cookie }, socket: { remoteAddress: "127.0.0.1" } });
  const pair = value => value.split(";")[0];
  const ids = [];
  let pool = mysql.createPool(opts);
  try {
    const [[schema]] = await pool.query("SELECT DATABASE() AS db");
    assert.equal(schema.db, opts.database);
    await assertAnonymousSessionSchema(pool);
    let adapter = createAnonymousDevAclAdapter(pool, env);
    const a = await adapter.establishSession(request()); ids.push(a.session.anonymousSessionId);
    const b = await adapter.establishSession(request()); ids.push(b.session.anonymousSessionId);
    assert.notEqual(a.session.anonymousSessionId, b.session.anonymousSessionId);
    await pool.end(); pool = mysql.createPool(opts); adapter = createAnonymousDevAclAdapter(pool, env);
    assert.deepEqual(await adapter.getSession(pool, request(pair(a.cookie))), a.session);
    const restored = await adapter.establishSession(request(pair(a.cookie)));
    assert.deepEqual(restored.session, a.session);
    await pool.execute("UPDATE anonymous_sessions SET expires_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 SECOND) WHERE id = ?", [ids[0]]);
    await pool.execute("UPDATE anonymous_sessions SET revoked_at = UTC_TIMESTAMP(3) WHERE id = ?", [ids[1]]);
    assert.equal(await adapter.getSession(pool, request(pair(a.cookie))), null);
    assert.equal(await adapter.getSession(pool, request(pair(b.cookie))), null);
  } finally {
    // Delete only rows created by this test, never existing rows or tables.
    try { for (const id of ids) await pool.execute("DELETE FROM anonymous_sessions WHERE id = ?", [id]); }
    finally { await pool.end(); }
  }
});
