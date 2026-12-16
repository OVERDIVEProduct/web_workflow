import { createContext, useContext, type ReactNode, type RefObject } from "react";

type Actions = {
  finishText?: RefObject<(() => boolean) | null>;
  commitText: (id: string, text: string, original?: string) => boolean | void;
  canEdit?: boolean;
  canResize: boolean;
  stopCapture: () => void;
  onEditingChange: (id: string | undefined) => void;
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
