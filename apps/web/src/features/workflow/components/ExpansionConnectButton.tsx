import { useEffect, useRef, useState, type ButtonHTMLAttributes } from "react";
import { useReactFlowStoreApi } from "@xyflow/react";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  getSourceHandle: () => HTMLElement | undefined;
  onDraggingChange: (dragging: boolean) => void;
  onCancelConnection: () => void;
};

/** A click expands; a 4px mouse drag delegates to the existing grey Handle. */
export default function ExpansionConnectButton({ getSourceHandle, onDraggingChange, onCancelConnection,
  onClick, onMouseDown, ...props }: Props) {
  const { optionsStore } = useReactFlowStoreApi();
  const latest = useRef({ getSourceHandle, onDraggingChange, onCancelConnection });
  latest.current = { getSourceHandle, onDraggingChange, onCancelConnection };
  const cleanup = useRef<((cancel: boolean) => void) | null>(null);
  const dragged = useRef(false);
  const [dragging, setDragging] = useState(false);
  useEffect(() => () => cleanup.current?.(true), []);

  return <button {...props} data-connecting={dragging || undefined}
    onMouseDown={event => {
      onMouseDown?.(event);
      if (event.button !== 0) return;
      event.preventDefault(); event.stopPropagation();
      cleanup.current?.(true);
      dragged.current = false;
      const doc = event.currentTarget.ownerDocument;
      const origin = { clientX: event.clientX, clientY: event.clientY,
        ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey, metaKey: event.metaKey };
      let started = false;
      const finish = (cancel: boolean) => {
        doc.removeEventListener("mousemove", move, true);
        doc.removeEventListener("mouseup", up, true);
        doc.removeEventListener("pointercancel", abort);
        window.removeEventListener("keydown", key, true);
        window.removeEventListener("blur", abort);
        cleanup.current = null;
        if (cancel) {
          dragged.current = true;
          latest.current.onCancelConnection();
          optionsStore.getState().cancelConnection();
          optionsStore.getState().updateConnectionClickStart(null);
          // Also release the Handle's native document listeners and auto-pan loop.
          if (started) doc.dispatchEvent(new MouseEvent("mouseup", { ...origin, bubbles: true, button: 0, buttons: 0 }));
        }
        setDragging(false);
        latest.current.onDraggingChange(false);
      };
      const move = (e: MouseEvent) => {
        if (dragged.current || Math.hypot(e.clientX - origin.clientX, e.clientY - origin.clientY) < 4) return;
        dragged.current = true;
        const handle = latest.current.getSourceHandle();
        if (!handle) return;
        started = true;
        setDragging(true);
        latest.current.onDraggingChange(true);
        // Reuse the actual Handle's start, validation, preview and onConnect callbacks.
        handle.dispatchEvent(new MouseEvent("mousedown", { ...origin, bubbles: true, cancelable: true, button: 0, buttons: 1, view: window }));
        doc.dispatchEvent(new MouseEvent("mousemove", { clientX: e.clientX, clientY: e.clientY,
          bubbles: true, buttons: 1, view: window }));
      };
      const up = () => finish(false);
      const abort = () => finish(true);
      const key = (e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        e.preventDefault(); e.stopPropagation(); finish(true);
      };
      doc.addEventListener("mousemove", move, true);
      doc.addEventListener("mouseup", up, true);
      doc.addEventListener("pointercancel", abort);
      window.addEventListener("keydown", key, true);
      window.addEventListener("blur", abort);
      cleanup.current = finish;
    }}
    onClick={event => {
      if (dragged.current && event.detail !== 0) { event.preventDefault(); event.stopPropagation(); return; }
      onClick?.(event);
    }} />;
}
