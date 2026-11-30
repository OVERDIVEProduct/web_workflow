const storageKey = 'overdrive:boards';
const hiddenKey = 'overdrive:deleted-boards';
export const boardsChanged = 'overdrive:boards-changed';

export type Board = {
  id: string;
  name: string;
  owner: 'demo' | 'self';
  ownerName?: string;
  createdAt: number;
  width?: number;
  height?: number;
  pixelRatio?: number;
};

const demoBoard: Board = { id: 'demo', name: '示範工作流程', owner: 'demo', ownerName: 'Connor', createdAt: 0 };

export function getBoards(): Board[] {
  try {
    const boards = JSON.parse(localStorage.getItem(storageKey) ?? '[]') as Board[];
    const hidden = JSON.parse(localStorage.getItem(hiddenKey) ?? '[]') as string[];
    return [...boards, demoBoard].filter(board => !hidden.includes(board.id));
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
