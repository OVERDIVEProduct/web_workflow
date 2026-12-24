import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
let passwordChecksInProgress = 0;

async function createPasswordHash(password) {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, 64, scryptOptions);
  return `scrypt$32768$8$3$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function matchesPassword(password, storedHash) {
  const hash = /^scrypt\$32768\$8\$3\$([a-f0-9]{32})\$([a-f0-9]{128})$/.exec(storedHash ?? '');
  const salt = hash ? Buffer.from(hash[1], 'hex') : Buffer.alloc(16);
  const key = await deriveKey(password, salt, 64, scryptOptions);
  return Boolean(hash && timingSafeEqual(key, Buffer.from(hash[2], 'hex')));
}

export function isValidEmail(email) {
  if (email.length > 254) return false;
  const [localPart, domain] = email.split('@');
  if (!localPart || localPart.length > 64 || !domain || localPart.startsWith('.') ||
      localPart.endsWith('.') || localPart.includes('..')) return false;
  return /^[A-Z0-9._%+-]+@(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+[A-Z]{2,}$/i.test(email);
}

function getRegistrationPasswordError(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 32) {
    return '密碼須為 8 至 32 個字元。';
  }
  if (!/[A-Z]/.test(password)) return '密碼須包含至少一個大寫英文字母。';
  if (!/[a-z]/.test(password)) return '密碼須包含至少一個小寫英文字母。';
  if (!/[0-9]/.test(password)) return '密碼須包含至少一個數字。';
  return null;
}

function hashResetToken(token) {
  return createHash('sha256').update(token, 'utf8').digest();
}

export async function requestPasswordReset(pool, body) {
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const accepted = { status: 202, body: { ok: true } };
  if (!isValidEmail(email)) return accepted;

  const [rows] = await pool.execute('SELECT id, email FROM user_accounts WHERE email = ?', [email]);
  const account = rows[0];
  if (!account) return accepted;

  const token = randomBytes(32).toString('base64url');
  await pool.execute('DELETE FROM account_password_resets WHERE user_account_id = ?', [account.id]);
  await pool.execute(
    'INSERT INTO account_password_resets (id, user_account_id, token_hash, expires_at) VALUES (?, ?, ?, ?)',
    [randomUUID(), account.id, hashResetToken(token), new Date(Date.now() + 15 * 60_000)],
  );
  return { ...accepted, delivery: { accountId: account.id, email: account.email, token } };
}

export async function resetAccountPassword(pool, body) {
  const token = typeof body?.token === 'string' ? body.token : '';
  const newPassword = body?.newPassword;
  const passwordError = getRegistrationPasswordError(newPassword);
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return { status: 400, body: { error: '重設連結無效或已失效。' } };
  if (passwordError) return { status: 400, body: { error: passwordError } };
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      'SELECT id, user_account_id FROM account_password_resets WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > CURRENT_TIMESTAMP FOR UPDATE',
      [hashResetToken(token)],
    );
    const reset = rows[0];
    if (!reset) {
      await connection.rollback();
      return { status: 400, body: { error: '重設連結無效或已失效。' } };
    }
    const passwordHash = await createPasswordHash(newPassword);
    await connection.execute('UPDATE user_accounts SET password_hash = ? WHERE id = ?', [passwordHash, reset.user_account_id]);
    await connection.execute('UPDATE account_password_resets SET consumed_at = CURRENT_TIMESTAMP WHERE id = ?', [reset.id]);
    await connection.execute('DELETE FROM account_sessions WHERE user_account_id = ?', [reset.user_account_id]);
    await connection.execute('DELETE FROM account_password_resets WHERE user_account_id = ? AND id <> ?', [reset.user_account_id, reset.id]);
    await connection.commit();
    return { status: 200, body: { ok: true } };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function registerAccount(pool, body) {
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const displayName = typeof body?.displayName === 'string' ? body.displayName.trim() : '';
  const password = body?.password;
  if (!isValidEmail(email)) {
    return { status: 400, body: { error: '請輸入有效的 Email。' } };
  }
  if (!displayName || displayName.length > 40) {
    return { status: 400, body: { error: '暱稱須為 1 至 40 個字元。' } };
  }
  const passwordError = getRegistrationPasswordError(password);
  if (passwordError) {
    return { status: 400, body: { error: passwordError } };
  }
  if (passwordChecksInProgress >= 4) {
    return { status: 429, body: { code: 'AUTH_BUSY', retryAfter: 1 } };
  }

  passwordChecksInProgress += 1;
  try {
    const passwordHash = await createPasswordHash(password);
    const id = randomUUID();
    await pool.execute(
      'INSERT INTO user_accounts (id, email, display_name, password_hash, onboarding_stage) VALUES (?, ?, ?, ?, \'home\')',
      [id, email, displayName, passwordHash],
    );
    return { status: 201, body: { id, email, displayName } };
  } catch (error) {
    if (error?.code === 'ER_DUP_ENTRY') {
      return { status: 409, body: { error: '此 Email 已被註冊。' } };
    }
    throw error;
  } finally {
    passwordChecksInProgress -= 1;
  }
}

export async function verifyAccount(pool, body) {
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = body?.password;
  const denied = { status: 401, body: { error: 'Email 或密碼不正確。' } };
  // Keep sign-in compatible with accounts created before the newer registration rules.
  if (!email || email.length > 254 || typeof password !== 'string' || password.length < 1 || password.length > 128) {
    return denied;
  }
  if (passwordChecksInProgress >= 4) {
    return { status: 429, body: { code: 'AUTH_BUSY', retryAfter: 1 } };
  }

  passwordChecksInProgress += 1;
  try {
    const [rows] = await pool.execute(
      'SELECT id, email, display_name, password_hash FROM user_accounts WHERE email = ?',
      [email],
    );
    const account = rows[0];
    if (!await matchesPassword(password, account?.password_hash)) return denied;
    return { status: 200, body: { id: account.id, email: account.email, displayName: account.display_name } };
  } finally {
    passwordChecksInProgress -= 1;
  }
}

export async function updateAccountPassword(pool, accountId, body) {
  const newPassword = body?.newPassword;
  const passwordError = getRegistrationPasswordError(newPassword);
  if (passwordError) return { status: 400, body: { error: passwordError } };
  if (newPassword !== body?.confirmPassword) {
    return { status: 400, body: { error: '新密碼與確認密碼不一致。' } };
  }
  if (passwordChecksInProgress >= 4) {
    return { status: 429, body: { error: '目前帳號操作較多，請稍後再試。' } };
  }

  passwordChecksInProgress += 1;
  try {
    const [rows] = await pool.execute('SELECT password_hash FROM user_accounts WHERE id = ?', [accountId]);
    if (!rows.length) return { status: 404, body: { error: '找不到帳號。' } };
    const currentHash = rows[0].password_hash;
    if (currentHash && !await matchesPassword(body?.currentPassword ?? '', currentHash)) {
      return { status: 401, body: { error: '目前密碼不正確。' } };
    }
    const passwordHash = await createPasswordHash(newPassword);
    await pool.execute('UPDATE user_accounts SET password_hash = ? WHERE id = ?', [passwordHash, accountId]);
    return { status: 200, body: { ok: true } };
  } finally {
    passwordChecksInProgress -= 1;
  }
}

export async function upsertGoogleAccount(pool, { googleSub, email: rawEmail, displayName: rawDisplayName }) {
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  const displayName = Array.from(typeof rawDisplayName === 'string' ? rawDisplayName.trim() : '')
    .slice(0, 40).join('') || email.split('@')[0].slice(0, 40);
  if (typeof googleSub !== 'string' || !googleSub || !isValidEmail(email) || !displayName) {
    throw new Error('Google returned incomplete account information');
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [googleRows] = await connection.execute(
      'SELECT id, google_verified_at FROM user_accounts WHERE google_sub = ? FOR UPDATE', [googleSub],
    );
    let account = googleRows[0];
    if (account) {
      await connection.execute(
        'UPDATE user_accounts SET email = ?, display_name = ? WHERE id = ?',
        [email, displayName, account.id],
      );
    } else {
      const [emailRows] = await connection.execute(
        'SELECT id, google_sub, google_verified_at FROM user_accounts WHERE email = ? FOR UPDATE', [email],
      );
      account = emailRows[0];
      if (account) {
        if (account.google_sub && account.google_sub !== googleSub) {
          throw new Error('This email is linked to another Google account');
        }
        await connection.execute(
          'UPDATE user_accounts SET google_sub = ?, display_name = ? WHERE id = ?',
          [googleSub, displayName, account.id],
        );
      } else {
        account = { id: randomUUID() };
        await connection.execute(
          'INSERT INTO user_accounts (id, email, display_name, password_hash, google_sub, onboarding_stage) VALUES (?, ?, ?, NULL, ?, \'home\')',
          [account.id, email, displayName, googleSub],
        );
      }
    }
    await connection.commit();
    return { id: account.id, email, displayName, googleVerifiedAt: account.google_verified_at ?? null };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
