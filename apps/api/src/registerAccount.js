import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
let passwordChecksInProgress = 0;

function isValidEmail(email) {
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
    return { status: 429, body: { error: '目前註冊人數較多，請稍後再試。' } };
  }

  passwordChecksInProgress += 1;
  try {
    const salt = randomBytes(16);
    const key = await deriveKey(password, salt, 64, scryptOptions);
    const passwordHash = `scrypt$32768$8$3$${salt.toString('hex')}$${key.toString('hex')}`;
    const id = randomUUID();
    await pool.execute(
      'INSERT INTO user_accounts (id, email, display_name, password_hash) VALUES (?, ?, ?, ?)',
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
    return { status: 429, body: { error: '帳號驗證忙碌中，請稍後再試。' } };
  }

  passwordChecksInProgress += 1;
  try {
    const [rows] = await pool.execute(
      'SELECT id, email, display_name, password_hash FROM user_accounts WHERE email = ?',
      [email],
    );
    const account = rows[0];
    const hash = /^scrypt\$32768\$8\$3\$([a-f0-9]{32})\$([a-f0-9]{128})$/.exec(account?.password_hash ?? '');
    const salt = hash ? Buffer.from(hash[1], 'hex') : Buffer.alloc(16);
    const key = await deriveKey(password, salt, 64, scryptOptions);
    if (!hash || !timingSafeEqual(key, Buffer.from(hash[2], 'hex'))) return denied;
    return { status: 200, body: { id: account.id, email: account.email, displayName: account.display_name } };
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
      'SELECT id FROM user_accounts WHERE google_sub = ? FOR UPDATE', [googleSub],
    );
    let account = googleRows[0];
    if (account) {
      await connection.execute(
        'UPDATE user_accounts SET email = ?, display_name = ? WHERE id = ?',
        [email, displayName, account.id],
      );
    } else {
      const [emailRows] = await connection.execute(
        'SELECT id, google_sub FROM user_accounts WHERE email = ? FOR UPDATE', [email],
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
          'INSERT INTO user_accounts (id, email, display_name, password_hash, google_sub) VALUES (?, ?, ?, NULL, ?)',
          [account.id, email, displayName, googleSub],
        );
      }
    }
    await connection.commit();
    return { id: account.id, email, displayName };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
