import { createHmac, createHash, randomBytes, randomUUID } from 'node:crypto';

export const resetAccepted = () => ({ status: 202, body: { ok: true } });

export function readPasswordResetConfig(env = process.env) {
  const number = (key, fallback, max = 86400000) => {
    const value = Number(env[key] || fallback);
    if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error(`Invalid ${key}`);
    return value;
  };
  return {
    secret: env.PASSWORD_RESET_RATE_SECRET || '',
    requestWindowMs: number('PASSWORD_RESET_REQUEST_WINDOW_MS', 900000),
    emailRequests: number('PASSWORD_RESET_EMAIL_REQUEST_LIMIT', 10),
    ipRequests: number('PASSWORD_RESET_IP_REQUEST_LIMIT', 60),
    mailWindowMs: number('PASSWORD_RESET_MAIL_WINDOW_MS', 3600000),
    emailMails: number('PASSWORD_RESET_EMAIL_MAIL_LIMIT', 3),
    ipMails: number('PASSWORD_RESET_IP_MAIL_LIMIT', 20),
    cooldownMs: number('PASSWORD_RESET_COOLDOWN_MS', 60000),
    maxEntries: number('PASSWORD_RESET_MAX_ENTRIES', 50000, 1000000),
  };
}

// The short, database-scoped mutex bounds cardinality and serializes quota reservations
// across processes. Never hold it, a transaction, or an account lock while calling SMTP.
export async function reservePasswordReset(pool, email, ip, config) {
  if (Buffer.byteLength(config.secret) < 32) throw new Error('Password reset rate secret is required');
  const connection = await pool.getConnection();
  let locked = false;
  try {
    const [[lock]] = await connection.query("SELECT GET_LOCK(CONCAT(DATABASE(), ':password-reset'), 2) AS acquired");
    locked = Number(lock.acquired) === 1;
    if (!locked) return { status: 429, body: { code: 'PASSWORD_RESET_RATE_LIMITED', retryAfter: 2 } };
    // Autocommit housekeeping precedes account transactions to preserve lock order.
    await connection.execute("UPDATE account_password_resets SET delivery_status = 'unknown', delivery_updated_at = CURRENT_TIMESTAMP(3) WHERE delivery_status IN ('pending', 'sending') AND delivery_updated_at < DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 2 MINUTE) LIMIT 1000");
    await connection.execute('DELETE FROM account_password_resets WHERE expires_at < DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 1 DAY) LIMIT 1000');
    await connection.beginTransaction();
    const [[clock]] = await connection.query('SELECT FLOOR(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3)) * 1000) AS now');
    const now = Number(clock.now);
    await connection.execute('DELETE FROM account_password_reset_quotas WHERE expires_at <= ? LIMIT 1000', [now]);
    const [[size]] = await connection.query('SELECT COUNT(*) AS size FROM account_password_reset_quotas');
    let entries = Number(size.size);
    async function quota(scope, subject) {
      const hash = createHmac('sha256', config.secret).update(`${scope}:${subject}`).digest();
      const [rows] = await connection.execute('SELECT * FROM account_password_reset_quotas WHERE scope = ? AND subject_hash = ? FOR UPDATE', [scope, hash]);
      let row = rows[0];
      if (!row) {
        if (entries >= config.maxEntries) return null;
        await connection.execute('INSERT INTO account_password_reset_quotas (scope, subject_hash) VALUES (?, ?)', [scope, hash]);
        entries++;
        row = { request_until: 0, request_count: 0, mail_until: 0, mail_count: 0, next_send_at: 0 };
      }
      row.scope = scope; row.hash = hash;
      if (Number(row.request_until) <= now) { row.request_until = now + config.requestWindowMs; row.request_count = 0; }
      if (Number(row.mail_until) <= now) { row.mail_until = now + config.mailWindowMs; row.mail_count = 0; }
      return row;
    }
    async function save(row) {
      await connection.execute(`UPDATE account_password_reset_quotas SET request_until = ?, request_count = ?, mail_until = ?, mail_count = ?, next_send_at = ?, expires_at = ? WHERE scope = ? AND subject_hash = ?`,
        [row.request_until, row.request_count, row.mail_until, row.mail_count, row.next_send_at,
          Math.max(Number(row.request_until), Number(row.mail_until), Number(row.next_send_at)), row.scope, row.hash]);
    }
    async function finish(result) { await connection.commit(); return result; }
    const source = await quota('ip', ip);
    if (!source || source.request_count >= config.ipRequests) {
      return await finish({ status: 429, body: { code: 'PASSWORD_RESET_RATE_LIMITED', retryAfter: source ? Math.max(1, Math.ceil((Number(source.request_until) - now) / 1000)) : 60 } });
    }
    source.request_count++;
    await save(source);
    if (!email) return await finish(resetAccepted());
    const accountQuota = await quota('email', email);
    if (!accountQuota) return await finish(resetAccepted());
    const allowed = accountQuota.request_count < config.emailRequests;
    accountQuota.request_count = Math.min(accountQuota.request_count + 1, config.emailRequests);
    await save(accountQuota);
    if (!allowed || Number(accountQuota.next_send_at) > now || accountQuota.mail_count >= config.emailMails || source.mail_count >= config.ipMails) return await finish(resetAccepted());
    const [accounts] = await connection.execute('SELECT id, email FROM user_accounts WHERE email = ? FOR UPDATE', [email]);
    const account = accounts[0];
    if (!account) return await finish(resetAccepted());
    // Also respect pre-upgrade links, for which no delivery state or quota exists.
    const [recent] = await connection.execute('SELECT id FROM account_password_resets WHERE user_account_id = ? AND created_at > DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL ? MICROSECOND) LIMIT 1', [account.id, config.cooldownMs * 1000]);
    if (recent.length) return await finish(resetAccepted());
    accountQuota.mail_count++; source.mail_count++;
    accountQuota.next_send_at = now + config.cooldownMs;
    await save(source); await save(accountQuota);
    const token = randomBytes(32).toString('base64url');
    const id = randomUUID();
    await connection.execute(`INSERT INTO account_password_resets (id, user_account_id, token_hash, expires_at, delivery_status, delivery_updated_at) VALUES (?, ?, ?, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE), 'pending', CURRENT_TIMESTAMP(3))`,
      [id, account.id, createHash('sha256').update(token).digest()]);
    return await finish({ ...resetAccepted(), delivery: { id, accountId: account.id, email: account.email, token } });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    if (locked) {
      try { await connection.query("DO RELEASE_LOCK(CONCAT(DATABASE(), ':password-reset'))"); }
      catch { connection.destroy(); }
    }
    connection.release();
  }
}

export async function deliverPasswordReset(pool, delivery, send, record = () => {}) {
  const [claimed] = await pool.execute("UPDATE account_password_resets SET delivery_status = 'sending', delivery_updated_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND consumed_at IS NULL AND expires_at > CURRENT_TIMESTAMP AND delivery_status = 'pending'", [delivery.id]);
  if (!claimed.affectedRows) return;
  let status = 'accepted';
  try { await send(delivery); }
  catch (error) { status = error?.definitelyNotSent === true ? 'failed' : 'unknown'; }
  // A late SMTP completion cannot restore a consumed/revoked token.
  await pool.execute(`UPDATE account_password_resets SET delivery_status = ?, delivery_updated_at = CURRENT_TIMESTAMP(3), consumed_at = CASE WHEN ? = 'failed' THEN COALESCE(consumed_at, CURRENT_TIMESTAMP) ELSE consumed_at END WHERE id = ? AND delivery_status = 'sending'`, [status, status, delivery.id]);
  record({ event: 'password_reset_delivery', outcome: status });
}
