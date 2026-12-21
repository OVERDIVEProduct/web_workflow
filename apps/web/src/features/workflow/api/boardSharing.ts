import { getRegisteredAccountId } from '../../profile/api/registrationApi.ts';
const apiBaseUrl = (import.meta.env?.VITE_API_BASE_URL || '/backend').replace(/\/$/, '');
type Permission = '檢視者' | '編輯者';
export type BoardInviteDuration = '24h' | '3d' | '7d' | '30d' | 'forever';
export type BoardSharing = {
  accountId: string;
  teamId: string | null;
  accessMode: '團隊成員皆可存取' | '僅限指定成員';
  allowedMembers: string[];
  allowedMemberIds: string[];
  memberPermissions: Array<{ userId: string; email: string; permission: Permission }>;
  createdByEmail: string;
  creatorId: string;
  staleRules: Array<{userId: string; email: string}>;
  members: Array<{ userId: string; email: string; role: string }>;
  guests: Array<{ id: string; userId: string; email: string; permission: Permission; status: string; expiresAt: string | null; createdAt: string }>;
};
async function request<T>(path: string, method = 'GET', body: object = {}, expected?: string): Promise<T> {
  const id=getRegisteredAccountId();
  if(!id||expected&&id!==expected)throw new Error('會員工作階段已變更，請重新整理。');
  const response = await fetch(`${apiBaseUrl}${path}`, { credentials: 'include', cache: 'no-store', method,
    ...(method==='GET'?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,expectedAccountId:id})}) });
  const payload = await response.json().catch(() => null) as (T & { error?: string; accountId?: string }) | null;
  if(getRegisteredAccountId()!==id)throw new Error('會員已切換。');
  if (!response.ok || !payload) throw Object.assign(new Error(payload?.error ?? `分享設定請求失敗（${response.status}）。`), { status: response.status });
  if(payload.accountId!==id)throw new Error('會員工作階段已變更，請重新整理。');
  return payload;
}
const path = (id: string, action: string) => `/api/boards/${encodeURIComponent(id)}/${action}`;
export const fetchBoardSharing = (id: string,expected?:string) => request<BoardSharing>(path(id, 'sharing'),'GET',{},expected);
export async function updateBoardSharing(id: string, body: Pick<BoardSharing, 'accessMode' | 'allowedMemberIds' | 'memberPermissions'>,expected:string) {
  await request(path(id, 'sharing'),'PUT',body,expected);
}
export async function inviteBoardGuest(id: string, email: string, permission: Permission,duration:BoardInviteDuration,expected:string) {
  await request(path(id, 'guests'),'POST',{email,permission,duration},expected);
}
export async function updateBoardGuest(id: string, invitationId: string, permission: Permission,expected:string) {
  await request(path(id, 'guests')+'/'+encodeURIComponent(invitationId),'PUT',{permission},expected);
}
export async function revokeBoardGuest(id: string, invitationId: string,expected:string) {
  await request(path(id, 'guests')+'/'+encodeURIComponent(invitationId),'DELETE',{},expected);
}
export type BoardGuestInvitation = { id: string; boardId: string; boardName: string; email: string; permission: Permission; status: string; expiresAt: string | null };
export const fetchBoardGuestInvitations = async (expected?:string) => (await request<{ invitations: BoardGuestInvitation[] }>('/api/board-guest-invitations','GET',{},expected)).invitations;
export async function respondBoardGuestInvitation(id: string, action: 'accept' | 'reject',expected:string) {
  await request(`/api/board-guest-invitations/${encodeURIComponent(id)}/${action}`,'POST',{},expected);
}
