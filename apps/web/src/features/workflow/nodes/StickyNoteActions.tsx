import { createContext, useContext, type ReactNode, type RefObject } from "react";

export type ShapeRect = { x: number; y: number; width: number; height: number };
type Actions = {
  readOnly?: boolean;
  finishText?: RefObject<(() => boolean) | null>;
  commitText: (id: string, text: string, original?: string) => boolean | void;
  canResize: boolean;
  canResizeShape?: boolean;
  resizeShape?: (id: string, rect: ShapeRect, resizing?: boolean) => void;
  stopCapture: () => void;
  onEditingChange: (id: string | undefined) => void;
  onDraftChange?: (dirty: boolean) => void;
  canEdit?: (id: string) => boolean;
};
const Context = createContext<Actions | null>(null);

export function StickyNoteActionsProvider({
  actions,
  children,
}: {
  actions: Actions;
  children: ReactNode;
}) {
  return <Context.Provider value={actions}>{children}</Context.Provider>;
}

export function useStickyNoteActions() {
  const context = useContext(Context);
  if (!context) throw new Error("StickyNoteActionsProvider 尚未設定");
  return context;
}
