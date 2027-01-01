import { createContext, useContext } from 'react';
import { canSaveDemo, type DemoRoom, type DemoRoomAction } from '../api/demoRooms';
import { BoardTransferError } from '../api/boardTransferFeedback';

export type DemoPanel = 'library' | 'share' | 'account' | 'copy' | null;
export interface DemoControls {
  room?: DemoRoom;
  name: string;
  rename: (name: string) => void;
  panel: DemoPanel;
  open: (panel: DemoPanel) => void;
  manage: (action: DemoRoomAction) => Promise<DemoRoom | undefined>;
  shareRole: 'editor' | 'viewer';
  setShareRole: (value: 'editor' | 'viewer') => void;
}
export const DemoContext = createContext<DemoControls | null>(null);

export async function requireDemoCopyPermission(room: DemoRoom, manage?: DemoControls['manage']) {
  const current = await manage?.({action: 'state'});
  if (!current || current.id !== room.id || current.participantId !== room.participantId ||
      current.expiresAt <= Date.now() || !canSaveDemo(current)) {
    throw new BoardTransferError('transferPermissionChanged');
  }
}

export function useDemoControls() {
  const scope = useContext(DemoContext);
  if (!scope) throw Error('DemoBoardPage is required');
  return scope;
}
