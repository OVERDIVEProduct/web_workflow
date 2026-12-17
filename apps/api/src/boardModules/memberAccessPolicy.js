import { getAccountSession, getCookie, accountSessionCookie, hashSessionToken } from '../accountSessions.js';
import { createTeamBoardAclAdapter } from './teamBoardAcl.js';

// Formal entry points never resolve an anonymous cookie, even if a legacy grant exists.
export function createMemberBoardAclAdapter(pool) {
  const acl = createTeamBoardAclAdapter(pool);
  return {
    ...acl,
    getSession: (executor, request) => getAccountSession(executor ?? pool, request),
    getBoardRole: (connection, actor) => actor.userId ? acl.getBoardRole(connection, actor) : null,
    authorizeBoard: (connection, actor) => actor.userId ? acl.authorizeBoard(connection, actor) : false,
    authorizeProjectCreate: (connection, actor) => actor.userId ? acl.authorizeProjectCreate(connection, actor) : false,
    listBoards: (connection, actor) => actor.userId ? acl.listBoards(connection, actor) : [],
  };
}

export const isLegacyGuestRoute = pathname => /^\/api\/boards\/[^/]+\/guest-(?:invite|redeem)\/?$/i.test(pathname);
export const isPublicExecutionRoute = pathname => /^\/api\/public(?:\/|$)/i.test(pathname);
export function allowsLocalExecutionDev(env, request) {
  const headers = request.headers ?? {};
  const remote = String(request.socket?.remoteAddress ?? '').replace(/^::ffff:/, '');
  return env.NODE_ENV === 'development' && env.OVERDRIVE_LOCAL_EXECUTION_DEV === '1' &&
    ['127.0.0.1', '::1'].includes(remote) &&
    /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(headers.host ?? '') &&
    (!headers.origin || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(headers.origin)) &&
    !headers['cf-ray'] && !headers['cf-connecting-ip'] && !headers['x-forwarded-host'] && !headers['x-forwarded-for'];
}

export function allowsLocalUnverifiedInvitation(env, request, flag) {
  const headers = request.headers ?? {};
  return env[flag] === '1' &&
    ['127.0.0.1', '::1', 'localhost'].includes(env.API_BIND_HOST ?? '127.0.0.1') &&
    typeof headers.origin === 'string' && headers.origin.length > 0 &&
    !Object.keys(headers).some(key => /^(?:forwarded|x-forwarded-|x-real-ip|cf-|ngrok-|via$)/i.test(key)) &&
    allowsLocalExecutionDev({ ...env, OVERDRIVE_LOCAL_EXECUTION_DEV: '1' }, request);
}

// A successful sign-in replaces the credential in this browser, not sessions on other devices.
export async function revokeReplacedAccountSession(pool, request, rooms) {
  const previous = getCookie(request, accountSessionCookie);
  if (!previous) return;
  const tokenHash = hashSessionToken(previous);
  await pool.execute('DELETE FROM account_sessions WHERE token_hash = ?', [tokenHash]);
  rooms?.closeAccountSession(tokenHash);
}
