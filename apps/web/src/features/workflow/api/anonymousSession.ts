import { metadataRequestTimeoutMs } from './metadataEvents.ts';
import { csrfAwareFetch as fetch } from '../../security/csrf.ts';
import { advanceAccountSessionRevision, confirmAccountSession } from '../../profile/accountSessionStore.ts';

const apiBaseUrl = (import.meta.env?.VITE_API_BASE_URL || "/backend").replace(/\/$/, "");

export type AnonymousIdentity = { id: string; displayName: string; color: string };
export type BoardSession = { kind: 'local' | 'member' | 'guest' | 'dev'; canCreateServer: boolean; devAvailable: boolean; personal: boolean; projectCreateAvailable?: boolean; principalId?: string | null; displayName?: string | null; identity?: AnonymousIdentity };
let identity: AnonymousIdentity | null = null;
let current: BoardSession | null = null;
let generation = 0;
let sessionRequest = 0;
let lastAppliedRequest = 0;
export const boardSessionChanged = 'overdrive:board-session-changed';
export const boardSessionChecking = 'overdrive:board-session-checking';
export const currentBoardSession = () => current;
export function boardPrincipal(session: BoardSession | null | undefined): string | null {
  if (typeof session?.principalId !== "string" || !session.principalId) return null;
  if (session.kind === 'member') return `member:${session.principalId}`;
  if (session.kind === 'dev' && session.devAvailable) return `dev:${session.principalId}`;
  return null;
}
function publishSession(next: BoardSession | null) {
  const changed = boardPrincipal(current) !== boardPrincipal(next) || current?.kind !== next?.kind;
  current = next;
  identity = next?.identity ?? null;
  if (changed && typeof window !== 'undefined') window.dispatchEvent(new Event(boardSessionChanged));
}
export function clearBoardTransientStorage(storage: Storage) {
  // Never remove IndexedDB, board drafts, teams, favourites or user preferences.
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (key && ['overdrive:board-project:', 'overdrive:execution-session:', 'overdrive:active-run:'].some(prefix => key.startsWith(prefix))) storage.removeItem(key);
  }
}
export function invalidateBoardSession(clearTransient = true) {
  generation++;
  pending = null;
  publishSession(null);
  try { if (clearTransient && typeof sessionStorage !== 'undefined') clearBoardTransientStorage(sessionStorage); } catch { /* optional cache */ }
}
let pending: Promise<AnonymousIdentity | null> | null = null;
export function currentAnonymousIdentity() { return identity; }
export class BoardRequestError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
function readBoardSession(signal = AbortSignal.timeout(metadataRequestTimeoutMs)) {
  return fetch(`${apiBaseUrl}/api/auth/board-session`, { credentials: 'include', cache: 'no-store', signal });
}

// Recovery never bootstraps an anonymous identity or publishes a replacement user.
export async function isSameBoardMember(accountId: string, signal: AbortSignal) {
  const response = await readBoardSession(AbortSignal.any([signal, AbortSignal.timeout(metadataRequestTimeoutMs)]));
  if (!response.ok) throw new BoardRequestError('無法確認登入狀態。', response.status);
  const session = await response.json() as BoardSession;
  if (!['local', 'member', 'guest', 'dev'].includes(session?.kind)) throw Error('伺服器身分回應格式錯誤。');
  return session.kind === 'member' && session.principalId === accountId;
}

export function getBoardSession(): Promise<BoardSession> {
  return queryBoardSession(true);
}

async function queryBoardSession(canConfirm: boolean): Promise<BoardSession> {
  const epoch = generation;
  const request = ++sessionRequest;
  const response = await readBoardSession();
  if (epoch !== generation) throw new BoardRequestError("帳號已切換。", 401);
  if (!response.ok) {
    if (request >= lastAppliedRequest && [401, 403].includes(response.status)) {
      // The workspace also checks membership on focus. Let the editor suspend
      // immediately and share one read-only confirmation before unmounting it.
      if (canConfirm && current?.kind === 'member') {
        const confirmation = queryBoardSession(false);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent(boardSessionChecking, { detail: confirmation }));
        }
        return confirmation;
      }
      invalidateBoardSession();
    }
    throw new BoardRequestError(`無法確認伺服器身分（HTTP ${response.status}）。`, response.status);
  }
  const next = await response.json() as BoardSession;
  if (!['local','member','guest','dev'].includes(next.kind) || typeof next.canCreateServer !== 'boolean') throw Error('伺服器身分回應格式錯誤。');
  if (epoch !== generation) throw new BoardRequestError("帳號已切換。", 401);
  const cachedAccount = typeof localStorage !== 'undefined' ? localStorage.getItem('overdrive:registered-account-id') : null;
  if (next.kind === 'member' && next.principalId && cachedAccount && next.principalId !== cachedAccount) {
    invalidateBoardSession();
    throw new BoardRequestError("登入身分已變更，請重新確認帳號。", 401);
  }
  if (request < lastAppliedRequest) {
    if (boardPrincipal(current) !== boardPrincipal(next) || current?.kind !== next.kind) throw new BoardRequestError("登入身分已變更。", 401);
    return current ?? next;
  }
  lastAppliedRequest = request;
  if (boardPrincipal(current) && boardPrincipal(current) !== boardPrincipal(next)) {
    // In-flight board writes/responses from the old principal cannot be applied.
    invalidateBoardSession();
  }
  if (!boardPrincipal(next) && !next.devAvailable) {
    try { if (typeof sessionStorage !== "undefined") clearBoardTransientStorage(sessionStorage); } catch { /* optional cache */ }
  }
  publishSession(next);
  return next;
}
export async function ensureAnonymousSession(): Promise<AnonymousIdentity | null> {
  const session = await getBoardSession();
  // The normal unauthenticated/demo/local path never creates a DB session.
  if (!session.devAvailable || session.kind === "dev" && session.identity) return identity;
  if (pending) return pending;
  const epoch = generation;
  async function establish() {
    const response = await fetch(`${apiBaseUrl}/api/auth/anonymous-session`, { method: 'POST', credentials: 'include', cache: 'no-store', referrerPolicy: 'same-origin' });
    if (!response.ok) throw new BoardRequestError(`匿名開發工作階段驗證失敗（HTTP ${response.status}）。`, response.status);
    const next = await response.json() as AnonymousIdentity;
    if (typeof next.id !== 'string' || typeof next.displayName !== 'string' || !/^#[0-9a-f]{6}$/i.test(next.color)) throw Error('匿名工作階段回傳格式無效。');
    if (epoch !== generation) throw new BoardRequestError("帳號已切換。", 401);
    publishSession({ ...session, kind: 'dev', principalId: next.id, canCreateServer: true, identity: next });
    return next;
  }
  pending = typeof navigator.locks?.request === 'function' ? navigator.locks.request('overdrive-anonymous-session-bootstrap', establish) : establish();
  const request = pending;
  try { return await request; } finally { if (pending === request) pending = null; }
}
export function captureBoardSessionGeneration() { return generation; }
export function assertBoardSessionGeneration(epoch: number) {
  if (epoch !== generation) throw new BoardRequestError("帳號已切換。", 401);
}
export async function fetchBoard(url: string, init: RequestInit = {}) {
  const epoch = generation;
  await ensureAnonymousSession();
  if (epoch !== generation) throw new BoardRequestError("帳號已切換。", 401);
  const response = await fetch(url, { ...init, credentials: 'include', referrerPolicy: 'same-origin' });
  if (epoch !== generation) throw new BoardRequestError("帳號已切換。", 401);
  if (response.status === 401) invalidateBoardSession();
  return response;
}
export async function logoutBoardAccount() {
  const response = await fetch(`${apiBaseUrl}/api/auth/logout`, {method:'POST',credentials:'include',cache:'no-store'});
  if (!response.ok) throw Error('登出失敗，請重新操作。');
  invalidateBoardSession();
  advanceAccountSessionRevision();
  confirmAccountSession(null);
  for (const key of ['overdrive:registered-display-name','overdrive:registered-account-id','overdrive:registered-avatar-version']) localStorage.removeItem(key);
  sessionStorage.removeItem('overdrive:registered-account-details');
  window.dispatchEvent(new Event('overdrive:account-changed'));
}
