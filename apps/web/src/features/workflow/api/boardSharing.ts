const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || '/backend').replace(/\/$/, '');
type Permission = '檢視者' | '編輯者';
export type BoardSharing = {
  accessMode: '團隊成員皆可存取' | '僅限指定成員';
  allowedMembers: string[];
  memberPermissions: Array<{ email: string; permission: Permission }>;
  createdByEmail: string;
  members: Array<{ email: string; role: string }>;
  guests: Array<{ id: string; email: string; permission: Permission; status: string; expiresAt: string; createdAt: string }>;
};
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, { credentials: 'include', cache: 'no-store', ...init });
  const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !payload) throw new Error(payload?.error ?? `分享設定請求失敗（${response.status}）。`);
  return payload;
}
const path = (id: string, action: string) => `/api/boards/${encodeURIComponent(id)}/${action}`;
export const fetchBoardSharing = (id: string) => request<BoardSharing>(path(id, 'sharing'));
export async function updateBoardSharing(id: string, body: Pick<BoardSharing, 'accessMode' | 'allowedMembers' | 'memberPermissions'>) {
  await request(path(id, 'sharing'), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
export async function inviteBoardGuest(id: string, email: string, permission: Permission) {
  await request(path(id, 'guests'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, permission }) });
}
export async function updateBoardGuest(id: string, email: string, permission: Permission) {
  await request(path(id, 'guests'), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, permission }) });
}
export async function revokeBoardGuest(id: string, email: string) {
  await request(`${path(id, 'guests')}?email=${encodeURIComponent(email)}`, { method: 'DELETE' });
}
export type BoardGuestInvitation = { id: string; boardId: string; boardName: string; email: string; permission: Permission; status: string; expiresAt: string };
export const fetchBoardGuestInvitations = async () => (await request<{ invitations: BoardGuestInvitation[] }>('/api/board-guest-invitations')).invitations;
export async function respondBoardGuestInvitation(id: string, action: 'accept' | 'reject') {
  await request(`/api/board-guest-invitations/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
}
