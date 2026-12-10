const apiBaseUrl = (import.meta.env?.VITE_API_BASE_URL || "/backend").replace(/\/$/, "");

export type AnonymousIdentity = { id: string; displayName: string; color: string };
export type BoardSession = { kind: 'local' | 'member' | 'guest' | 'dev'; canCreateServer: boolean; devAvailable: boolean; personal: boolean; principalId?: string | null; displayName?: string | null; identity?: AnonymousIdentity };
let identity: AnonymousIdentity | null = null;
let pending: Promise<AnonymousIdentity | null> | null = null;
export function currentAnonymousIdentity() { return identity; }
export async function getBoardSession(): Promise<BoardSession> {
  const response = await fetch(`${apiBaseUrl}/api/auth/board-session`, { credentials: 'include', cache: 'no-store' });
  if (!response.ok) throw Error(`無法確認伺服器身分（HTTP ${response.status}）。`);
  const next = await response.json() as BoardSession;
  if (!['local','member','guest','dev'].includes(next.kind) || typeof next.canCreateServer !== 'boolean') throw Error('伺服器身分回應格式錯誤。');
  identity = next.identity ?? null;
  return next;
}
export async function ensureAnonymousSession(): Promise<AnonymousIdentity | null> {
  const session = await getBoardSession();
  // The normal unauthenticated/demo/local path never creates a DB session.
  if (!session.devAvailable) return identity;
  if (pending) return pending;
  async function establish() {
    const response = await fetch(`${apiBaseUrl}/api/auth/anonymous-session`, { method: 'POST', credentials: 'include', cache: 'no-store', referrerPolicy: 'same-origin' });
    if (!response.ok) throw Error(`匿名開發工作階段驗證失敗（HTTP ${response.status}）。`);
    const next = await response.json() as AnonymousIdentity;
    if (typeof next.id !== 'string' || typeof next.displayName !== 'string' || !/^#[0-9a-f]{6}$/i.test(next.color)) throw Error('匿名工作階段回傳格式無效。');
    identity = next; return next;
  }
  pending = typeof navigator.locks?.request === 'function' ? navigator.locks.request('overdrive-anonymous-session-bootstrap', establish) : establish();
  try { return await pending; } finally { pending = null; }
}
export async function fetchBoard(url: string, init: RequestInit = {}) {
  await ensureAnonymousSession();
  return fetch(url, { ...init, credentials: 'include', referrerPolicy: 'same-origin' });
}
export async function guestAccess(boardId: string, action: 'invite' | 'redeem' | 'revoke', token?: string) {
  const response = await fetch(`${apiBaseUrl}/api/boards/${encodeURIComponent(boardId)}/guest-${action === 'redeem' ? 'redeem' : 'invite'}`, {
    method: action === 'revoke' ? 'DELETE' : 'POST', credentials: 'include', cache: 'no-store', referrerPolicy: 'same-origin',
    ...(token ? { headers: {'Content-Type':'application/json'}, body: JSON.stringify({token}) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error ?? `訪客操作失敗（HTTP ${response.status}）。`);
  if (action === 'redeem') identity = data as AnonymousIdentity;
  return data as {token?:string; validDays?:number; revoked?:boolean};
}
export async function logoutBoardAccount() {
  const response = await fetch(`${apiBaseUrl}/api/auth/logout`, {method:'POST',credentials:'include',cache:'no-store'});
  if (!response.ok) throw Error('登出失敗，請重新操作。');
  identity = null;
  for (const key of ['overdrive:registered-display-name','overdrive:registered-account-id','overdrive:registered-avatar-version']) localStorage.removeItem(key);
  sessionStorage.removeItem('overdrive:registered-account-details');
}
