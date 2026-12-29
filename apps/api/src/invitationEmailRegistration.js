import { getAccountSession, isMemberSession } from './accountSessions.js';
import { isValidEmail } from './registerAccount.js';
import { createAuthRateLimiter } from './security/authRateLimiter.js';

// One per-account allowance across all teams and projects on this API process.
const limiter = createAuthRateLimiter({
  config: { maxEntries: 5000, invitationEmail: { windowMs: 60000, account: 30 } },
});

export async function checkInvitationRegistration({ pool, req, actor, body, repository, id }) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!isValidEmail(email) || Object.keys(body).some(key => key !== 'email' && key !== 'expectedAccountId')) {
    throw Object.assign(Error('請輸入單一完整 Email。'), { status: 400 });
  }
  if (!limiter.reserve('invitationEmail', 'account', actor.id).allowed) {
    throw Object.assign(Error('查詢過於頻繁，請稍後再試。'), { status: 429 });
  }
  // The request body can arrive after the original session expired or changed.
  const fresh = await getAccountSession(pool, req);
  if (!isMemberSession(fresh) || fresh.id !== actor.id || fresh.email !== actor.email) {
    throw Object.assign(Error('會員工作階段已變更。'), { status: 401 });
  }
  await repository.requireInvitationManager(fresh, id);
  const [rows] = await pool.execute('SELECT 1 FROM user_accounts WHERE email=? LIMIT 1', [email]);
  return { registered: rows.length > 0, accountId: fresh.id };
}
