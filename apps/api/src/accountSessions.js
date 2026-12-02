import { createHash, randomBytes } from 'node:crypto';

export const accountSessionCookie = 'overdrive_account_session';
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
