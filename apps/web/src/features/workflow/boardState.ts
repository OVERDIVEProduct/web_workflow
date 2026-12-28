// Pure board-mode and catalogue rules; browser notices never grant local access.
export type Board = {
  creationMode?: string;
  id: string; name: string; owner: 'demo' | 'self'; ownerName?: string;
  createdAt: number; updatedAt?: number; width?: number; height?: number;
  pixelRatio?: number; projectId?: string; directTeamId?: string; teamId?: string; teamName?: string; projectName?: string; isMine?: boolean; isDirectShare?: boolean; canMove?: boolean; storage?: 'demo' | 'local' | 'server'; accessRole?: 'owner' | 'editor' | 'viewer' | 'guest-editor' | 'guest-viewer';
  isFavorite?: boolean;
  canDelete?: boolean;
  description?: string; priority?: 'high' | 'medium' | 'low' | null;
};
const boardAccessRoles: readonly NonNullable<Board['accessRole']>[] = ['owner', 'editor', 'viewer', 'guest-editor', 'guest-viewer'];
function isBoardAccessRole(value: unknown): value is NonNullable<Board['accessRole']> {
  return boardAccessRoles.some(role => role === value);
}
export function canManageBoardSharing(role: Board['accessRole']): boolean {
  return role === 'owner' || role === 'editor';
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
  let parsed: unknown = raw;
  if (typeof raw === 'string') { try { parsed = JSON.parse(raw); } catch { parsed = {}; } }
  const metadata = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  const rawSettings = metadata.settings;
  const settings = rawSettings && typeof rawSettings === 'object' && !Array.isArray(rawSettings) ? rawSettings as Record<string, unknown> : {};
  const date = (value: unknown) => { const time = new Date(String(value ?? '')).getTime(); return Number.isFinite(time) ? time : 0; };
  const project = row.projectId ?? row.project_id;
  const directTeam = row.directTeamId ?? row.direct_team_id;
  const team = row.teamId ?? directTeam;
  const flag = (key: string) => row[key] === true || row[key] === 1;
  return { id: row.id, name: row.name, owner: 'self', ownerName: row.accessRole === 'guest-editor' || row.accessRole === 'guest-viewer' ? '受邀共用白板' : '伺服器白板', storage: 'server', isFavorite: flag('isFavorite'),
    ...(typeof metadata?.creationMode === "string" ? { creationMode: metadata.creationMode } : {}),
    ...(isBoardAccessRole(row.accessRole) ? { accessRole: row.accessRole } : {}),
    createdAt: date(row.createdAt ?? row.created_at), updatedAt: date(row.updatedAt ?? row.updated_at),
    ...(typeof project === 'string' ? { projectId: project } : {}),
    ...(typeof directTeam === 'string' ? { directTeamId: directTeam } : {}),
    ...(typeof team === 'string' ? { teamId: team } : {}),
    ...(typeof row.teamName === 'string' ? { teamName: row.teamName } : {}),
    ...(typeof row.projectName === 'string' ? { projectName: row.projectName } : {}),
    isMine: flag('isMine'), isDirectShare: flag('isDirectShare'), canMove: flag('canMove'),
    canDelete: row.canDelete === true,
    ...(typeof metadata.description === 'string' && metadata.description ? { description: metadata.description } : {}),
    ...(metadata.priority === 'high' || metadata.priority === 'medium' || metadata.priority === 'low' ? { priority: metadata.priority } : {}),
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
  isCurrent(epoch: number) { return epoch === this.epoch; }
  fail(epoch: number, clear = false) {
    if (!this.isCurrent(epoch)) return false;
    if (clear) this.rows = [];
    return true;
  }
  upsert(board: Board) { this.epoch++; this.rows = [board, ...this.rows.filter(row => row.id !== board.id)]; }
  remove(id: string) { this.epoch++; this.rows = this.rows.filter(row => row.id !== id); }
}

export type BoardScope = 'personal' | 'team' | 'project';
export function boardScope(board: Board): BoardScope { return board.projectId ? 'project' : board.directTeamId ? 'team' : 'personal'; }
export function boardScopeLabel(board: Board) { const scope=boardScope(board);return scope==='personal'?'未分類白板':scope==='team'?`團隊白板 · ${board.teamName??board.directTeamId}`:`專案白板 · ${board.teamName??'團隊'} / ${board.projectName??board.projectId}`; }
export function filterBoardList(boards: Board[], scope: 'all'|BoardScope, access: string, query: string, teamId='', projectId='') {
  return boards.filter(b=>(scope==='all'||boardScope(b)===scope)&&(access==='all'||(access==='mine'?b.isMine:access==='shared'&&b.isDirectShare))&&(!teamId||b.teamId===teamId)&&(!projectId||b.projectId===projectId)&&b.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
}
