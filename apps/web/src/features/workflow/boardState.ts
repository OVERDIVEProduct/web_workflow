// Pure board-mode and catalogue rules; browser notices never grant local access.
export type Board = {
  id: string; name: string; owner: 'demo' | 'self'; ownerName?: string;
  createdAt: number; updatedAt?: number; width?: number; height?: number;
  pixelRatio?: number; projectId?: string; storage?: 'demo' | 'local' | 'server'; accessRole?: 'owner' | 'editor' | 'viewer' | 'guest-editor' | 'guest-viewer';
  isFavorite?: boolean;
};
const boardAccessRoles: readonly NonNullable<Board['accessRole']>[] = ['owner', 'editor', 'viewer', 'guest-editor', 'guest-viewer'];
function isBoardAccessRole(value: unknown): value is NonNullable<Board['accessRole']> {
  return boardAccessRoles.some(role => role === value);
}
export type BoardMode = 'demo' | 'local' | 'server';
export function boardMode(id: string, board?: Board): BoardMode {
  if (id === 'demo') return 'demo';
  // Unknown links, including legacy UUIDs, must be authorized by the server.
  if (!id.startsWith('board-') && board?.id === id && board.storage === 'local') return 'local';
  return 'server';
}
export function mayExecute(access: 'loading' | 'authorized' | 'local' | 'denied', ready: boolean, templateTest: boolean) {
  return ready && !templateTest && (access === 'authorized' || access === 'local');
}
export function mayUseComments(access: 'loading' | 'authorized' | 'local' | 'denied', ready: boolean, templateTest: boolean, localDraft: boolean, storeAvailable: boolean, connected: boolean, verifiedPrincipal: boolean) {
  return storeAvailable && mayExecute(access, ready, templateTest) &&
    (localDraft ? access === 'local' : access === 'authorized' && connected && verifiedPrincipal);
}
export function normalizeServerBoard(row: Record<string, unknown>): Board {
  if (typeof row.id !== 'string' || !row.id || row.id === 'demo' || typeof row.name !== 'string') throw new Error('伺服器白板資料格式無效。');
  const raw = row.metadata ?? row.metadata_json ?? {};
  const metadata = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const settings = metadata && typeof metadata === 'object' ? (metadata as { settings?: Record<string, unknown> }).settings ?? {} : {};
  const date = (value: unknown) => { const time = new Date(String(value ?? '')).getTime(); return Number.isFinite(time) ? time : 0; };
  const project = row.projectId ?? row.project_id;
  const accessRole = isBoardAccessRole(row.accessRole) ? row.accessRole : undefined;
  return { id: row.id, name: row.name, owner: 'self', ownerName: accessRole === 'guest-editor' || accessRole === 'guest-viewer' ? '受邀共用白板' : '伺服器白板', storage: 'server', isFavorite: row.isFavorite === true,
    ...(accessRole ? { accessRole } : {}),
    createdAt: date(row.createdAt ?? row.created_at), updatedAt: date(row.updatedAt ?? row.updated_at),
    ...(typeof project === 'string' ? { projectId: project } : {}),
    ...Object.fromEntries(['width', 'height', 'pixelRatio'].filter(key => typeof settings[key] === 'number' && Number.isFinite(settings[key])).map(key => [key, settings[key]])),
  };
}
export function visibleLocalBoards(rows: Board[], knownServerIds: Set<string>, hidden: Set<string>, names: Record<string, string>): Board[] {
  return rows.filter(row => row && typeof row.id === 'string' && typeof row.name === 'string' && row.id !== 'demo' && !row.id.startsWith('board-') &&
    !knownServerIds.has(row.id) && !hidden.has(row.id) && (row.storage === 'local' || (!row.storage && !row.projectId)))
    .map(row => ({ ...row, storage: 'local', name: typeof names[row.id] === 'string' ? names[row.id] : row.name }));
}
// A list response started before a confirmed mutation must never overwrite it.
export class ServerBoardCatalogue {
  private epoch = 0;
  private rows: Board[] = [];
  begin() { return ++this.epoch; }
  current() { return this.rows.slice(); }
  resolve(epoch: number, rows: Board[]) { if (epoch !== this.epoch) return false; this.rows = rows; return true; }
  fail(epoch: number) { return this.resolve(epoch, []); }
  upsert(board: Board) { this.epoch++; this.rows = [board, ...this.rows.filter(row => row.id !== board.id)]; }
  remove(id: string) { this.epoch++; this.rows = this.rows.filter(row => row.id !== id); }
}
