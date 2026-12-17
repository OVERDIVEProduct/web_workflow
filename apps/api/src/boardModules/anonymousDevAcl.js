import { establishAnonymousSession, getAnonymousSession } from "../anonymousSessions.js";

const LOOPBACK = new Set(["127.0.0.1", "::1"]);
function originOf(value) {
  try { return new URL(value).origin; } catch { return ""; }
}
export function isAnonymousDevEnabled(env = process.env) {
  return env.OVERDRIVE_ANONYMOUS_DEV === "1" && env.NODE_ENV === "development";
}

export function createAnonymousDevAclAdapter(pool, env = process.env) {
  if (!isAnonymousDevEnabled(env)) throw new Error("Anonymous development access is disabled or cannot run in production.");
  const allowedIps = new Set((env.OVERDRIVE_ANONYMOUS_DEV_ALLOWED_IPS ?? "").split(",").map(value => value.trim()).filter(Boolean));
  const allowedOrigins = new Set((env.OVERDRIVE_ANONYMOUS_DEV_ALLOWED_ORIGINS ?? "").split(",").map(value => value.trim()).filter(Boolean));
  if (!allowedOrigins.size) allowedOrigins.add("http://127.0.0.1:5173");

  function isTrustedRequest(request) {
    const headers = request.headers ?? {};
    const origin = headers.origin;
    const remote = String(request.socket?.remoteAddress ?? "").replace(/^::ffff:/, "");
    if (!LOOPBACK.has(remote)) return false;
    if (origin && (!allowedOrigins.has(origin) || originOf(origin) !== origin)) return false;
    const effectiveOrigin = origin || originOf(headers.referer);
    if (effectiveOrigin && !allowedOrigins.has(effectiveOrigin)) return false;
    const cloudflare = Boolean(headers["cf-ray"] || headers["cf-connecting-ip"]);
    if (cloudflare) {
      // Trust CF headers only at the loopback-bound gateway behind our tunnel.
      const ip = typeof headers["cf-connecting-ip"] === "string" ? headers["cf-connecting-ip"].trim() : "";
      return Boolean(headers["cf-ray"] && ip && allowedIps.has(ip) && effectiveOrigin && allowedOrigins.has(effectiveOrigin));
    }
    // Remote origins must come via the configured Cloudflare ingress.
    if (effectiveOrigin && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(effectiveOrigin).hostname)) return false;
    return true;
  }

  async function activePrincipal(connection, anonymousSessionId) {
    if (typeof anonymousSessionId !== "string" || !anonymousSessionId) return false;
    const [rows] = await connection.execute(`SELECT id FROM anonymous_sessions
      WHERE id = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP(3)
        AND absolute_expires_at > UTC_TIMESTAMP(3) LIMIT 1`, [anonymousSessionId]);
    return rows.length === 1;
  }

  return {
    allowedOrigins: [...allowedOrigins],
    isTrustedRequest,
    async getSession(_pool, request) {
      return isTrustedRequest(request) ? getAnonymousSession(pool, request) : null;
    },
    async establishSession(request) {
      if (request.method !== "POST" || !request.headers?.origin || !isTrustedRequest(request)) return null;
      return establishAnonymousSession(pool, request, { secure: request.headers.origin.startsWith("https:") });
    },
    async authorizeBoard(connection, { boardId, anonymousSessionId }) {
      if (!await activePrincipal(connection, anonymousSessionId)) return false;
      const [rows] = await connection.execute("SELECT id FROM boards WHERE id = ? AND deleted_at IS NULL AND project_id IS NULL AND direct_team_id IS NULL AND created_by_user_id IS NULL", [boardId]);
      return rows.length === 1;
    },
    async authorizeProjectCreate(connection, { anonymousSessionId }) { return activePrincipal(connection, anonymousSessionId); },
  };
}
