import { randomBytes, randomUUID } from "node:crypto";
import { getCookie, hashSessionToken } from "../../src/accountSessions.js";

export const anonymousSessionCookie = "overdrive_anon";
const maxAge = 30 * 24 * 60 * 60;
const colors = ["#325FE6", "#087F73", "#8B49BD", "#B45309", "#B83280", "#475569"];
const validToken = token => /^[A-Za-z0-9_-]{43}$/.test(token);
const selectActive = `SELECT id, display_name, color FROM anonymous_sessions
  WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP(3)
    AND absolute_expires_at > UTC_TIMESTAMP(3) LIMIT 1`;
const identity = row => ({ id: null, anonymousDev: true, anonymousSessionId: row.id,
  display_name: row.display_name, color: row.color });

export async function getAnonymousSession(pool, request) {
  const token = getCookie(request, anonymousSessionCookie);
  if (!validToken(token)) return null;
  const [rows] = await pool.execute(selectActive, [hashSessionToken(token)]);
  return rows[0] ? identity(rows[0]) : null;
}

// Only the explicitly authorized HTTP bootstrap may issue a credential. WebSocket
// upgrades and execution requests must present an existing, valid credential.
export async function establishAnonymousSession(pool, request, { secure = false } = {}) {
  const previous = getCookie(request, anonymousSessionCookie);
  let token = previous;
  let session = await getAnonymousSession(pool, request);
  if (session) {
    await pool.execute(`UPDATE anonymous_sessions SET last_seen_at = UTC_TIMESTAMP(3),
      expires_at = LEAST(DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 30 DAY), absolute_expires_at)
      WHERE id = ? AND token_hash = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP(3)
        AND absolute_expires_at > UTC_TIMESTAMP(3)`, [session.anonymousSessionId, hashSessionToken(token)]);
    session = await getAnonymousSession(pool, request);
  }
  if (!session) {
    token = randomBytes(32).toString("base64url");
    const id = randomUUID();
    const row = { id, display_name: `匿名-${id.slice(0, 8).toUpperCase()}`,
      color: colors[parseInt(id.slice(0, 8), 16) % colors.length] };
    await pool.execute(`INSERT INTO anonymous_sessions
      (id, token_hash, display_name, color, created_at, last_seen_at, expires_at, absolute_expires_at)
      VALUES (?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3),
        DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 30 DAY), DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 90 DAY))`,
      [id, hashSessionToken(token), row.display_name, row.color]);
    session = identity(row);
  }
  return { session, cookie: `${anonymousSessionCookie}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}` };
}

export async function assertAnonymousSessionSchema(pool) {
  try {
    await pool.query("SELECT id, token_hash, display_name, color, created_at, last_seen_at, expires_at, absolute_expires_at, revoked_at FROM anonymous_sessions LIMIT 0");
  } catch (cause) {
    throw new Error("Anonymous development requires mysql/migrations/002_anonymous_sessions.sql; no automatic database change was made.", { cause });
  }
}

export async function handleAnonymousSessionRequest(req, res, adapter) {
  const reply = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };
  if (!adapter) return reply(404, { error: "Not found" });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });
  try {
    const result = await adapter.establishSession(req);
    if (!result) return reply(403, { error: "匿名開發入口未授權。" });
    res.setHeader("Set-Cookie", result.cookie);
    return reply(200, { id: result.session.anonymousSessionId, displayName: result.session.display_name, color: result.session.color });
  } catch { return reply(503, { error: "匿名工作階段服務暫時無法使用。" }); }
}
