import { useEffect } from "react";
import { useReactFlowStoreApi } from "@xyflow/react";

export default function ConnectionKeyboardShortcuts({ onCancel }: { onCancel: () => void }) {
  const { optionsStore, connectionStore } = useReactFlowStoreApi();
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      const state = connectionStore.getState();
      if (event.key !== "Escape" || (!state.connection.inProgress && !state.connectionClickStartHandle)) return;
      event.preventDefault();
      onCancel();
      optionsStore.getState().cancelConnection();
      optionsStore.getState().updateConnectionClickStart(null);
    };
    window.addEventListener("keydown", cancel, true);
    return () => window.removeEventListener("keydown", cancel, true);
  }, [optionsStore, connectionStore, onCancel]);
  return null;
}
