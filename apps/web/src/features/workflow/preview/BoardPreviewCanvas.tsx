import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Background, ReactFlow, ReactFlowProvider, type EdgeTypes, type NodeTypes, type Viewport } from "@xyflow/react";
import { StickyNoteActionsProvider } from "../nodes/StickyNoteActions";
import type { WorkflowEdge, WorkflowNode } from "../types/workflow";
import PresentationControls from "./PresentationControls";
import { measurePreviewBounds } from "./measurePreviewBounds";
import { calculatePageDisplay, calculatePreviewLayout, type PreviewSettings } from "./previewLayout";

export type PreviewGraph = Readonly<{
  nodes: readonly WorkflowNode[];
  edges: readonly WorkflowEdge[];
  nodeTypes: NodeTypes;
  edgeTypes: EdgeTypes;
}>;

const noEditActions = {
  commitText: () => {},
  canResize: false,
  canEdit: () => false,
  readOnly: true,
  stopCapture: () => {},
  onEditingChange: () => {},
};

export default function BoardPreviewCanvas({ nodes, edges, nodeTypes, edgeTypes, settings, offset, thumbnail = false, onReadyChange }: PreviewGraph & {
  settings: PreviewSettings;
  offset: { x: number; y: number };
  thumbnail?: boolean;
  onReadyChange?: (ready: boolean) => void;
}) {
  const { language } = usePreferences();
  const areaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const remeasure = useRef<() => void>(null);
  const [manual, setManual] = useState<Viewport | null>(null);
  const [area, setArea] = useState({ width: 0, height: 0 });
  const graph = useMemo(() => {
    const visibleNodes = nodes.filter(node => !node.hidden);
    const ids = new Set(visibleNodes.map(node => node.id));
    return {
      nodes: visibleNodes.map(node => ({
        ...node, selected: false, draggable: false, dragging: false, resizing: false, connectable: false, selectable: false,
      })),
      edges: edges.filter(edge => !edge.hidden && ids.has(edge.source) && ids.has(edge.target))
        .map(edge => ({ ...edge, selected: false, selectable: false, focusable: false })),
    };
  }, [nodes, edges]);
  const [measurement, setMeasurement] = useState<{
    graph: typeof graph;
    bounds: ReturnType<typeof measurePreviewBounds>;
  }>();
  const bounds = measurement?.graph === graph ? measurement.bounds : undefined;
  const factor = thumbnail ? 4 : 1;
  const previewSettings: PreviewSettings = area.width > 0 && area.height > 0 ? {
    ...settings,
    pageSize: { preset: 'custom', width: area.width * factor, height: area.height * factor },
    orientation: area.width >= area.height ? 'landscape' : 'portrait',
  } : settings;
  const layout = calculatePreviewLayout(previewSettings, bounds ?? null, offset);
  const display = layout.status !== "invalid" ? calculatePageDisplay(layout.page, area) : null;

  useLayoutEffect(() => {
    const areaElement = areaRef.current;
    if (!areaElement) return;
    let frame = 0;
    const resize = new ResizeObserver(([entry]) => {
      if (!entry) return;
      cancelAnimationFrame(frame);
      const { width, height } = entry.contentRect;
      frame = requestAnimationFrame(() => setArea(previous =>
        previous.width === width && previous.height === height ? previous : { width, height },
      ));
    });
    resize.observe(areaElement);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let frame = 0;
    let active = true;
    const watched = new Set<Element>();
    const measure = () => {
      frame = 0;
      const current = new Set(canvas.querySelectorAll(".react-flow__node, .sticky-note-text, .react-flow__edge-textwrapper, .react-flow__edgelabel-renderer > *"));
      for (const element of watched) {
        if (!current.has(element)) {
          resize.unobserve(element);
          watched.delete(element);
        }
      }
      for (const element of current) {
        if (watched.has(element)) continue;
        resize.observe(element);
        watched.add(element);
      }
      const next = measurePreviewBounds(canvas, graph.nodes.length, graph.edges.length);
      setMeasurement(previous => {
        if (previous?.graph === graph) {
          const before = previous.bounds;
          if (before === next || (before && next
            && Math.abs(before.x - next.x) < 0.002 && Math.abs(before.y - next.y) < 0.002
            && Math.abs(before.width - next.width) < 0.002 && Math.abs(before.height - next.height) < 0.002)) return previous;
        }
        return { graph, bounds: next };
      });
    };
    const schedule = () => {
      if (active && !frame) frame = requestAnimationFrame(measure);
    };
    const resize = new ResizeObserver(schedule);
    remeasure.current = measure;
    // Moving the viewport alone does not change board-space geometry.
    const mutations = new MutationObserver(records => {
      if (records.some(record => record.attributeName !== "style"
        || !(record.target instanceof Element && record.target.matches(".react-flow__viewport")))) schedule();
    });
    mutations.observe(canvas, { childList: true, subtree: true, attributes: true, characterData: true });
    void document.fonts?.ready.then(schedule);
    schedule();
    return () => {
      remeasure.current = null;
      active = false;
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
    };
  }, [graph]);

  const ready = display && layout.status === "ready";
  const clip = ready ? layout.clipRect : null;
  const zoom = ready ? layout.contentScale * display.displayScale : 1;
  const viewport = manual ?? (ready && clip ? {
    x: (layout.contentRect.x - clip.x) * display.displayScale - layout.sourceOrigin.x * zoom,
    y: (layout.contentRect.y - clip.y) * display.displayScale - layout.sourceOrigin.y * zoom,
    zoom,
  } : { x: 0, y: 0, zoom: 1 });
  const representable = Number.isFinite(viewport.x) && Number.isFinite(viewport.y) && Number.isFinite(viewport.zoom) && viewport.zoom > 0;
  const visible = representable && (!!ready || (!!manual && bounds === undefined));
  useEffect(() => { onReadyChange?.(visible); }, [visible, onReadyChange]);
  const status = layout.status === "invalid" || !representable ? t(language, "presentationInvalid")
    : bounds === undefined && !manual ? t(language, "presentationMeasuring") : bounds === null ? t(language, "presentationEmpty") : null;

  return (
    <div className={`board-preview-stage${thumbnail ? ' board-thumbnail-stage' : ''}`}>
      <div ref={areaRef} className="board-preview-area" aria-label={t(language, "presentationContent")}>
        <div ref={canvasRef} className="board-preview-flow editor-wrap" inert data-ready={visible} style={visible && clip && display ? {
          left: display.x + clip.x * display.displayScale,
          top: display.y + clip.y * display.displayScale,
          width: clip.width * display.displayScale,
          height: clip.height * display.displayScale,
        } : undefined}>
          <ReactFlowProvider>
            <StickyNoteActionsProvider actions={noEditActions}>
              <ReactFlow<WorkflowNode, WorkflowEdge>
                nodes={graph.nodes} edges={graph.edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
                viewport={representable ? viewport : { x: 0, y: 0, zoom: 1 }}
                minZoom={Number.MIN_VALUE} maxZoom={Number.MAX_VALUE}
                nodesDraggable={false} nodesConnectable={false} nodesFocusable={false} edgesFocusable={false}
                elementsSelectable={false} deleteKeyCode={null} disableKeyboardA11y
                zoomOnScroll={false} zoomOnPinch={false} zoomOnDoubleClick={false}
                panOnDrag={false} panOnScroll={false} preventScrolling={false}
                onlyRenderVisibleElements={false}
              >
                {settings.showGrid && <Background gap={18} size={1} color="#dbdbe0" />}
              </ReactFlow>
            </StickyNoteActionsProvider>
          </ReactFlowProvider>
        </div>
        {!thumbnail && <PresentationControls viewport={viewport} setManual={setManual} ready={visible}
          onFit={() => { remeasure.current?.(); setManual(null); }} />}
        {!thumbnail && status && <div className="board-preview-message" role="status">{status}</div>}
      </div>
    </div>
  );
}
