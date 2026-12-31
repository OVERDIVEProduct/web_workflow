import { t, type TranslationKey } from '../../preferences/translations';
import { getPreferences } from '../../preferences/preferences';
import { canSaveDemo, DemoRoomError, type DemoRole, type DemoRoom } from '../api/demoRooms';
import { remapImportedGraph, type TransferGraph } from '../api/boardTransfer';
import { addLocalDocument, listDemoDraftIds, readLocalDocument, removeLocalDocument } from '../localBoardStore';
import { BoardTransferError } from '../api/boardTransferFeedback';

const drafts = 'overdrive:demo-draft:';
const rooms = 'overdrive:demo-room:';
const idPattern = /^[\w-]{43}$/;
export const validRoomId = (value: string) => idPattern.test(value);
export const validDraftId = (value: string) => /^demo-draft-[0-9a-f-]{36}$/.test(value);
export const draftPath = (id: string) => id === 'demo' ? '/demo' : '/demo/drafts/' + encodeURIComponent(id);
export const roomPath = (id: string, role: DemoRole) => '/demo/' + encodeURIComponent(id) + '?as=' + role;
export const roleKey = (role: DemoRole) => role === 'owner' ? 'demoHost' : role === 'editor' ? 'roleEditor' : 'roleViewer';

export interface DraftInfo { id: string; name: string; opened: number; saved: number }
export interface RoomInfo {
  id: string; name: string; role: DemoRole; opened: number; expiresAt: number;
  copy: boolean; source?: string; closed?: boolean; revoked?: boolean;
}
type RoomAccess = RoomInfo & { participantToken?: string; ownerToken?: string };

function read<T>(key: string): T | undefined {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined; }
  catch { return undefined; }
}
export function namedDraft(id: string): string | undefined {
  return read<DraftInfo>(drafts + id)?.name;
}
export function draftInfo(id: string): DraftInfo {
  const info = read<DraftInfo>(drafts + id);
  const fallback = id === 'demo' ? t(getPreferences().language, 'demoStarter')
    : t(getPreferences().language, 'demoUnnamed', { id: id.slice(-5) });
  return {
    id, name: info?.name || fallback, opened: Number(info?.opened) || 0,
    saved: Number(localStorage.getItem('overdrive:board-updated:' + id)) || info?.saved || 0,
  };
}
export function rememberDraft(id: string, name?: string) {
  const previous = read<DraftInfo>(drafts + id);
  localStorage.setItem(drafts + id, JSON.stringify({
    id, name: name?.trim().slice(0, 120) || previous?.name,
    opened: Date.now(), saved: previous?.saved || (name ? Date.now() : 0),
  }));
}
export async function allDrafts() {
  return ['demo', ...await listDemoDraftIds()].map(draftInfo).sort((a, b) => b.opened - a.opened);
}
export async function newDraft(name: string, graph: TransferGraph) {
  const id = 'demo-draft-' + crypto.randomUUID();
  await addLocalDocument({ ...remapImportedGraph(graph), id });
  rememberDraft(id, name);
  return id;
}
export async function forgetDraft(id: string) {
  if (!validDraftId(id)) return;
  await removeLocalDocument(id);
  localStorage.removeItem(drafts + id);
  localStorage.removeItem('overdrive:board-updated:' + id);
}

// Access is scoped to this browser, room and role. Only editor/viewer links can be copied.
// Never put room ownership or participant credentials in route state, URLs or exported graphs.
const keyFor = (id: string, role: DemoRole) => rooms + id + ':' + role;
export function rememberOwner(room: {id: string; name: string; expiresAt: number; ownerToken: string}, source: string) {
  const { id, name, expiresAt, ownerToken } = room;
  localStorage.setItem(keyFor(id, 'owner'), JSON.stringify({id, name, expiresAt, ownerToken, source,
    role: 'owner', opened: Date.now(), copy: true}));
}
export function rememberRoom(room: DemoRoom, opening = false) {
  const key = keyFor(room.id, room.role);
  const prior = read<RoomAccess>(key);
  const entry: RoomAccess = {
    id: room.id, name: room.name, role: room.role, expiresAt: room.expiresAt,
    opened: opening ? Date.now() : prior?.opened || Date.now(),
    participantToken: room.token, copy: canSaveDemo(room),
    // An established participant session replaces the initial owner credential.
    ...(room.role === 'owner' && {source: prior?.source}),
  };
  localStorage.setItem(key, JSON.stringify(entry));
}
export function endRoom(id: string, role: DemoRole, revoked = false) {
  const roles: DemoRole[] = revoked ? [role] : ['owner', 'editor', 'viewer'];
  for (const current of roles) {
    const key = keyFor(id, current);
    const entry = read<RoomAccess>(key);
    if (!entry) continue;
    const next: RoomInfo = {
      id, role: current, opened: entry.opened, expiresAt: entry.expiresAt,
      source: entry.source, name: entry.name, copy: !revoked && entry.copy, closed: true, revoked,
    };
    localStorage.setItem(key, JSON.stringify(next));
  }
}
export function roomAccess(id: string, role?: DemoRole) {
  const roles: DemoRole[] = role ? [role] : ['owner', 'editor', 'viewer'];
  for (const current of roles) {
    const key = keyFor(id, current);
    const entry = read<RoomAccess>(key);
    if (!entry || entry.role !== current || entry.id !== id) continue;
    if (entry.expiresAt <= Date.now() && (!entry.closed || entry.revoked)) {
      endRoom(id, current);
      return read<RoomAccess>(key);
    }
    return entry;
  }
}
export function allRooms(): RoomInfo[] {
  const entries: RoomInfo[] = [];
  for (let i = 0; i < localStorage.length; ++i) {
    const key = localStorage.key(i);
    if (!key?.startsWith(rooms)) continue;
    const [id, role] = key.slice(rooms.length).split(':');
    if (!validRoomId(id) || !['owner', 'editor', 'viewer'].includes(role)) continue;
    const entry = roomAccess(id, role as DemoRole);
    if (!entry) continue;
    const {name, opened, expiresAt, closed, revoked, copy, source} = entry;
    entries.push({id, name, role: entry.role, opened, expiresAt, closed, revoked, copy, source});
  }
  return entries.sort((a, b) => b.opened - a.opened);
}
export function forgetRoom(entry: RoomInfo) {
  localStorage.removeItem(keyFor(entry.id, entry.role));
}
export async function recoverRoom(entry: RoomInfo) {
  if (!entry.copy || !roomAccess(entry.id, entry.role)?.copy) throw new DemoRoomError(403);
  const graph = await readLocalDocument('demo-' + entry.id);
  if (!graph) throw new BoardTransferError('transferNotFound');
  return newDraft(t(getPreferences().language, 'demoRecoveredName', {name: entry.name}), graph);
}

export function demoError(error: unknown): TranslationKey {
  if (error instanceof BoardTransferError) return error.key;
  if (error instanceof DemoRoomError) {
    switch (error.status) {
      case 403: return 'demoDenied';
      case 404: return 'demoUnavailable';
      case 400: return 'demoRoomInvalid';
      case 413: return 'demoSize';
      case 429: return 'demoFull';
    }
  }
  if (error instanceof DOMException && error.name !== 'TimeoutError') return 'demoStorageError';
  return 'demoService';
}
