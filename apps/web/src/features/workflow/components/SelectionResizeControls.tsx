import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import { useEffect, useRef, type RefObject } from "react";
import { useReactFlow, useViewport } from "@xyflow/react";
import { annotationSelectionBounds, selectionTextFits, transformAnnotationSelection } from "../annotationSelection";
import type { WorkflowNode, WorkflowEdge } from "../types/workflow";

const directions = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
const labels = ["editorTopLeft", "editorTop", "editorTopRight", "editorRight", "editorBottomRight", "editorBottom", "editorBottomLeft", "editorLeft"] as const;

export default function SelectionResizeControls(props: {
  nodes: WorkflowNode[]; edges: WorkflowEdge[]; canvas: RefObject<HTMLDivElement | null>;
  cancel: RefObject<(() => void) | null>; enabled: boolean;
  canStart: () => boolean; stopCapture: () => void;
  onChange: (nodes: WorkflowNode[], edges: WorkflowEdge[], resizing: boolean) => void;
}) {
  const { language } = usePreferences();
  const { screenToFlowPosition } = useReactFlow();
  const { zoom } = useViewport();
  const latest = useRef(props);
  latest.current = props;
  const cleanup = useRef<(() => void) | null>(null);
  const bounds = annotationSelectionBounds(props.nodes);
  const ids = props.nodes.map(node => node.id).sort().join("\0");
  useEffect(() => () => cleanup.current?.(), [ids, props.enabled]);

  return <div className="template-group-outline selection-resize-outline" style={{ left: bounds.x, top: bounds.y,
    width: bounds.width, height: bounds.height }}>
    {props.enabled && directions.map((direction, index) => <button type="button" key={direction}
      className="template-group-handle nodrag nopan nokey" data-direction={direction}
      aria-label={t(language, "editorResizeKindDirection", { kind: t(language, "editorSelection"), direction: t(language, labels[index]) })} title={t(language, "editorResizeSelectionHint")}
      style={{ transform: `translate(-50%, -50%) scale(${1 / zoom})` }}
      onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
      onMouseDown={event => event.stopPropagation()}
      onPointerDown={event => {
        if (event.button !== 0 || !latest.current.enabled || !latest.current.canStart()) return;
        event.preventDefault(); event.stopPropagation();
        cleanup.current?.();
        const button = event.currentTarget, pointerId = event.pointerId;
        const start = { nodes: structuredClone(latest.current.nodes), edges: structuredClone(latest.current.edges) };
        const origin = screenToFlowPosition({ x: event.clientX, y: event.clientY });
        let dx = 0, dy = 0, shift = event.shiftKey;
        let lastDelta = { x: 0, y: 0, shift };
        let last = start;
        button.setPointerCapture(pointerId);
        latest.current.stopCapture();
        latest.current.onChange(start.nodes, start.edges, true);
        const apply = () => {
          const canvas = latest.current.canvas.current;
          if (!canvas || !latest.current.enabled) return;
          const transform = (x: number, y: number) => transformAnnotationSelection(start.nodes, start.edges, direction, x, y, shift);
          const fits = (next: typeof last) => next.nodes.every(node => selectionTextFits(node, canvas));
          let next = transform(dx, dy);
          if (!fits(next)) {
            const base = lastDelta.shift === shift ? lastDelta : { x: 0, y: 0 };
            let low = 0, high = 1;
            for (let step = 0; step < 12; step++) {
              const t = (low + high) / 2;
              if (fits(transform(base.x + (dx - base.x) * t, base.y + (dy - base.y) * t))) low = t;
              else high = t;
            }
            const x = base.x + (dx - base.x) * low, y = base.y + (dy - base.y) * low;
            next = transform(x, y);
            if (!fits(next)) return;
            lastDelta = { x, y, shift };
          } else lastDelta = { x: dx, y: dy, shift };
          last = next;
          latest.current.onChange(next.nodes, next.edges, true);
        };
        const end = (restore: boolean, publish = true) => {
          if (publish) latest.current.onChange(restore ? start.nodes : last.nodes, restore ? start.edges : last.edges, false);
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", cancel);
          window.removeEventListener("blur", cancel);
          window.removeEventListener("keydown", key, true);
          window.removeEventListener("keyup", key, true);
          button.removeEventListener("lostpointercapture", cancel);
          if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
          latest.current.cancel.current = null;
          cleanup.current = null;
          latest.current.stopCapture();
        };
        const move = (e: PointerEvent) => {
          if (e.pointerId !== pointerId) return;
          const point = screenToFlowPosition({ x: e.clientX, y: e.clientY });
          dx = point.x - origin.x; dy = point.y - origin.y; shift = e.shiftKey; apply();
        };
        const up = (e: PointerEvent) => { if (e.pointerId === pointerId) { move(e); end(false); } };
        const cancel = () => end(true);
        const key = (e: KeyboardEvent) => {
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(true); }
          else if (e.key === "Shift") { shift = e.type === "keydown"; apply(); }
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", cancel);
        window.addEventListener("blur", cancel);
        window.addEventListener("keydown", key, true);
        window.addEventListener("keyup", key, true);
        button.addEventListener("lostpointercapture", cancel);
        cleanup.current = () => end(false);
        latest.current.cancel.current = () => end(false, false);
      }} />)}
  </div>;
}
