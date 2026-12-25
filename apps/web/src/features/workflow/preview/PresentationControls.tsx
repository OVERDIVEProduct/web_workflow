import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import { useLayoutEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { ControlButton, type Viewport } from "@xyflow/react";
import { Maximize, Minus, Plus } from "lucide-react";

type Props = {
  viewport: Viewport;
  setManual: Dispatch<SetStateAction<Viewport | null>>;
  ready: boolean;
  onFit: () => void;
};

// Match WorkflowEditor and React Flow defaults. A fit outside this range
// can still be approached gradually from either side without a zoom jump.
function scaleAt(view: Viewport, factor: number, x: number, y: number) {
  const min = Math.min(0.05, view.zoom);
  const max = Math.max(2, view.zoom);
  const zoom = Math.max(min, Math.min(max, view.zoom * factor));
  const ratio = zoom / view.zoom;
  return { x: x + (view.x - x) * ratio, y: y + (view.y - y) * ratio, zoom };
}

export default function PresentationControls({ viewport, setManual, ready, onFit }: Props) {
  const { language } = usePreferences();
  const pane = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const element = pane.current;
    if (!element || !ready) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!event.deltaY) return;
      const rect = element.getBoundingClientRect();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      const factor = 2 ** Math.max(-1, Math.min(1, -event.deltaY * unit * 0.002));
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      setManual(previous => {
        const view = previous ?? viewport;
        const next = scaleAt(view, factor, x, y);
        return next.zoom === view.zoom ? previous : next;
      });
    };

    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [ready, viewport, setManual]);

  function zoomBy(factor: number) {
    if (!pane.current) return;
    const rect = pane.current.getBoundingClientRect();
    setManual(previous => scaleAt(previous ?? viewport, factor, rect.width / 2, rect.height / 2));
  }

  const percent = viewport.zoom * 100;
  return <>
    <div className="board-presentation-pane" ref={pane}
      onPointerDown={event => {
        if (!ready || event.button !== 0 || !event.isPrimary) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      }}
      onPointerMove={event => {
        const last = drag.current;
        if (!last || last.id !== event.pointerId) return;
        const dx = event.clientX - last.x;
        const dy = event.clientY - last.y;
        if (!dx && !dy) return;
        last.x = event.clientX;
        last.y = event.clientY;
        setManual(previous => {
          const view = previous ?? viewport;
          return { ...view, x: view.x + dx, y: view.y + dy };
        });
      }}
      onLostPointerCapture={() => { drag.current = null; }}
    />
    <div className="board-presentation-controls react-flow__controls horizontal" role="group" aria-label={t(language, "presentationView")}>
      <ControlButton type="button" title={t(language, "presentationZoomIn")} aria-label={t(language, "presentationZoomIn")} disabled={!ready || viewport.zoom >= 2}
        onClick={() => zoomBy(1.2)}><Plus /></ControlButton>
      <ControlButton type="button" title={t(language, "presentationZoomOut")} aria-label={t(language, "presentationZoomOut")} disabled={!ready || viewport.zoom <= 0.05}
        onClick={() => zoomBy(1 / 1.2)}><Minus /></ControlButton>
      <output aria-label={t(language, "presentationZoomLevel")}>{percent < 1 ? Number(percent.toPrecision(2)) : Math.round(percent)}%</output>
      <ControlButton type="button" title={t(language, "presentationFit")} aria-label={t(language, "presentationFit")}
        onClick={onFit}><Maximize /></ControlButton>
    </div>
  </>;
}
