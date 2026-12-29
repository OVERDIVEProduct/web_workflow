import { getRegisteredAccountId } from '../../profile/api/registrationApi.ts';
import { csrfAwareFetch as fetch, CsrfOriginError } from '../../security/csrf.ts';
const apiBaseUrl = (import.meta.env?.VITE_API_BASE_URL || '/backend').replace(/\/$/, '');
export type Member = { userId: string; name: string; email: string; avatar?: string; currentRole?: string | null };
export type AccessRequest = Member & {
  id: string;
  permission: Permission;
  reason: string;
  createdAt: string;
  projectAccessRequired?: boolean;
};
export type Permission = '檢視者' | '編輯者';
export type BoardInviteDuration = '24h' | '3d' | '7d' | '30d' | 'forever';
export type BoardSharing = {
  accountId: string;
  boardName: string;
  version: string;
  teamId: string | null;
  projectId?: string | null;
  accessMode: '團隊成員皆可存取' | '僅限指定成員';
  allowedMembers: string[];
  allowedMemberIds: string[];
  memberPermissions: Array<{ userId: string; email: string; permission: Permission | 'blocked' }>;
  createdByEmail: string;
  creatorId: string;
  staleRules: Array<{ userId: string; email: string }>;
  requests: AccessRequest[];
  members: Array<Member & { role: string; source?: 'team' | 'project' | 'personal'; teamMember?: boolean }>;
  guests: Array<
    Member & {
      id: string;
      userId: string;
      email: string;
      permission: Permission;
      status: string;
      expiresAt: string | null;
      createdAt: string;
    }
  >;
};
async function request<T>(path: string, method = 'GET', body: object = {}, expected?: string, signal?: AbortSignal): Promise<T> {
  const id = getRegisteredAccountId();
  if (!id || (expected && id !== expected)) throw new Error('會員工作階段已變更，請重新整理。');
  const timeout = AbortSignal.timeout(12000);
  const response = await fetch(`${apiBaseUrl}${path}`, {
    credentials: 'include',
    cache: 'no-store',
    method,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    ...(method === 'GET'
      ? {}
      : {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...body, expectedAccountId: id }),
        }),
  }).catch(error => {
    if (error instanceof CsrfOriginError) throw error;
    throw new Error('目前無法連線，請稍後重新確認分享設定。');
  });
  const payload = (await response.json().catch(() => null)) as (T & { error?: string; accountId?: string }) | null;
  if (getRegisteredAccountId() !== id) throw new Error('會員已切換。');
  if (!response.ok || !payload)
    throw Object.assign(
      new Error(
        response.status >= 500 ? '伺服器暫時異常，請稍後重試。' : (payload?.error ?? '目前無法確認分享設定。'),
      ),
      {
        status: response.status,
      },
    );
  if (payload.accountId !== id) throw new Error('會員工作階段已變更，請重新整理。');
  return payload;
}
const path = (id: string, action: string) => `/api/boards/${encodeURIComponent(id)}/${action}`;
export const fetchBoardSharing = (id: string, expected?: string) =>
  request<BoardSharing>(path(id, 'sharing'), 'GET', {}, expected);
export async function updateBoardSharing(
  id: string,
  body: Pick<BoardSharing, 'accessMode' | 'allowedMemberIds' | 'memberPermissions' | 'version'>,
  expected: string,
) {
  await request(path(id, 'sharing'), 'PUT', body, expected);
}
// Match the registration form. Never send a name or a partial address to the server.
export function invitationEmail(value: string) {
  const email = value.trim().toLowerCase();
  const local = email.split('@', 1)[0];
  if (email.length > 254 || local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..'))
    return '';
  return /^[a-z0-9._%+-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(email) ? email : '';
}
export async function checkBoardRegistration(id: string, value: string, expected: string, signal: AbortSignal) {
  const email = invitationEmail(value);
  if (!email) throw new Error('請輸入有效的 Email。');
  const { registered } = await request<{ registered: boolean }>(
    path(id, 'email-registration'), 'POST', { email }, expected, signal,
  );
  if (typeof registered !== 'boolean') throw new Error('暫時無法確認會員資格，請稍後再試。');
  return registered;
}
export async function inviteBoardGuest(
  id: string,
  value: string,
  permission: Permission,
  duration: BoardInviteDuration,
  expected: string,
) {
  const email = invitationEmail(value);
  if (!email) throw new Error('請輸入有效的 Email。');
  await request(path(id, 'guests'), 'POST', { email, permission, duration }, expected);
}
export async function updateBoardGuest(
  id: string,
  invitationId: string,
  permission: Permission,
  expected: string,
  expectedStatus: string,
  expectedRole: Permission,
) {
  await request(
    path(id, 'guests') + '/' + encodeURIComponent(invitationId),
    'PUT',
    { permission, expectedStatus, expectedRole },
    expected,
  );
}
export async function revokeBoardGuest(
  id: string,
  invitationId: string,
  expected: string,
  expectedStatus: string,
  expectedRole: Permission,
) {
  await request(
    path(id, 'guests') + '/' + encodeURIComponent(invitationId),
    'DELETE',
    { expectedStatus, expectedRole },
    expected,
  );
}
export type BoardGuestInvitation = {
  id: string;
  boardId: string;
  boardName: string;
  inviterName?: string;
  projectName?: string;
  avatar?: string;
  createdAt: string;
  email: string;
  permission: Permission;
  status: string;
  expiresAt: string | null;
};
export const fetchBoardGuestInvitations = async (expected?: string) =>
  (await request<{ invitations: BoardGuestInvitation[] }>('/api/board-guest-invitations', 'GET', {}, expected))
    .invitations;
export async function respondBoardGuestInvitation(
  id: string,
  action: 'accept' | 'reject',
  expected: string,
  expectedRole?: Permission,
) {
  return request<{ boardId: string }>(
    `/api/board-guest-invitations/${encodeURIComponent(id)}/${action}`,
    'POST',
    { expectedRole },
    expected,
  );
}

export const myRequest = (id: string, account: string) =>
  request<{ request: { id: string; permission: Permission } | null; invitationId: string | null; projectAccessRequired?: boolean }>(
    path(id, 'access-requests'),
    'GET',
    {},
    account,
  );
export const askAccess = (id: string, account: string, permission: Permission, reason: string) =>
  request(path(id, 'access-requests'), 'POST', { permission, reason }, account);
export const decideAccess = (
  id: string,
  account: string,
  requestId: string,
  decision: 'approve' | 'reject' | 'cancel',
) => request(path(id, 'access-requests') + '/' + encodeURIComponent(requestId), 'POST', { decision }, account);
