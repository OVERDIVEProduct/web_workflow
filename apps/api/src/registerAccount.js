import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
let passwordChecksInProgress = 0;

export async function registerAccount(pool, body) {
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const displayName = typeof body?.displayName === 'string' ? body.displayName.trim() : '';
  const password = body?.password;
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { status: 400, body: { error: '請輸入有效的 Email。' } };
  }
  if (!displayName || displayName.length > 40) {
    return { status: 400, body: { error: '暱稱須為 1 至 40 個字元。' } };
  }
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    return { status: 400, body: { error: '密碼須為 12 至 128 個字元。' } };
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
  if (!email || email.length > 254 || typeof password !== 'string' || password.length < 12 || password.length > 128) {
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
