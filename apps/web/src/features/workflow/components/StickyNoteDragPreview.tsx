import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import type { AnnotationStyle } from "./AnnotationPanel";
import StickyNotePaper from "./StickyNotePaper";

type Point = { x: number; y: number };
export type StickyNoteDropTarget = Point & { zoom: number };

export default function StickyNoteDragPreview({ style, disabled, getDropTarget, onCreate }: {
  style: AnnotationStyle; disabled: boolean;
  getDropTarget: (point: Point) => StickyNoteDropTarget | undefined;
  onCreate: (target: StickyNoteDropTarget, style: AnnotationStyle) => void;
}) {
  const { language } = usePreferences();
  const [ghost, setGhost] = useState<{ point: Point; style: AnnotationStyle; zoom: number; valid: boolean }>();
  const [holding, setHolding] = useState(false);
  const cleanup = useRef<(() => void) | undefined>(undefined);
  const callbacks = useRef({ disabled, getDropTarget, onCreate });
  callbacks.current = { disabled, getDropTarget, onCreate };
  useEffect(() => () => cleanup.current?.(), []);
  useEffect(() => { if (disabled) cleanup.current?.(); }, [disabled]);

  function start(event: ReactPointerEvent<HTMLButtonElement>) {
    if (disabled || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    cleanup.current?.();
    setHolding(true);
    const previousCursor = document.body.style.cursor;
    document.body.style.cursor = "grabbing";
    const pointerId = event.pointerId;
    const origin = { x: event.clientX, y: event.clientY };
    const appearance = structuredClone(style);
    let dragging = false;
    function finish() {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", finish);
      cleanup.current = undefined;
      document.body.style.cursor = previousCursor;
      setHolding(false);
      setGhost(undefined);
    }
    function move(next: PointerEvent) {
      if (next.pointerId !== pointerId) return;
      const point = { x: next.clientX, y: next.clientY };
      dragging ||= Math.hypot(point.x - origin.x, point.y - origin.y) >= 4;
      if (!dragging) return;
      next.preventDefault();
      const target = callbacks.current.getDropTarget(point);
      setGhost({ point, style: appearance, zoom: target?.zoom ?? 1, valid: Boolean(target) });
    }
    function release(next: PointerEvent) {
      if (next.pointerId !== pointerId) return;
      next.preventDefault();
      const target = dragging && !callbacks.current.disabled && callbacks.current.getDropTarget({ x: next.clientX, y: next.clientY });
      finish();
      if (target) callbacks.current.onCreate(target, appearance);
    }
    function cancel(next: PointerEvent) { if (next.pointerId === pointerId) finish(); }
    function key(next: KeyboardEvent) {
      if (next.key !== "Escape") return;
      next.preventDefault(); next.stopPropagation(); finish();
    }
    cleanup.current = finish;
    window.addEventListener("pointermove", move, { capture: true, passive: false });
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", cancel, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", finish);
  }

  const paint = (value: AnnotationStyle, scale = 1): CSSProperties => ({
    backgroundColor: "transparent", color: value.color ?? "#625629",
    fontFamily: value.fontFamily ?? "Noto Sans TC", fontSize: (value.fontSize ?? 14) * scale,
    fontWeight: value.bold ? 700 : 400, textDecoration: value.strike ? "line-through" : undefined,
    textAlign: value.textAlign ?? "left", opacity: value.opacity ?? 1,
  });
  const paper = (value: AnnotationStyle) => <StickyNotePaper backgroundColor={value.backgroundColor ?? "#FFF2A8"} />;
  return <section className="sticky-drag-source" aria-label={t(language, "editorAddStickyNote")}>
    <button type="button" className="sticky-note annotation-sticky sticky-drag-card" aria-label={t(language, "editorDragAStickyNoteOntoTheBoard")} title={t(language, "editorDragAStickyNoteOntoTheBoard")}
      data-hold={holding} disabled={disabled} style={paint(style)} onPointerDown={start}>
      {paper(style)}
      <span>{t(language, "editorDragToBoard")}</span>
    </button>
    {ghost && createPortal(<div className="sticky-note annotation-sticky sticky-drag-ghost" aria-hidden="true" data-valid={ghost.valid} data-hold="true"
      style={{ position: "fixed", left: ghost.point.x, top: ghost.point.y, width: 160 * ghost.zoom, height: 160 * ghost.zoom,
        ...paint(ghost.style, ghost.zoom), "--sticky-fold-size": `${14 * ghost.zoom}px`, opacity: (ghost.style.opacity ?? 1) * .6 } as CSSProperties}>{paper(ghost.style)}</div>, document.body)}
  </section>;
}
