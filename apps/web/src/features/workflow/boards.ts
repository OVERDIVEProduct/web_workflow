import { validateBoardName, checkNameResponse } from '../resourceNames.ts';
import { getRegisteredAccountId } from "../profile/api/registrationApi.ts";
import { csrfAwareFetch as fetch } from '../security/csrf.ts';
import { addLocalDocument, removeLocalDocument } from "./localBoardStore.ts";
import { fetchBoard, getBoardSession, BoardRequestError } from "./api/anonymousSession.ts";
import { boardMode, normalizeServerBoard, ServerBoardCatalogue, visibleLocalBoards, type Board } from './boardState.ts';
import { metadataRequestTimeoutMs } from './api/metadataEvents.ts';
import type { WorkflowDocument } from './types/workflow';
export type { Board } from './boardState.ts';
const storageKey = 'overdrive:boards';
const legacyServerKey = 'overdrive:server-boards';
const knownServerKey = 'overdrive:known-server-board-ids';
const serverDeletedKey = 'overdrive:server-deleted-boards';
const hiddenKey = 'overdrive:deleted-boards';
const namesKey = 'overdrive:board-names';
export const boardsChanged = 'overdrive:boards-changed';
export const boardStorageChanged = 'overdrive:server-board-change';
const apiBaseUrl = (import.meta.env?.VITE_API_BASE_URL || '/backend').replace(/\/$/, '');
const demoBoard: Board = { id: 'demo', name: '示範工作流程', owner: 'demo', ownerName: 'Connor', createdAt: 0, storage: 'demo' };
const server = new ServerBoardCatalogue();
const known = new Set<string>();
let pending: Promise<Board[]> | null = null;
let catalogueAccount: string | null | undefined;
let cataloguePrincipal: string | undefined;
function checkCatalogueAccount() {
  const account = getRegisteredAccountId();
  if (catalogueAccount !== account) {
    server.resolve(server.begin(), []);
    catalogueAccount = account;
    cataloguePrincipal = undefined;
    pending = null;
  }
  return account;
}
function scopedKey(key: string) {
  const accountId = getRegisteredAccountId();
  return accountId && [storageKey, hiddenKey, namesKey].includes(key) ? key + ":account:" + accountId : key;
}
function read<T>(key: string, fallback: T): T { try { return JSON.parse(localStorage.getItem(scopedKey(key)) ?? 'null') ?? fallback; } catch { return fallback; } }
function readArray<T>(key: string): T[] { const value = read<unknown>(key, []); return Array.isArray(value) ? value as T[] : []; }
function names() { const value = read<unknown>(namesKey, {}); return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, string> : {}; }
function emit() { window.dispatchEvent(new Event(boardsChanged)); }
function knownServerIds() {
  for (const id of [...readArray<string>(knownServerKey), ...readArray<string>(serverDeletedKey)]) if (typeof id === 'string') known.add(id);
  for (const row of readArray<Board>(legacyServerKey)) if (typeof row?.id === 'string') known.add(row.id);
  for (const row of readArray<Board>(storageKey)) if (typeof row?.id === 'string' && (row.storage === 'server' || row.id.startsWith('board-'))) known.add(row.id);
  return known;
}
function rememberServerIds(ids: string[]) {
  knownServerIds(); for (const id of ids) known.add(id);
  // Cache identity only, not an old authorized list. Cache failure cannot undo a server commit.
  try { const value = JSON.stringify([...known].sort()); if (localStorage.getItem(knownServerKey) !== value) localStorage.setItem(knownServerKey, value); /* S10: retain historical server catalogue until reviewed backup. */ } catch { /* server remains authoritative */ }
}
function notifyServerMutation() { try { localStorage.setItem(boardStorageChanged, crypto.randomUUID()); } catch { /* other tabs poll */ } emit(); }
export function getBoards(): Board[] {
  checkCatalogueAccount();
  const rows = server.current(); const knownIds = knownServerIds();
  const hidden = new Set(readArray<string>(hiddenKey)); const localNames = names();
  return [...rows, ...visibleLocalBoards(readArray<Board>(storageKey), knownIds, hidden, localNames), { ...demoBoard, name: typeof localNames.demo === "string" ? localNames.demo : demoBoard.name }];
}
// Formal UI never offers legacy local or demo documents. Their data stays intact for S10.
export function getFormalBoards(): Board[] { checkCatalogueAccount(); return server.current(); }
export function resetServerBoards() { server.resolve(server.begin(), []); catalogueAccount = getRegisteredAccountId(); cataloguePrincipal = undefined; pending = null; emit(); }
function updateFavorite(boardId: string, isFavorite: boolean) {
  const rows = server.current();
  server.resolve(server.begin(), rows.map(board => board.id === boardId ? { ...board, isFavorite } : board));
  emit();
}
export async function refreshBoardsFromServer(force = false): Promise<Board[]> {
  const account = checkCatalogueAccount();
  if (force) { server.begin(); pending = null; }
  if (pending) return pending;
  const epoch = server.begin();
  const request = (async () => {
    try {
      const session = await getBoardSession();
      if (checkCatalogueAccount() !== account || !server.isCurrent(epoch)) return server.current();
      // A successful session check can identify a changed/expired principal before list retrieval.
      const principal = `${session.kind}:${session.principalId ?? ''}`;
      if (session.kind === 'local' || session.kind === 'guest' || (cataloguePrincipal !== undefined && cataloguePrincipal !== principal)) {
        server.fail(epoch, true); emit();
      }
      if (account && session.kind === 'member' && session.principalId && session.principalId !== account) {
        throw new BoardRequestError('登入身分已變更，請重新確認帳號。', 401);
      }
      cataloguePrincipal = principal;
      const url = `${apiBaseUrl}/api/boards`;
      const init: RequestInit = { credentials: 'include', cache: 'no-store', referrerPolicy: 'same-origin', signal: AbortSignal.timeout(metadataRequestTimeoutMs) };
      const response = await (session.devAvailable ? fetchBoard(url, init) : fetch(url, init));
      if (!response.ok) throw new BoardRequestError(`無法載入伺服器白板清單（HTTP ${response.status}）。`, response.status);
      const payload = await response.json() as { boards?: Array<Record<string, unknown>> };
      if (!Array.isArray(payload.boards)) throw new Error('伺服器回傳的白板清單格式無效。');
      const boards = payload.boards.map(normalizeServerBoard);
      if (new Set(boards.map(board => board.id)).size !== boards.length) throw new Error('伺服器白板清單含重複 ID。');
      if (checkCatalogueAccount() === account && server.resolve(epoch, boards)) { rememberServerIds(boards.map(b => b.id)); emit(); }
      return server.current();
    } catch (error) {
      if (checkCatalogueAccount() !== account) return server.current();
      const denied = error instanceof BoardRequestError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
      if (server.fail(epoch, denied)) { emit(); throw error; }
      return server.current(); // superseded by a confirmed write
    }
  })();
  pending = request;
  try { return await request; } finally { if (pending === request) pending = null; }
}
export async function setBoardFavorite(board: Board, isFavorite: boolean): Promise<void> {
  if (board.storage !== 'server') throw new Error('只有伺服器白板可以收藏。');
  const previous = board.isFavorite === true;
  updateFavorite(board.id, isFavorite);
  try {
    const response = await fetchBoard(`${apiBaseUrl}/api/boards/${encodeURIComponent(board.id)}/favorite`, {
      method: isFavorite ? 'PUT' : 'DELETE', credentials: 'include', cache: 'no-store',
    });
    if (!response.ok) {
      const result = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(result?.error || '無法更新白板收藏狀態。');
    }
  } catch (error) {
    updateFavorite(board.id, previous);
    throw error;
  }
}
export function saveBoard(board: Board) {
  checkCatalogueAccount();
  if (board.storage === 'server') { if (!board.id.startsWith('board-')) throw new Error('伺服器白板 ID 無效。'); rememberServerIds([board.id]); server.upsert(board); pending = null; notifyServerMutation(); return; }
  if (boardMode(board.id, { ...board, storage: 'local' }) !== 'local' || knownServerIds().has(board.id)) throw new Error('不可將伺服器或 Demo 白板改成草稿。');
  localStorage.setItem(scopedKey(storageKey), JSON.stringify([{ ...board, storage: 'local' }, ...readArray<Board>(storageKey).filter(item => item?.id !== board.id)])); emit();
}
// Publish metadata only after the IndexedDB transaction commits. On failure, leave no visible draft.
export async function createLocalBoard(board: Board, document: WorkflowDocument, notice?: string) {
  if (board.id !== document.id || board.storage !== 'local' || !board.id.startsWith('local-') || knownServerIds().has(board.id)) throw new Error('本機草稿 ID 無效。');
  if (readArray<Board>(storageKey).some(item => item?.id === board.id) || readArray<string>(hiddenKey).includes(board.id)) throw new Error("本機白板 ID 已存在，不可覆蓋。");
  const accountScope = scopedKey(storageKey);
  await addLocalDocument(document);
  try {
    if (scopedKey(storageKey) !== accountScope) throw new Error("帳號已切換，未建立本機白板。");
    saveBoard(board);
  }
  catch (error) { await removeLocalDocument(board.id).catch(() => {}); throw error; }
  try { localStorage.setItem(`overdrive:board-updated:${board.id}`, String(Date.now())); if (notice) localStorage.setItem(`overdrive:board-import-notice:${board.id}`, notice); } catch { /* optional metadata */ }
}
export async function deleteBoard(board: Board) {
  if (boardMode(board.id, board) === 'server') {
    const response = await fetchBoard(`${apiBaseUrl}/api/boards/${encodeURIComponent(board.id)}`, { method: 'DELETE' });
    if (!response.ok) throw new Error(`伺服器刪除失敗（HTTP ${response.status}）；白板仍保留在清單中。`);
    rememberServerIds([board.id]); server.remove(board.id); pending = null; notifyServerMutation(); return;
  }
  localStorage.setItem(scopedKey(hiddenKey), JSON.stringify([...new Set([...readArray<string>(hiddenKey), board.id])])); emit();
}
export async function renameBoard(board: Board, name: string) {
  const normalizedName = name.trim();
  if (!normalizedName || normalizedName.length > 120) throw new Error('白板名稱須為 1 至 120 字。');
  if (boardMode(board.id, board) === 'server') {
    validateBoardName(getFormalBoards(), normalizedName, board.projectId, board);
    const response = await fetchBoard(`${apiBaseUrl}/api/boards/${encodeURIComponent(board.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: normalizedName }) });
    if (!response.ok) checkNameResponse(await response.json().catch(() => null));
    if (!response.ok) throw new Error(`伺服器重新命名失敗（HTTP ${response.status}）；原名稱已保留。`);
    // The server normalizes the same name. Never claim a new revision from local cache.
    rememberServerIds([board.id]); server.upsert({ ...board, name: normalizedName, updatedAt: Date.now(), storage: 'server' }); pending = null; notifyServerMutation(); return;
  }
  localStorage.setItem(scopedKey(namesKey), JSON.stringify({ ...names(), [board.id]: normalizedName })); emit();
}

export async function updateBoardSettings(board: Board, name: string, description: string, priority: Board['priority']) {
  const normalizedName = name.trim();
  if (!normalizedName || normalizedName.length > 120 || description.length > 400 || ![null, undefined, 'high', 'medium', 'low'].includes(priority)) throw new Error('白板設定格式無效。');
  if (boardMode(board.id, board) === 'server') {
    validateBoardName(getFormalBoards(), normalizedName, board.projectId, board);
    const response = await fetchBoard(`${apiBaseUrl}/api/boards/${encodeURIComponent(board.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: normalizedName, description, priority: priority ?? null }) });
    const result = await response.json().catch(() => null) as { error?: string; code?: string } | null;
    if (!response.ok) {
      checkNameResponse(result);
      throw new Error(result?.error || '無法儲存白板設定。');
    }
    server.upsert({ ...board, name: normalizedName, description, priority: priority ?? null, updatedAt: Date.now(), storage: 'server' }); pending = null; notifyServerMutation(); return;
  }
  saveBoard({ ...board, name: normalizedName, description, priority: priority ?? null });
}

export type OwnershipTarget = { kind: 'personal' } | { kind: 'project'; teamId: string; projectId: string };
export type OwnershipPreview = {
  token: string;
  canMove: boolean;
  conflicts: Array<{email: string; code?: string; reason: string}>;
  retained: {allowed: number; overrides: number; invites: number};
  notice: string;
  target: OwnershipTarget & {teamName?: string; projectName?: string};
  source?: {kind: 'personal' | 'team' | 'project'};
  restricted?: boolean;
  automation?: 'webhookTrigger' | 'scheduleTrigger' | null;
};
async function ownershipRequest(boardId:string,target:OwnershipTarget,token?:string):Promise<OwnershipPreview> {
  const account=getRegisteredAccountId(); if(!account)throw Error('請先登入。');
  const result=await fetchBoard(`${apiBaseUrl}/api/boards/${encodeURIComponent(boardId)}/ownership${token? '':'/preview'}`,{method:token?'PATCH':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...target,token,expectedAccountId:account})});
  const data=await result.json();
  if(account!==getRegisteredAccountId())throw Error('帳號已切換。');
  if(!result.ok)checkNameResponse(data);
  if(!result.ok)throw Error(data?.error??`白板歸屬操作失敗（HTTP ${result.status}）`);
  return data;
}
export const previewBoardOwnership=(boardId:string,target:OwnershipTarget)=>ownershipRequest(boardId,target);
export async function moveBoardOwnership(boardId:string,target:OwnershipTarget,token:string) {
  await ownershipRequest(boardId,target,token);
  // Remove stale metadata before refetch. Failure to refresh must not undo a committed move.
  server.remove(boardId);pending=null;notifyServerMutation();
  try{await refreshBoardsFromServer(true);}catch{/* next focus/poll refreshes the catalogue */}
}
