const storageKey = 'overdrive:boards';
<<<<<<< Updated upstream
=======
const hiddenKey = 'overdrive:deleted-boards';
const namesKey = 'overdrive:board-names';
export const boardsChanged = 'overdrive:boards-changed';
>>>>>>> Stashed changes

export type Board = {
  id: string;
  name: string;
  owner: 'demo' | 'self';
  ownerName?: string;
  createdAt: number;
  width?: number;
  height?: number;
  pixelRatio?: number;
  projectId?: string;
};

const demoBoard: Board = { id: 'demo', name: '示範工作流程', owner: 'demo', ownerName: 'Connor', createdAt: 0 };

export function getBoards(): Board[] {
  try {
    const boards = JSON.parse(localStorage.getItem(storageKey) ?? '[]') as Board[];
<<<<<<< Updated upstream
    return [...boards, demoBoard];
=======
    const hidden = JSON.parse(localStorage.getItem(hiddenKey) ?? '[]') as string[];
    const names = JSON.parse(localStorage.getItem(namesKey) ?? '{}') as Record<string, string>;
    return [...boards, demoBoard].filter(board => !hidden.includes(board.id))
      .map(board => ({ ...board, name: names[board.id] ?? board.name }));
>>>>>>> Stashed changes
  } catch {
    return [demoBoard];
  }
}

export function saveBoard(board: Board) {
  localStorage.setItem(storageKey, JSON.stringify([board, ...getBoards().filter(item => item.owner === 'self' && item.id !== board.id)]));
  window.dispatchEvent(new Event(boardsChanged));
}

export function deleteBoard(id: string) {
  const hidden = JSON.parse(localStorage.getItem(hiddenKey) ?? '[]') as string[];
  localStorage.setItem(hiddenKey, JSON.stringify([...new Set([...hidden, id])]));
  window.dispatchEvent(new Event(boardsChanged));
}

export function renameBoard(id: string, name: string) {
  const board = getBoards().find(item => item.id === id);
  if (!board) throw new Error('找不到此白板。');
  const normalizedName = name.trim();
  if (!normalizedName) throw new Error('白板名稱不可空白。');
  const names = JSON.parse(localStorage.getItem(namesKey) ?? '{}') as Record<string, string>;
  localStorage.setItem(namesKey, JSON.stringify({ ...names, [id]: normalizedName }));
  window.dispatchEvent(new Event(boardsChanged));
}
