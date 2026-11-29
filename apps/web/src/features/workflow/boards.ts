const storageKey = 'overdrive:boards';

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
    return [...boards, demoBoard];
  } catch {
    return [demoBoard];
  }
}

export function saveBoard(board: Board) {
  localStorage.setItem(storageKey, JSON.stringify([board, ...getBoards().filter(item => item.owner === 'self')]));
}
