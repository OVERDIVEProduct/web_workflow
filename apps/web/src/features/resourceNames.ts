import { getPreferences } from './preferences/preferences.ts';
import { t } from './preferences/translations.ts';
import type { Board } from './workflow/boardState.ts';

type Named = { id: string; name: string };
const key = (name: string) => name.trim().toLowerCase();

function duplicateName() {
  return new Error(t(getPreferences().language, 'duplicateResourceName'));
}

export function checkNameResponse(body: { code?: unknown } | null) {
  if (body?.code === 'DUPLICATE_RESOURCE_NAME') {
    throw duplicateName();
  }
}

export function validateName(scope: Named[], name: string, currentId?: string) {
  const candidate = key(name);
  if (scope.some(row => row.id === currentId && key(row.name) === candidate)) return;
  if (scope.some(row => row.id !== currentId && key(row.name) === candidate)) {
    throw duplicateName();
  }
}

export function validateBoardName(boards: Board[], name: string, projectId?: string, current?: Board) {
  const personal = (board: Board) => !board.projectId && !board.directTeamId && board.isMine && !board.isDirectShare;
  // Invitees cannot see the owner's full personal catalogue.
  if (!projectId && current && !personal(current)) return;
  validateName(boards.filter(board => projectId ? board.projectId === projectId : personal(board)), name, current?.id);
}
