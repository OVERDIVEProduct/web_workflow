import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import { useEffect, useRef } from "react";
import { useReactFlow, useViewport } from "@xyflow/react";
import { useStickyNoteActions, type ShapeRect } from "./StickyNoteActions";
import { minimumShapeSize } from "../components/shapeOptions";

const directions = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
const labels = ["editorTopLeft", "editorTop", "editorTopRight", "editorRight", "editorBottomRight", "editorBottom", "editorBottomLeft", "editorLeft"] as const;
type Direction = typeof directions[number];

export function resizedShape(start: ShapeRect, direction: Direction, dx: number, dy: number,
  proportional: boolean, minimum: number): ShapeRect {
  const horizontal = direction.includes("w") ? -1 : direction.includes("e") ? 1 : 0;
  const vertical = direction.includes("n") ? -1 : direction.includes("s") ? 1 : 0;
  let width = Math.max(minimum, start.width + horizontal * dx);
  let height = Math.max(minimum, start.height + vertical * dy);
  if (proportional) {
    const scale = horizontal && vertical
      ? 1 + (horizontal * dx * start.width + vertical * dy * start.height) / (start.width ** 2 + start.height ** 2)
      : horizontal ? width / start.width : height / start.height;
    const bounded = Math.max(scale, minimum / start.width, minimum / start.height);
    width = start.width * bounded;
    height = start.height * bounded;
  }
  return {
    width, height,
    x: start.x + (start.width - width) * (horizontal < 0 ? 1 : horizontal > 0 ? 0 : 0.5),
    y: start.y + (start.height - height) * (vertical < 0 ? 1 : vertical > 0 ? 0 : 0.5),
  };
}

export default function ShapeResizeControls({ id, size, minimum = minimumShapeSize, fits }: {
  id: string; size: { width: number; height: number }; minimum?: number;
  fits: (width: number, height: number) => boolean;
}) {
  const { language } = usePreferences();
  const { getNode } = useReactFlow();
  const { zoom } = useViewport();
  const actions = useStickyNoteActions();
  const latest = useRef({ actions, fits });
  latest.current = { actions, fits };
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  useEffect(() => { if (!actions.canResize) cleanup.current?.(); }, [actions.canResize]);

  return directions.map((direction, index) => <button key={direction} type="button"
    className="shape-resize-control template-group-handle nodrag nopan nokey"
    data-direction={direction} aria-label={t(language, "editorResizeKindDirection", { kind: t(language, "editorShape"), direction: t(language, labels[index]) })}
    title={t(language, "editorResizeHint")}
    style={{ transform: `translate(-50%, -50%) scale(${1 / zoom})` }}
    onPointerDown={event => {
      if (event.button !== 0 || !latest.current.actions.resizeShape) return;
      event.preventDefault();
      event.stopPropagation();
      const node = getNode(id);
      if (!node) return;
      cleanup.current?.();
      const button = event.currentTarget;
      const pointerId = event.pointerId;
      const start = { ...size, ...node.position };
      const pointer = { x: event.clientX, y: event.clientY };
      let dx = 0, dy = 0, shift = event.shiftKey;
      let last = start;
      button.setPointerCapture(pointerId);
      latest.current.actions.stopCapture();
      latest.current.actions.resizeShape?.(id, start, true);
      const apply = () => {
        if (!latest.current.actions.canResize || latest.current.actions.canEdit?.(id) === false) return;
        let next = resizedShape(start, direction, dx, dy, shift, minimum);
        if (!latest.current.fits(next.width, next.height)) {
          const base = shift ? start : last;
          // Find the nearest valid size instead of jumping past the text limit.
          let low = 0, high = 1;
          for (let step = 0; step < 14; step++) {
            const t = (low + high) / 2;
            const candidate = { width: base.width + (next.width - base.width) * t,
              height: base.height + (next.height - base.height) * t };
            if (latest.current.fits(candidate.width, candidate.height)) low = t;
            else high = t;
          }
          next = { x: base.x + (next.x - base.x) * low, y: base.y + (next.y - base.y) * low,
            width: base.width + (next.width - base.width) * low,
            height: base.height + (next.height - base.height) * low };
        }
        last = next;
        latest.current.actions.resizeShape?.(id, next, true);
      };
      const end = (cancel = false) => {
        latest.current.actions.resizeShape?.(id, cancel ? start : last, false);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", cancelPointer);
        window.removeEventListener("keydown", key, true);
        window.removeEventListener("keyup", key, true);
        window.removeEventListener("blur", cancelPointer);
        button.removeEventListener("lostpointercapture", cancelPointer);
        if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
        cleanup.current = null;
        latest.current.actions.stopCapture();
      };
      const move = (e: PointerEvent) => {
        if (e.pointerId !== pointerId) return;
        dx = (e.clientX - pointer.x) / zoom;
        dy = (e.clientY - pointer.y) / zoom;
        shift = e.shiftKey;
        apply();
      };
      const up = (e: PointerEvent) => { if (e.pointerId === pointerId) { move(e); end(); } };
      const cancelPointer = () => end(true);
      const key = (e: KeyboardEvent) => {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(true); }
        else if (e.key === "Shift") { shift = e.type === "keydown"; apply(); }
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", cancelPointer);
      window.addEventListener("keydown", key, true);
      window.addEventListener("keyup", key, true);
      window.addEventListener("blur", cancelPointer);
      button.addEventListener("lostpointercapture", cancelPointer);
      cleanup.current = cancelPointer;
    }} onMouseDown={event => event.stopPropagation()}
    onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} />);
}
