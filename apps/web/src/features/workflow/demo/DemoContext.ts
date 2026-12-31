import { createContext, useContext } from 'react';
import type { DemoRoom, DemoRoomAction } from '../api/demoRooms';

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
export function useDemoControls() {
  const scope = useContext(DemoContext);
  if (!scope) throw Error('DemoBoardPage is required');
  return scope;
}
