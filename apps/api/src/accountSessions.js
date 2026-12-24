import { diagnostic } from "./diagnostics/log.js";
import { createHash, randomBytes } from 'node:crypto';
import { cookieNames } from './security/cookies.js';

export const accountSessionCookie = cookieNames.session;
export const accountSessionMaxAge = 30 * 24 * 60 * 60;

export function getCookie(req, name) {
  const value = req.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(`${name}=`))?.slice(name.length + 1);
  if (!value) return '';
  try { return decodeURIComponent(value); } catch { return ''; }
}

export function hashSessionToken(token) {
  return createHash('sha256').update(token).digest();
}

export async function createAccountSession(pool, accountId) {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + accountSessionMaxAge * 1000);
  await pool.execute('DELETE FROM account_sessions WHERE expires_at <= CURRENT_TIMESTAMP');
  await pool.execute(
    'INSERT INTO account_sessions (token_hash, user_account_id, expires_at) VALUES (?, ?, ?)',
    [tokenHash, accountId, expiresAt],
  );
  return { token, tokenHash };
}

export async function getAccountSession(pool, req) {
  const token = getCookie(req, accountSessionCookie);
  if (!token) return null;
  const tokenHash = hashSessionToken(token);
  const [rows] = await pool.execute(
    `SELECT u.id, u.email, u.display_name, u.password_hash,
            (u.avatar_data IS NOT NULL) AS has_avatar, s.token_hash
     FROM account_sessions s
     JOIN user_accounts u ON u.id = s.user_account_id
     WHERE s.token_hash = ? AND s.expires_at > CURRENT_TIMESTAMP LIMIT 1`,
    [tokenHash],
  );
  return rows[0] ? { ...rows[0], tokenHash } : null;
}

export function isMemberSession(session) {
  return typeof session?.id === "string" && session.id.length > 0 && !session.anonymousDev && !session.anonymousGuest;
}

export function isSameBoardPrincipal(expected, current) {
  if (!expected || !current) return false;
  if (expected.anonymousDev || expected.anonymousGuest) {
    return Boolean(expected.anonymousSessionId)
      && current.anonymousSessionId === expected.anonymousSessionId
      && Boolean(current.anonymousDev) === Boolean(expected.anonymousDev)
      && Boolean(current.anonymousGuest) === Boolean(expected.anonymousGuest)
      && current.id === expected.id;
  }
  return isMemberSession(expected) && isMemberSession(current) && current.id === expected.id
    && (!Buffer.isBuffer(expected.tokenHash)
      || (Buffer.isBuffer(current.tokenHash) && expected.tokenHash.equals(current.tokenHash)));
}

export async function authorizeBoardSession({ adapter, getSession, connection, request, expected, boardId, action, revalidate = adapter.revalidateReads === true }) {
  const session = revalidate ? await getSession(connection, request) : expected;
  if (!isSameBoardPrincipal(expected, session)) { diagnostic("acl.session_mismatch",{boardId,status:401},"warn"); return false; }
  const allowed = await adapter.authorizeBoard(connection, {
    userId: session.id, email: session.email, anonymousSessionId: session.anonymousSessionId, boardId, action,
  });
  if(!allowed)diagnostic("acl.denied",{boardId,status:403},"warn");
  return allowed;
}
