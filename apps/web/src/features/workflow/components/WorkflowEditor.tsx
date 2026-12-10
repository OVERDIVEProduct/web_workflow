import BoardPreviewDialog from "../preview/BoardPreviewDialog";
import { CheckCircle, RotateCcw, X } from "lucide-react";
import {
  Avatar, CommentDiscussion, CommentFloatingPanel, CommentIconButton, CommentMarkers, CommentOverview, CurrentCommentAvatar, useBoardComments,
} from "../comments/BoardComments";
import { CommentComposer, CommentDrafts } from "../comments/CommentComposer";
import { CommentConfirm, useCommentConfirm } from "../comments/CommentConfirm";
import { createComment, resolveComment, type CommentPoint, type CommentThread } from "../comments/commentStore";
import { useCommentIdentity } from "../comments/useCommentIdentity";
import { fetchExecution, readExecutionJson } from "../api/executionApi";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { useOutletContext } from "react-router";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  ViewportPortal,
  addEdge,
  useNodesState,
  useEdgesState,
  type Connection,
  type NodeChangeset,
  type EdgeChangeset,
  type EdgeProps,
  type NodeTypes,
  type ReactFlowInstance,
} from "@xyflow/react";
import WorkflowNodeCard, {
  NodeExecutionStates,
  type NodeExecutionState,
} from "../nodes/WorkflowNodeCard";
import { executableNodeKinds, getNodeDefinition, getTriggerDefinition, isTriggerNode } from "../nodes/registry";
import { AnnotationPanel, type AnnotationKind, type AnnotationStyle } from "./AnnotationPanel";
import ArrowPanel from "./ArrowPanel";
import { fixedAspectShapeIndexes } from "./shapeOptions";
import ArrowEdge from "./ArrowEdge";
import NodeConfigEditor, { type ConfigChange } from "./NodeConfigEditor";
import { createStarterGraph, createWorkflowNode } from "../nodes/workflowNodeFactory";
import ExecutionPanel, { type WorkflowRun } from "./ExecutionPanel";
import { changedExecutionNodes } from "../../../../../../packages/shared/src/executionGraph.js";
import {
  EditorHeaderActions,
  EditorToolbar,
  EditorToolPanel,
} from "./EditorChrome";
import TemplateGroupPanel from "./TemplateGroupPanel";
import { TemplateCards, TemplateThumbnail } from "../templates/TemplateCards";
import type { BoardTemplate, Side } from "../templates/catalog";
import {
  instantiateTemplate, ungroupTemplateNodes, resizeTemplateNode, templateGroupBounds, transformTemplateGroup,
  addFlowObject, flowObjectTypes, extendJourneyGrid, extendTemplateNode, extendMindMapBranch, extendTimeline,
  mindMapAddOptions, openTemplateSides, resolveJourneyNodes, timelineEventSide, timelineRole,
  extendLearningMap, extendOrganization, groupTemplateId, learningAddOptions, learningNodesFor,
  organizationAddOptions, templateHandleId, templateSides,
  type FlowAddLocation, type FlowObjectType, type ResizeDirection,
} from "../templates/instantiate";
import "./editorChrome.css";
import "./httpRequestEditor.css";
import StickyNoteNode, { TemplateEditRequestContext } from "../nodes/StickyNoteNode";
import { StickyNoteActionsProvider } from "../nodes/StickyNoteActions";
import {
  readWorkflowInitialization,
  useCollaborativeWorkflow,
  type Graph,
} from "../collaboration/useCollaborativeWorkflow";
import type {
  WorkflowNode,
  WorkflowEdge,
  WorkflowNodeKind,
  WorkflowDocument,
  TemplateGroup,
} from "../types/workflow";
import { fetchWorkflowDocument, saveWorkflowDocument } from "../api/workflowApi";
import type { PinnedData } from "../../../../../../packages/shared/src/pinnedData.js";
import { validatePinnedData, validatePinnedDataCollection } from "../../../../../../packages/shared/src/pinnedData.js";

function WorkflowArrowEdge(props: EdgeProps) {
  const routing = props.data?.flowRouting as { offset?: unknown; stepPosition?: unknown } | undefined;
  if (typeof routing?.offset === "number" && typeof routing.stepPosition === "number") {
    return <ArrowEdge {...props} {...{ offset: routing.offset, stepPosition: routing.stepPosition }} />;
  }
  return <ArrowEdge {...props} />;
}

const edgeTypes = { overdrive: WorkflowArrowEdge };
const nodeTypes: NodeTypes = {
  ...Object.fromEntries(executableNodeKinds.map((kind) => [kind, WorkflowNodeCard])) as NodeTypes,
  stickyNote: StickyNoteNode,
};
const clone = <T,>(value: T): T => structuredClone(value);

function documentKey(id: string, templateTest: boolean) {
  return `${templateTest ? "overdrive:template-test" : "overdrive"}:workflow:${id}`;
}

function loadDocument(id: string, templateTest: boolean): WorkflowDocument | undefined {
  try {
    const saved = localStorage.getItem(documentKey(id, templateTest));
    if (!saved) return;
    const parsed: unknown = JSON.parse(saved);
    if (
      parsed &&
      typeof parsed === "object" &&
      "nodes" in parsed &&
      "edges" in parsed &&
      Array.isArray(parsed.nodes) &&
      Array.isArray(parsed.edges)
    )
      return parsed as WorkflowDocument;
  } catch {
    /* 使用範例 */
  }
}
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    Boolean(
      target.closest('input, textarea, select, [contenteditable="true"]'),
    ) || target.isContentEditable
  );
}

const demoGraph = createStarterGraph();
const emptyGraph: Graph = { nodes: [], edges: [] };
const API_BASE = import.meta.env.VITE_EXEC_API_URL || "/api";
const groupResizeDirections = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
const resizeDirectionLabels = { nw: "左上", n: "上", ne: "右上", e: "右", se: "右下", s: "下", sw: "左下", w: "左" };
const templateSideLabels = { top: "上", right: "右", bottom: "下", left: "左" };
type ExpansionPoint = { x: number; y: number };
type ExpansionHover = { kind: "node" | "edge"; id: string; point?: ExpansionPoint };
type ExpansionObstacle = ExpansionPoint & { radius: number };
const expansionButtonRadius = 10;
const expansionEdgeGap = 3;

type GuideSegment = { start: ExpansionPoint; end: ExpansionPoint };
type TemplateGap = { side: Side; distance: number; start: number; end: number; outside: number };
const templateGuideTolerance = 3;

function isMeasuredTemplate(kind?: string) {
  return kind === "learning-map" || kind === "journey-map";
}

function templateGuideMembers(nodes: WorkflowNode[], groups: TemplateGroup[]) {
  const selected = nodes.filter(node => node.selected);
  if (selected.length !== 1) return;
  const [target] = selected;
  const layout = target.data.templateLayout;
  if (!layout?.id || !isMeasuredTemplate(layout.kind) ||
    !target.data.templateGeometry || target.data.templateGrouped ||
    groups.some(group => group.nodeIds.includes(target.id))) return;
  return {
    target,
    neighbors: nodes.filter(node => node.id !== target.id && node.data.templateGeometry &&
      !node.data.templateGrouped && node.data.templateLayout?.id === layout.id && node.data.templateLayout.kind === layout.kind),
  };
}

function calculateTemplateGuides(target: WorkflowNode, neighbors: WorkflowNode[], manipulating: boolean) {
  const bounds = templateGroupBounds([target]);
  const neighborsBounds = neighbors.map(node => templateGroupBounds([node]));
  const gaps: TemplateGap[] = [];
  const alignments: (GuideSegment & { horizontal: boolean })[] = [];

  for (const axis of ["x", "y"] as const) {
    const horizontal = axis === "x";
    const cross = horizontal ? "y" : "x";
    const length = horizontal ? "width" : "height";
    const breadth = horizontal ? "height" : "width";
    const point = (along: number, across: number) => horizontal ? { x: along, y: across } : { x: across, y: along };
    const beforeSide = horizontal ? "left" : "top";
    const afterSide = horizontal ? "right" : "bottom";
    const nearest: Partial<Record<Side, TemplateGap>> = {};
    const aligned = new Map<number, GuideSegment>();

    for (const other of neighborsBounds) {
      if (manipulating) {
        for (const fraction of [0, 0.5, 1]) {
          const edge = bounds[cross] + bounds[breadth] * fraction;
          const otherEdge = other[cross] + other[breadth] * fraction;
          if (Math.abs(edge - otherEdge) > templateGuideTolerance) continue;
          const existing = aligned.get(edge);
          const start = Math.min(existing?.start[axis] ?? bounds[axis], other[axis]);
          const end = Math.max(existing?.end[axis] ?? bounds[axis] + bounds[length], other[axis] + other[length]);
          aligned.set(edge, { start: point(start, edge), end: point(end, edge) });
        }
      }
      const before = other[axis] + other[length] <= bounds[axis];
      if (!before && other[axis] < bounds[axis] + bounds[length]) continue;
      const side = before ? beforeSide : afterSide;
      const start = before ? other[axis] + other[length] : bounds[axis] + bounds[length];
      const end = before ? bounds[axis] : other[axis];
      const distance = end - start;
      const crossStart = Math.max(bounds[cross], other[cross]);
      const crossEnd = Math.min(bounds[cross] + bounds[breadth], other[cross] + other[breadth]);
      if (crossEnd > crossStart && distance < (nearest[side]?.distance ?? Infinity)) {
        const outside = horizontal ? bounds.y : bounds.x + bounds.width;
        nearest[side] = { side, distance, start, end, outside };
      }
    }

    const before = nearest[beforeSide];
    const after = nearest[afterSide];
    if (before) gaps.push(before);
    if (after) gaps.push(after);
    for (const line of aligned.values()) alignments.push({ ...line, horizontal });
  }
  return { gaps, alignments };
}

function TemplateMeasurementGuides({ target, neighbors, manipulating, zoom, buttons, resizeHandles }: {
  target: WorkflowNode;
  neighbors: WorkflowNode[];
  manipulating: boolean;
  zoom: number;
  buttons: Iterable<ExpansionPoint>;
  resizeHandles: boolean;
}) {
  const { gaps, alignments } = calculateTemplateGuides(target, neighbors, manipulating);
  if (!gaps.length && !alignments.length) return null;

  const obstacles = [...buttons].map(point => ({ ...point, halfWidth: 12, halfHeight: 12 }));
  const bounds = templateGroupBounds([target]);
  if (resizeHandles) {
    for (const x of [bounds.x, bounds.x + bounds.width]) {
      for (const y of [bounds.y, bounds.y + bounds.height]) obstacles.push({ x, y, halfWidth: 9, halfHeight: 9 });
    }
  }
  for (const node of [target, ...neighbors]) {
    const { x, y, width, height } = templateGroupBounds([node]);

    if (node.data.config?.kind !== "shape" || node.connectable === false ||
      (node.data.learningCell && node.data.learningCell.order !== 0)) continue;
    for (const port of node.data.learningCell ? ["left", "right"] as const : templateSides) {
      obstacles.push({
        x: x + width * (port === "left" ? 0 : port === "right" ? 1 : 0.5),
        y: y + height * (port === "top" ? 0 : port === "bottom" ? 1 : 0.5),
        halfWidth: 10 * zoom,
        halfHeight: 10 * zoom,
      });
    }
  }

  const tick = 4;
  const dimensions = gaps.flatMap(({ side, start, end, distance, outside }) => {
    const text = `${Math.round(distance)} px`;
    const horizontal = side === "left" || side === "right";
    const cross = horizontal ? "y" : "x";
    const axis = horizontal ? "x" : "y";
    const direction = horizontal ? -1 : 1;
    const middle = (start + end) / 2;
    const halfWidth = (text.length * 7 + 4) / 2;
    const halfHeight = 9;
    const labelAlong = horizontal ? halfWidth : halfHeight;
    const labelAcross = horizontal ? halfHeight : halfWidth;
    const labelOffset = labelAcross + tick + 3;
    const alongStart = Math.min(start, middle - labelAlong / zoom);
    const alongEnd = Math.max(end, middle + labelAlong / zoom);
    const outerExtent = labelOffset + labelAcross;
    // Move the line and its label as one annotation, keeping both edge projections fixed.
    const blocked = obstacles.flatMap(obstacle => {
      const along = (horizontal ? obstacle.halfWidth : obstacle.halfHeight) / zoom;
      if (obstacle[axis] + along <= alongStart || obstacle[axis] - along >= alongEnd) return [];
      const across = horizontal ? obstacle.halfHeight : obstacle.halfWidth;
      const position = obstacle[cross] * direction;
      return [{ start: position - (across + outerExtent + 2) / zoom, end: position + (across + tick + 2) / zoom }];
    });
    const preferred = outside * direction + 12 / zoom;
    let offset = preferred;
    for (const interval of blocked.sort((a, b) => a.start - b.start)) {
      if (offset <= interval.start) break;
      offset = Math.max(offset, interval.end);
    }
    const point = (along: number, across: number) => horizontal ? { x: along, y: across } : { x: across, y: along };
    if ((offset - preferred) * zoom > 6) return [];
    const label = point(middle, (offset + labelOffset / zoom) * direction);
    obstacles.push({ ...label, halfWidth, halfHeight });
    return {
      side, horizontal, text,
      start: point(start, offset * direction), end: point(end, offset * direction),
      label,
    };
  });

  return (
    <ViewportPortal>
      <div className="template-measurements" aria-hidden="true">
        {alignments.length > 0 && (
          <svg className="template-alignment-lines" width="100%" height="100%">
            {alignments.map(({ start, end, horizontal }) => (
              <line key={horizontal ? `h${start.y}` : `v${start.x}`} className="template-alignment-line"
                x1={start.x} y1={start.y} x2={end.x} y2={end.y} />
            ))}
          </svg>
        )}
        {dimensions.length > 0 && (
          <svg className="template-measurement-lines" width="100%" height="100%">
            {dimensions.map(({ side, start, end, horizontal }) => (
              <g key={side}>
                <line className="template-gap-line" x1={start.x} y1={start.y} x2={end.x} y2={end.y} />
                <path className="template-gap-endpoints" d={[start, end].map(({ x, y }) => horizontal
                  ? `M${x} ${y - tick / zoom} V${y + tick / zoom}`
                  : `M${x - tick / zoom} ${y} H${x + tick / zoom}`).join(" ")} />
              </g>
            ))}
          </svg>
        )}
        {dimensions.map(({ side, label, text }) => (
          <span key={side} className="template-gap-label" style={{ left: label.x, top: label.y }}>
            {text}
          </span>
        ))}
      </div>
    </ViewportPortal>
  );
}

function sameExpansion(a?: ExpansionHover, b?: ExpansionHover) {
  return Boolean(a && b && a.kind === b.kind && a.id === b.id);
}

function expansionButtonPosition(bounds: { x: number; y: number; width: number; height: number },
  side: Side, zoom: number, obstacles: ExpansionObstacle[]) {
  const horizontal = side === "left" || side === "right";
  const normal = horizontal ? "x" : "y", tangent = horizontal ? "y" : "x";
  const sign = side === "left" || side === "top" ? -1 : 1;
  const edge = {
    x: (bounds.x + bounds.width * (side === "left" ? 0 : side === "right" ? 1 : 0.5)) * zoom,
    y: (bounds.y + bounds.height * (side === "top" ? 0 : side === "bottom" ? 1 : 0.5)) * zoom,
  };
  const limit = (horizontal ? bounds.height : bounds.width) * zoom / 2;
  const clearance = expansionButtonRadius + 1;
  const ideal = expansionButtonRadius + expansionEdgeGap;
  const placed = obstacles.map(item => ({ x: item.x * zoom, y: item.y * zoom, radius: item.radius + clearance }));
  const distances = [ideal, ...placed.map(item => sign * (item[normal] - edge[normal]) + item.radius)
    .filter(distance => distance > ideal)].sort((a, b) => a - b);
  for (const distance of distances) {
    const center = edge[normal] + sign * distance;
    const blockers = placed.filter(item => Math.abs(item[normal] - center) < item.radius - 0.001);
    const offsets = [0, ...blockers.flatMap(item => [
      item[tangent] - edge[tangent] - item.radius, item[tangent] - edge[tangent] + item.radius,
    ])].sort((a, b) => Math.abs(a) - Math.abs(b));
    const offset = offsets.find(value => Math.abs(value) <= limit &&
      blockers.every(item => Math.abs(edge[tangent] + value - item[tangent]) >= item.radius - 0.001));
    if (offset !== undefined) {
      const anchor = { ...edge, [tangent]: edge[tangent] + offset };
      const button = { ...anchor, [normal]: center };
      return { anchor: { x: anchor.x / zoom, y: anchor.y / zoom }, x: button.x / zoom, y: button.y / zoom };
    }
  }
  const anchor = { x: edge.x / zoom, y: edge.y / zoom };
  const position = { ...anchor, [normal]: (edge[normal] + sign * ideal) / zoom };
  return { anchor, ...position };
}

function splitTemplateTestGraph(graph: Graph) {
  const localIds = new Set(graph.nodes.filter(node => node.data.templateGeometry).map(node => node.id));
  const localEdge = (edge: WorkflowEdge) => localIds.has(edge.source) || localIds.has(edge.target);
  return {
    local: {
      nodes: graph.nodes.filter(node => localIds.has(node.id)),
      edges: graph.edges.filter(localEdge),
    },
    shared: {
      nodes: graph.nodes.filter(node => !localIds.has(node.id)),
      edges: graph.edges.filter(edge => !localEdge(edge)),
    },
  };
}

function isPlacementSurface(target: EventTarget | null) {
  return target instanceof Element &&
    Boolean(target.closest(".react-flow__pane, .react-flow__node, .react-flow__edge")) &&
    !target.closest(".editor-dock, .react-flow__controls, .react-flow__minimap, .react-flow__handle");
}

export default function WorkflowEditor({ workflowId, templateTest = false }: {
  workflowId: string;
  templateTest?: boolean;
}) {
  const localTemplates = import.meta.env.DEV && window.location.protocol === "http:" &&
    ["127.0.0.1", "localhost"].includes(window.location.hostname);
  const outlet = useOutletContext<{
    workflowHeader: HTMLDivElement | null;
  } | null>();
  const workflowHeader = templateTest ? null : outlet?.workflowHeader;
  const [previewOpen, setPreviewOpen] = useState(false);
  const [toolMode, setToolMode] = useState<"select" | "pan">("select");
  const [toolPanelChoice, setToolPanel] = useState<"nodes" | "templates" | null>();
  const [placementTemplate, setPlacementTemplate] = useState<BoardTemplate>();
  const [placementPoint, setPlacementPoint] = useState<{ x: number; y: number }>();
  const placementPointer = useRef<{ x: number; y: number }>(null);
  const [groups, setGroups] = useState<TemplateGroup[]>([]);
  const groupsRef = useRef<TemplateGroup[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string>();
  const [activeTemplateNodeId, setActiveTemplateNodeId] = useState<string>();
  const [templateEditRequest, setTemplateEditRequest] = useState<string>();
  const [expansionHover, setExpansionHover] = useState<ExpansionHover>();
  const [templateZoom, setTemplateZoom] = useState(1);
  const [measurementGestureId, setMeasurementGestureId] = useState<string>();
  useEffect(() => {
    if (!measurementGestureId || previewOpen) return;
    const clear = () => setMeasurementGestureId(undefined);
    const clearOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") clear(); };
    window.addEventListener("pointerup", clear, true);
    window.addEventListener("pointercancel", clear, true);
    window.addEventListener("blur", clear);
    window.addEventListener("keydown", clearOnEscape, true);
    return () => {
      window.removeEventListener("pointerup", clear, true);
      window.removeEventListener("pointercancel", clear, true);
      window.removeEventListener("blur", clear);
      window.removeEventListener("keydown", clearOnEscape, true);
    };
  }, [measurementGestureId, previewOpen]);
  const [selectedExpansionEdge, setSelectedExpansionEdge] = useState<ExpansionHover>();
  const [flowMenu, setFlowMenu] = useState<{ location: FlowAddLocation; point: ExpansionPoint }>();
  const expansionTimer = useRef<ReturnType<typeof setTimeout>>(null);
  const activeExpansion = useRef<ExpansionHover>(undefined);
  const pointerExpansion = useRef<ExpansionHover>(undefined);
  const focusedExpansion = useRef<ExpansionHover>(undefined);
  const expansionPointer = useRef<ExpansionPoint>(undefined);
  const flowMenuRef = useRef<HTMLDivElement>(null);
  const selectedGroup = groups.find(group => group.id === selectedGroupId);
  const groupForNode = (id: string) => groups.find(group => group.nodeIds.includes(id));
  const [annotationId, setAnnotationId] = useState<string | null>(null);
  const [editingAnnotationId, setEditingAnnotationId] = useState<string>();
  const [edgePanelId, setEdgePanelId] = useState<string | null>(null);
  const [draftKind, setDraftKind] = useState<AnnotationKind>();
  const [draftStyles, setDraftStyles] = useState<Partial<Record<AnnotationKind, AnnotationStyle>>>({});
  const [panelVersion, setPanelVersion] = useState(0);
  const [closingStyle, setClosingStyle] = useState<AnnotationStyle>();
  const localSaved = useMemo(() => loadDocument(workflowId, templateTest), [workflowId, templateTest]);
  const [remoteSaved, setRemoteSaved] = useState<WorkflowDocument | null>(null);
  const [persistenceReady, setPersistenceReady] = useState(false);
  useEffect(() => {
    setRemoteSaved(null);
    setPersistenceReady(false);
  }, [workflowId]);
  useEffect(() => {
    if (templateTest) return;
    let active = true;
    void fetchWorkflowDocument(workflowId)
      .then((document) => {
        if (!active) return;
        setRemoteSaved(document ?? null);
      })
      .catch(() => {
        // API is optional during local development; use localStorage fallback.
      })
      .finally(() => {
        if (active) setPersistenceReady(true);
      });
    return () => {
      active = false;
    };
  }, [workflowId, templateTest]);
  const initialization = readWorkflowInitialization(workflowId, templateTest);
  const savedDocument = initialization === "empty" ? emptyGraph : remoteSaved ?? localSaved;
  const saved = localTemplates && savedDocument ? splitTemplateTestGraph(savedDocument).shared : savedDocument;
  const defaultGraph = !templateTest && workflowId === "demo" && !initialization ? demoGraph : emptyGraph;
  const [nodes, setNodes] = useNodesState<WorkflowNode>(
    saved?.nodes ?? defaultGraph.nodes,
  );
  const [edges, setEdges] = useEdgesState<WorkflowEdge>(
    saved?.edges ?? defaultGraph.edges,
  );
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const editorRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<ReactFlowInstance<WorkflowNode, WorkflowEdge>>(null);
  const previewViewport = useRef<ReturnType<ReactFlowInstance["getViewport"]>>(null);

  function openBoardPreview() {
    previewViewport.current = flowRef.current?.getViewport() ?? null;
    setPreviewOpen(true);
  }

  function closeBoardPreview() {
    const previous = previewViewport.current;
    const current = flowRef.current?.getViewport();
    if (previous && current && (previous.x !== current.x || previous.y !== current.y || previous.zoom !== current.zoom)) {
      void flowRef.current?.setViewport(previous);
    }
    setPreviewOpen(false);
  }

  const templateGesture = useRef<{
    targetId: string;
    isGroup: boolean;
    isMultiSelection: boolean;
    pointerId: number;
    point: { x: number; y: number };
    nodes: WorkflowNode[];
    edges: WorkflowEdge[];
    direction?: ResizeDirection;
    measurementPending: boolean;
  }>(null);

  const applyGraph = useCallback((graph: Graph) => {
    nodesRef.current = graph.nodes;
    edgesRef.current = graph.edges;
    setNodes(graph.nodes);
    setEdges(graph.edges);
    if (graph.groups && graph.groups !== groupsRef.current) {
      groupsRef.current = graph.groups;
      setGroups(graph.groups);
    }
  }, [setNodes, setEdges]);

  const applyRemote = useCallback(
    (graph: Graph) => {
      // 保留本機選取狀態，避免 A 選取節點會干擾 B 的選取。
      const selectedNodes = new Set(
        nodesRef.current.filter((n) => n.selected).map((n) => n.id),
      );
      const selectedEdges = new Set(
        edgesRef.current.filter((e) => e.selected).map((e) => e.id),
      );
      const nextNodes: WorkflowNode[] = graph.nodes.map((n) => ({
        ...n,
        selected: selectedNodes.has(n.id),
      }));
      const nextEdges: WorkflowEdge[] = graph.edges.map((e) => ({
        ...e,
        selected: selectedEdges.has(e.id),
      }));
      applyGraph({ nodes: nextNodes, edges: nextEdges, groups: graph.groups });
      if (graph.groups) {
        setSelectedGroupId(id => graph.groups?.some(group => group.id === id) ? id : undefined);
        setAnnotationId(id => graph.nodes.some(node => node.id === id) ? id : null);
        setEdgePanelId(id => graph.edges.some(edge => edge.id === id) ? id : null);
      }
    },
    [applyGraph],
  );

  const collab = useCollaborativeWorkflow(
    workflowId,
    saved ?? defaultGraph,
    applyRemote,
    templateTest || persistenceReady,
    templateTest,
    localTemplates,
  );
  const threads = useBoardComments(collab.commentStore);
  const currentParticipant = collab.collaborators.find(participant => participant.isSelf);
  const { author: commentAuthor, latestAvatar, role: commentRole } = useCommentIdentity(
    workflowId, currentParticipant?.name,
  );
  const [commentOverview, setCommentOverview] = useState<"expanded" | "collapsed">();
  const commentOverviewButton = useRef<HTMLButtonElement>(null);
  const commentOverviewElement = useRef<HTMLElement>(null);
  const [commentPanel, setCommentPanel] = useState<
    { kind: "placing" } | { kind: "draft"; point: CommentPoint } | { kind: "discussion"; id: string; showResolved?: boolean }
  >();
  const commentConfirm = useCommentConfirm();
  const activeComment = commentPanel?.kind === "discussion"
    ? threads.find(thread => thread.id === commentPanel.id) : undefined;
  const lastDiscussion = useRef<CommentThread>(undefined);
  useEffect(() => {
    if (activeComment) lastDiscussion.current = activeComment;
    else if (commentPanel?.kind !== "discussion") lastDiscussion.current = undefined;
  }, [activeComment, commentPanel]);
  const removedComment = commentPanel?.kind === "discussion" && !activeComment &&
    lastDiscussion.current?.id === commentPanel.id ? lastDiscussion.current : undefined;
  const visibleDiscussion = activeComment ?? (removedComment && {
    ...removedComment, root: { ...removedComment.root, body: "", deleted: true }, replies: [],
  });
  const selectedCommentId = activeComment && (!activeComment.resolved ||
    (commentPanel?.kind === "discussion" && commentPanel.showResolved)) ? activeComment.id : undefined;
  const commentDraft = commentPanel?.kind === "draft" ? { point: commentPanel.point, author: commentAuthor } : undefined;
  const openOverview = () => setCommentOverview(value => value ? undefined : "expanded");
  const closeComment = () => commentConfirm.guard(() => setCommentPanel(undefined));

  function changeCommentTool(action: () => void) {
    if (!commentPanel) { action(); return; }
    commentConfirm.guard(() => { setCommentPanel(undefined); action(); });
  }

  function startComment() {
    changeCommentTool(() => {
      setPlacementTemplate(undefined);
      setPlacementPoint(undefined);
      setDraftKind(undefined);
      setAnnotationId(null);
      setEdgePanelId(null);
      setClosingStyle(undefined);
      setFlowMenu(undefined);
      setToolMode("select");
      setCommentPanel({ kind: "placing" });
    });
  }

  function openComment(thread: CommentThread, locate = false) {
    const collapseOverview = () => setCommentOverview(value => value === "expanded" ? "collapsed" : value);
    if (commentPanel?.kind === "discussion" && commentPanel.id === thread.id && !locate) {
      collapseOverview();
      return;
    }
    const open = () => {
      collapseOverview();
      const flow = flowRef.current;
      const board = editorRef.current?.getBoundingClientRect();
      if (locate && flow && board) {
        const zoom = flow.getZoom();
        const overview = commentOverviewElement.current?.getBoundingClientRect();
        const available = overview && overview.left - board.left > 240 ? overview.left - board.left : board.width;
        const offset = available * .42 - board.width * .5;
        void flow.setCenter(thread.point.x - offset / zoom, thread.point.y, { zoom, duration: 180 });
      }
      setCommentPanel({ kind: "discussion", id: thread.id, showResolved: locate && thread.resolved });
    };
    if (commentPanel?.kind === "discussion" && commentPanel.id === thread.id) open();
    else commentConfirm.guard(open);
  }

  function placeComment(event: ReactMouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (!flowRef.current) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const point = flowRef.current.screenToFlowPosition(event.detail
      ? { x: event.clientX, y: event.clientY }
      : { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }, { snapToGrid: false });
    setCommentPanel({ kind: "draft", point });
  }
  const defaultToolPanel = localTemplates && collab.createdFromTemplate === true ? null : "nodes";
  const toolPanel = toolPanelChoice === undefined ? defaultToolPanel : toolPanelChoice;
  const { publish, stopCapture, undo, redo, ready, saveSnapshot } = collab;
  const executionGraph = useMemo(() => {
    const graph = { nodes, edges };
    return localTemplates ? splitTemplateTestGraph(graph).shared : graph;
  }, [nodes, edges, localTemplates]);
  const clipboard = useRef<(Graph & { groupName?: string; templateId?: string }) | null>(null);
  const pasteCount = useRef(0);
  // 只控制 HTTP Request 測試設定頁的開關；不更動流程資料。
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [executionOpen, setExecutionOpen] = useState(false);
  const [run, setRun] = useState<WorkflowRun | null>(null);
  const [runError, setRunError] = useState("");
  const [canvasError, setCanvasError] = useState("");
  const hasTrigger = nodes.some((node) => isTriggerNode(node.type));
  useEffect(() => {
    if (!hasTrigger) setCanvasError("");
  }, [hasTrigger]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [activeTargetId, setActiveTargetId] = useState<string>();
  const [executionSession] = useState(() => crypto.randomUUID());
  const [startingRun, setStartingRun] = useState(false);
  const [previousRuns, setPreviousRuns] = useState<WorkflowRun[]>([]);
  const executing =
    startingRun ||
    Boolean(
      activeRunId &&
      (!run || run.status === "queued" || run.status === "running"),
    );
  const staleNodeIds = useMemo(
    () =>
      run?.snapshot
        ? changedExecutionNodes(run.snapshot, executionGraph)
        : new Set<string>(),
    [run?.snapshot, executionGraph],
  );
  const executionScope = useMemo(() => {
    if (!run?.targetNodeId) return null;
    const ids = new Set([run.targetNodeId]);
    for (const id of ids) for (const edge of run.snapshot?.edges || []) if (edge.target === id) ids.add(edge.source);
    return ids;
  }, [run]);
  const canvasStates = useMemo(() => {
    const states = new Map<string, NodeExecutionState>();
    for (const entry of [run, ...previousRuns.slice().reverse()]) {
      if (!entry?.snapshot) continue;
      const changed = changedExecutionNodes(entry.snapshot, executionGraph);
      for (const item of entry.nodeRuns.slice().reverse()) {
        if (states.has(item.nodeId)) continue;
        states.set(item.nodeId, { status: item.status, stale: changed.has(item.nodeId), count: entry.nodeRuns.filter(n => n.nodeId === item.nodeId).length });
      }
    }
    return states;
  }, [run, previousRuns, executionGraph]);
  const editingNode = nodes.find((node) => node.id === editingNodeId);
  const isEditingRunTarget = Boolean(
    editingNodeId && activeTargetId === editingNodeId,
  );
  const editingRun = isEditingRunTarget
    ? run
    : [run, ...previousRuns.slice().reverse()].find((entry) =>
        entry?.nodeRuns.some((node) => node.nodeId === editingNodeId),
      );
  const editingStale = Boolean(
    editingNodeId &&
    editingRun?.snapshot &&
    changedExecutionNodes(editingRun.snapshot, executionGraph).has(
      editingNodeId,
    ),
  );

  const updateGraph = useCallback(
    (next: Graph) => {
      const previous = { nodes: nodesRef.current, edges: edgesRef.current, groups: groupsRef.current };
      applyGraph(next);
      publish(next, previous);
    },
    [applyGraph, publish],
  );

  const updateNodeConfig = useCallback(
    (
      id: string,
      changes: ConfigChange[],
      defaults: Record<string, unknown>,
    ) => {
      const current = nodesRef.current;
      const target = current.find((n) => n.id === id);
      if (!target) throw Error("此節點已被刪除。");
      if (!ready) throw Error("協作文件尚未載入。");
      const existing = target.data.config ?? {};
      const config = { ...defaults, ...existing };
      for (const { key, expected, value } of changes) {
        if (
          JSON.stringify(existing[key]) !== JSON.stringify(expected) &&
          JSON.stringify(existing[key]) !== JSON.stringify(value)
        ) {
          throw Error(
            `協作者已變更「${key}」。請重新開啟設定，確認共享值後再修改。`,
          );
        }
        if (value === undefined) delete config[key];
        else
          Object.defineProperty(config, key, {
            value,
            writable: true,
            enumerable: true,
            configurable: true,
          });
      }
      if (JSON.stringify(existing) === JSON.stringify(config)) return config;
      const next = current.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, config } } : n,
      );
      stopCapture();
      updateGraph({ nodes: next, edges: edgesRef.current });
      stopCapture();
      return config;
    },
    [ready, updateGraph, stopCapture],
  );

  const updateNodePinnedData = useCallback(
    (id: string, pinnedData: PinnedData | null) => {
      if (!ready) throw Error("協作文件尚未載入。");
      const current = nodesRef.current;
      const target = current.find((node) => node.id === id);
      if (!target) throw Error("此節點已被刪除。");
      if (pinnedData) {
        const handles = getNodeDefinition(target.type)?.outputHandles ?? [];
        const error = validatePinnedData(pinnedData, handles);
        if (error) throw Error(error);
      }
      const collectionError = validatePinnedDataCollection(current.map((node) =>
        node.id === id ? pinnedData ?? undefined : node.data.pinnedData,
      ));
      if (collectionError) throw Error(collectionError);
      const next = current.map((node) => {
        if (node.id !== id) return node;
        const data = { ...node.data };
        if (pinnedData) data.pinnedData = structuredClone(pinnedData);
        else delete data.pinnedData;
        return { ...node, data };
      });
      stopCapture();
      updateGraph({ nodes: next, edges: edgesRef.current });
      stopCapture();
    },
    [ready, updateGraph, stopCapture],
  );

  const startWorkflow = useCallback(
    async (targetNodeId?: string) => {
      if (templateTest || executing) return;
      setStartingRun(true);
      setRunError("");
      try {
        const triggerDefinition = getTriggerDefinition();
        const triggers = nodesRef.current.filter((node) => isTriggerNode(node.type));
        if (!triggers.length) throw Error(triggerDefinition?.missingTriggerError ?? "請先新增觸發節點");
        if (triggers.length > 1)
          throw Error(triggerDefinition?.maxInstancesError ?? "請先修正重複的觸發節點。");
        const current = { nodes: nodesRef.current, edges: edgesRef.current };
        const graph = { id: workflowId, ...(localTemplates ? splitTemplateTestGraph(current).shared : current) };
        const submit = async (confirmWrites: boolean) => {
          const response = await fetchExecution(API_BASE, "/runs", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              graph,
              triggerId: triggers[0].id,
              targetNodeId,
              sessionKey: executionSession,
              confirmWrites,
            }),
          });
          return { response, data: await readExecutionJson(response) };
        };
        let result = await submit(false);
        if (
          result.response.status === 409 &&
          result.data.code === "CONFIRM_WRITES"
        ) {
          if (!window.confirm(result.data.error)) return;
          result = await submit(true);
        }
        if (!result.response.ok)
          throw Error(
            (result.data.errors || [result.data.error || "啟動失敗"]).join(
              "; ",
            ),
          );
        setRun(null);
        setActiveRunId(result.data.runId);
        setActiveTargetId(targetNodeId);
        setExecutionOpen(!targetNodeId);
      } catch (error) {
        setRunError(error instanceof Error ? error.message : String(error));
        if (!targetNodeId) setExecutionOpen(true);
        else throw error;
      } finally {
        setStartingRun(false);
      }
    },
    [workflowId, executionSession, executing, templateTest, localTemplates],
  );
  const cancelWorkflow = useCallback(async () => {
    if (!activeRunId) return;
    try {
      const response = await fetchExecution(API_BASE, `/runs/${activeRunId}/cancel`, {
        method: "POST",
        headers: { "x-execution-session": executionSession },
      });
      if (!response.ok) throw Error("無法取消執行。");
    } catch {
      setRunError("無法取消執行。");
    }
  }, [activeRunId, executionSession]);
  useEffect(() => {
    if (!activeRunId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const res = await fetchExecution(API_BASE, `/runs/${activeRunId}`, {
          signal: controller.signal,
          headers: { "x-execution-session": executionSession },
        });
        if (res.status === 404 && !controller.signal.aborted) {
          setRunError("這次執行已無法取得，請重新執行。");
          setActiveRunId(null);
          return;
        }
        if (!res.ok) throw Error("無法取得後端執行狀態");
        const data = (await readExecutionJson(res)) as WorkflowRun;
        if (controller.signal.aborted) return;
        setRun(data);
        setRunError("");
        if (["success", "failed", "cancelled"].includes(data.status)) {
          setPreviousRuns((history) =>
            [...history.filter((entry) => entry.id !== data.id), data].slice(
              -10,
            ),
          );
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
        setRunError("無法取得後端執行狀態");
      }
      timer = setTimeout(poll, 450);
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [activeRunId, executionSession]);

  const doAction = useCallback(
    (next: Graph) => {
      stopCapture();
      updateGraph(next);
      stopCapture();
    },
    [stopCapture, updateGraph],
  );

  const onNodesChange = useCallback(
    (changes: NodeChangeset<WorkflowNode>) => {
      if (!ready && !localTemplates) return;

      const previous = { nodes: nodesRef.current, edges: edgesRef.current };
      const previousById = new Map(previous.nodes.map(node => [node.id, node]));
      const nextNodes = changes.applyTo(previous.nodes).map(node => {
        const config = node.data.config;
        // Keep the user's resize height separate from content measurements so
        // deleting text can shrink the object back to the chosen minimum.
        if (node.type !== "stickyNote" || node.data.templateGeometry ||
          (config?.kind !== "text" && config?.kind !== "shape") ||
          !(node.resizing || previousById.get(node.id)?.resizing) || node.height === undefined) return node;
        const minimumHeight = Math.max(config.kind === "text" ? 40 : 160, node.height);
        if (config.minimumHeight === minimumHeight) return node;
        return { ...node, data: { ...node.data, config: { ...config, minimumHeight } } };
      });

      if (!ready) {
        const shared = previous.nodes.filter(node => !node.data.templateGeometry);
        const local = nextNodes.filter(node => node.data.templateGeometry);
        const before = previous.nodes.filter(node => node.data.templateGeometry);
        if (local.length === before.length && local.every((node, index) => node === before[index])) return;
        updateGraph({ nodes: [...shared, ...local], edges: previous.edges });
        return;
      }
      updateGraph({ nodes: nextNodes, edges: previous.edges });
    },
    [ready, localTemplates, updateGraph],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<WorkflowEdge>) => {
      if (!ready && !localTemplates) return;

      const previous = { nodes: nodesRef.current, edges: edgesRef.current };
      const nextEdges = changes.applyTo(previous.edges);

      if (!ready) {
        const { shared, local: before } = splitTemplateTestGraph(previous);
        const { local } = splitTemplateTestGraph({ nodes: previous.nodes, edges: nextEdges });
        if (local.edges.length === before.edges.length &&
          local.edges.every((edge, index) => edge === before.edges[index])) return;
        updateGraph({ nodes: previous.nodes, edges: [...shared.edges, ...local.edges] });
        return;
      }
      updateGraph({ nodes: previous.nodes, edges: nextEdges });
    },
    [ready, localTemplates, updateGraph],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (
        !connection.source ||
        !connection.target ||
        connection.source === connection.target
      )
        return;
      const source = nodesRef.current.find((n) => n.id === connection.source);
      const target = nodesRef.current.find((n) => n.id === connection.target);
      if (localTemplates && source?.type === "stickyNote" && target?.type === "stickyNote" &&
        source.data.config?.kind === "shape" && target.data.config?.kind === "shape" &&
        !source.data.templateGrouped && !target.data.templateGrouped &&
        (source.data.templateGeometry || target.data.templateGeometry)) {
        if ((source.data.learningCell && (source.data.learningCell.order !== 0 ||
          connection.sourceHandle !== templateHandleId("source", "right"))) ||
          (target.data.learningCell && (target.data.learningCell.order !== 0 ||
            connection.targetHandle !== templateHandleId("target", "left")))) return;
        doAction({
          nodes: nodesRef.current,
          edges: addEdge({
            ...connection,
            id: crypto.randomUUID(),
            type: "overdrive",
            data: { arrowPath: 0, arrowStart: 0, arrowEnd: 1 },
          }, edgesRef.current),
        });
        return;
      }
      const sourceDefinition = getNodeDefinition(source?.type);
      const targetDefinition = getNodeDefinition(target?.type);
      if (
        !ready ||
        !source ||
        !target ||
        source.type === "stickyNote" ||
        target.type === "stickyNote" ||
        !sourceDefinition?.outputHandles.length ||
        !targetDefinition?.inputHandles.length
      )
        return;
      const port = connection.sourceHandle || "main";
      if (!sourceDefinition.outputHandles.includes(port)) return;
      if (connection.targetHandle && !targetDefinition.inputHandles.includes(connection.targetHandle)) return;
      if (
        edgesRef.current.some(
          (e) =>
            e.source === connection.source &&
            e.target === connection.target &&
            (e.sourceHandle || "main") === port,
        )
      )
        return;
      const adjacency = new Map<string, string[]>();
      for (const edge of edgesRef.current) {
        adjacency.set(edge.source, [
          ...(adjacency.get(edge.source) ?? []),
          edge.target,
        ]);
      }
      const pending = [connection.target];
      const visited = new Set<string>();
      while (pending.length) {
        const current = pending.pop()!;
        if (current === connection.source) return;
        if (visited.has(current)) continue;
        visited.add(current);
        pending.push(...(adjacency.get(current) ?? []));
      }
      doAction({
        nodes: nodesRef.current,
        edges: addEdge(connection, edgesRef.current),
      });
    },
    [ready, localTemplates, doAction],
  );

  const addNode = useCallback(
    (type: WorkflowNodeKind, annotationKind: AnnotationKind = "sticky", at?: { x: number; y: number }) => {
      const canvas = editorRef.current;
      const flow = flowRef.current;
      const offlineShape = !ready && templateTest && type === "stickyNote" && annotationKind === "shape";
      if ((!ready && !offlineShape) || !canvas || !flow) return;
      const current = nodesRef.current;
      const definition = getNodeDefinition(type);
      if (definition?.maxInstances !== undefined &&
          current.filter((node) => node.type === type).length >= definition.maxInstances) {
        setCanvasError(definition.maxInstancesError ?? `此 Workflow 的 ${definition.displayName} 節點已達數量上限。`);
        return;
      }
      setCanvasError("");
      const bounds = canvas.getBoundingClientRect();
      const center = flow.screenToFlowPosition({
        x: bounds.left + bounds.width / 2,
        y: bounds.top + bounds.height / 2,
      });
      const topLeft = flow.screenToFlowPosition({
        x: bounds.left,
        y: bounds.top,
      });
      const bottomRight = flow.screenToFlowPosition({
        x: bounds.right,
        y: bounds.bottom,
      });
      const width = type === "stickyNote" ? 160 : 132;
      const height = type === "stickyNote" ? 160 : 112;
      const middle = { x: center.x - width / 2, y: center.y - height / 2 };
      const offsets = [
        [0, 0],
        [0, height + 24],
        [0, -height - 24],
        [width + 24, 0],
        [-width - 24, 0],
      ];
      const available = offsets
        .map(([x, y]) => ({ x: middle.x + x, y: middle.y + y }))
        .find(
          (position) =>
            position.x >= topLeft.x &&
            position.y >= topLeft.y &&
            position.x + width <= bottomRight.x &&
            position.y + height <= bottomRight.y &&
            !flow.getIntersectingNodes(
              { ...position, width, height },
              true,
              current,
            ).length,
        );
      const position =
        available ??
        (flow.getIntersectingNodes({ ...middle, width, height }, true, current)
          .length
          ? { x: middle.x + 18, y: middle.y + 18 }
          : middle);
      const newId = `${type}-${crypto.randomUUID()}`;
      const node = definition
        ? createWorkflowNode(type, newId, at ?? position)
        : {
            id: newId,
            type,
            position: at ?? position,
            selected: true,
            ...(offlineShape ? { style: { width, height }, draggable: true, connectable: true } : {}),
            data: {
              config: { ...draftStyles[annotationKind], kind: annotationKind },
              ...(offlineShape ? { templateGeometry: { width, height } } : {}),
              label: { sticky: "雙擊編輯便條紙", text: "輸入文字", shape: "形狀" }[annotationKind],
            },
          };
      const next: WorkflowNode[] = [
        ...current.map((node) =>
          node.selected ? { ...node, selected: false } : node,
        ),
        node,
      ];
      doAction({
        nodes: next,
        edges: edgesRef.current.map((edge) =>
          edge.selected ? { ...edge, selected: false } : edge,
        ),
      });
      if (type === "stickyNote") {
        setDraftKind(undefined);
        setEdgePanelId(null);
        setAnnotationId(newId);
        setToolPanel(null);
      }
    },
    [ready, templateTest, doAction, draftStyles],
  );

  const annotation = nodes.find(node => node.id === annotationId && node.type === "stickyNote");
  const styledEdge = edges.find(edge => edge.id === edgePanelId);
  const groupNodes = selectedGroup ? nodes.filter(node => selectedGroup.nodeIds.includes(node.id)) : [];
  const groupEdges = selectedGroup ? edges.filter(edge => selectedGroup.edgeIds.includes(edge.id)) : [];
  const groupBounds = groupNodes.length ? templateGroupBounds(groupNodes) : undefined;
  const selectedNodes = nodes.filter(node => node.selected);
  const multiTemplateNodes = localTemplates && !selectedGroup && selectedNodes.length > 1 &&
    selectedNodes.every(node => node.data.templateGeometry && node.data.templateLayout && !node.data.templateGrouped)
    ? selectedNodes : [];
  const multiTemplateIds = new Set(multiTemplateNodes.map(node => node.id));
  const multiTemplateEdges = edges.filter(edge => multiTemplateIds.has(edge.source) && multiTemplateIds.has(edge.target));
  const multiSelectionId = multiTemplateNodes.length ? JSON.stringify([...multiTemplateIds].sort()) : undefined;
  const selectedTemplateNode = localTemplates && !selectedGroup && !toolPanel && annotation?.selected &&
    !multiSelectionId && annotation.data.templateGeometry && !annotation.data.templateGrouped ? annotation : undefined;
  const resizeNode = selectedTemplateNode?.data.config?.kind === "text" ? undefined : selectedTemplateNode;
  const resizeTargetId = selectedGroup?.id ?? multiSelectionId ?? resizeNode?.id;
  const resizeBounds = editingAnnotationId ? undefined : groupBounds ?? (multiSelectionId ? templateGroupBounds(multiTemplateNodes) :
    resizeNode ? templateGroupBounds([resizeNode]) : undefined);
  const groupTemplate = selectedGroup && groupTemplateId(selectedGroup, groupNodes);
  const selectedGroupNode = groupNodes.find(node => node.id === activeTemplateNodeId);
  const expansionNode = selectedGroup ? selectedGroupNode : selectedTemplateNode;
  useEffect(() => () => {
    if (expansionTimer.current !== null) clearTimeout(expansionTimer.current);
  }, []);
  useEffect(() => {
    if (flowMenu) flowMenuRef.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [flowMenu]);
  useEffect(() => {
    if (templateEditRequest && !nodes.some(node => node.id === templateEditRequest)) {
      setTemplateEditRequest(undefined);
    }
  }, [nodes, templateEditRequest]);
  useEffect(() => {
    if (!templateGesture.current || templateGesture.current.targetId === resizeTargetId) return;
    templateGesture.current = null;
    setMeasurementGestureId(undefined);
    stopCapture();
  }, [resizeTargetId, stopCapture]);
  const activeStyle: AnnotationStyle | undefined = draftKind
    ? { ...draftStyles[draftKind], kind: draftKind } : annotation ? annotation.data.config ?? { kind: "sticky" } : undefined;
  function chooseAnnotation(kind: AnnotationKind) {
    setPlacementTemplate(undefined);
    setPlacementPoint(undefined);
    setSelectedGroupId(undefined);
    setClosingStyle(undefined);
    setPanelVersion(v => v + 1);
    setAnnotationId(null);
    setEdgePanelId(null);
    setToolPanel(null);
    setToolMode("select");
    setDraftKind(kind);
  }
  function closeStylePanel() {
    if (activeStyle) setClosingStyle(activeStyle);
    setDraftKind(undefined);
    setAnnotationId(null);
    setEdgePanelId(null);
    setToolMode("select");
  }
  function changeEdge(change: Partial<WorkflowEdge>) {
    if (!styledEdge || (!ready && !nodesRef.current.some(node => node.data.templateGeometry &&
      (node.id === styledEdge.source || node.id === styledEdge.target)))) return;
    doAction({ nodes: nodesRef.current, edges: edgesRef.current.map(edge =>
      edge.id === styledEdge.id ? { ...edge, ...change } : edge) });
  }
  function changeAnnotation(change: AnnotationStyle) {
    if (draftKind) {
      setDraftStyles(styles => ({ ...styles, [draftKind]: { ...styles[draftKind], ...change } }));
      return;
    }
    if (!annotation || (!ready && !annotation.data.templateGeometry)) return;
    const next = nodesRef.current.map(node => node.id === annotation.id
      ? { ...node, data: { ...node.data, config: { ...node.data.config, ...change } } } : node);
    doAction({ nodes: next, edges: edgesRef.current });
  }

  function changeAnnotationSize(axis: "width" | "height", value: number) {
    if (!annotation?.data.templateGeometry || !Number.isFinite(value) || value < 24) return;
    const geometry = { ...annotation.data.templateGeometry, [axis]: value };
    doAction({ nodes: nodesRef.current.map(node => node.id === annotation.id
      ? resizeTemplateNode(node, geometry) : node), edges: edgesRef.current });
  }

  const commitStickyNote = useCallback(
    (id: string, text: string) => {
      const current = nodesRef.current;
      const target = current.find(
        (n) => n.id === id && n.type === "stickyNote",
      );
      if (!target || (!ready && !target.data.templateGeometry)) return;
      if (templateEditRequest === id) setTemplateEditRequest(undefined);
      if (target.data.label === text) return;
      const next = current.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, label: text } } : n,
      );
      doAction({ nodes: next, edges: edgesRef.current });
    },
    [ready, doAction, templateEditRequest],
  );
  const stickyActions = useMemo(
    () => ({ commitText: commitStickyNote, canResize: ready && toolMode === "select", stopCapture, onEditingChange: setEditingAnnotationId }),
    [commitStickyNote, ready, toolMode, stopCapture],
  );

  const save = useCallback(() => {
    if (localTemplates) {
      saveSnapshot();
      if (templateTest || !ready) return;
    }
    const current = { nodes: nodesRef.current, edges: edgesRef.current };
    const document: WorkflowDocument = {
      id: workflowId,
      ...(localTemplates ? splitTemplateTestGraph(current).shared : current),
    };
    localStorage.setItem(documentKey(workflowId, templateTest), JSON.stringify(document));
    if (templateTest) {
      return;
    }
    localStorage.setItem(`overdrive:board-updated:${workflowId}`, String(Date.now()));
    void saveWorkflowDocument(document)
      .catch(() => {
        // Keep localStorage as a fallback when the API is not exposed yet.
      });
  }, [workflowId, templateTest, localTemplates, ready, saveSnapshot]);

  const selectAll = useCallback(() => {
    setSelectedGroupId(undefined);
    const next = nodesRef.current.map(node => ready || node.data.templateGeometry
      ? { ...node, selected: true } : node);
    nodesRef.current = next;
    setNodes(next);
  }, [ready, setNodes]);
  const clearSelection = useCallback(() => {
    setSelectedGroupId(undefined);
    setActiveTemplateNodeId(undefined);
    setSelectedExpansionEdge(undefined);
    const nextNodes = nodesRef.current.map((n) => ({ ...n, selected: false }));
    const nextEdges = edgesRef.current.map((e) => ({ ...e, selected: false }));
    nodesRef.current = nextNodes;
    edgesRef.current = nextEdges;
    setNodes(nextNodes);
    setEdges(nextEdges);
  }, [setNodes, setEdges]);
  const deleteSelected = useCallback(() => {
    const current = { nodes: nodesRef.current, edges: edgesRef.current };
    const editable = ready ? current : splitTemplateTestGraph(current).local;
    const nodeIds = new Set(selectedGroup?.nodeIds ??
      editable.nodes.filter(node => node.selected).map(node => node.id));
    const selectedEdges = new Set(selectedGroup ? [] : editable.edges.filter(edge => edge.selected).map(edge => edge.id));
    const deletedGroups = groups.filter(group => group.nodeIds.some(id => nodeIds.has(id)));
    deletedGroups.forEach(group => group.nodeIds.forEach(id => nodeIds.add(id)));
    if (!nodeIds.size && !selectedEdges.size) return;
    setCanvasError("");
    doAction({
      nodes: nodesRef.current.filter((n) => !nodeIds.has(n.id)),
      edges: edgesRef.current.filter(
        (e) => !selectedEdges.has(e.id) && !nodeIds.has(e.source) && !nodeIds.has(e.target),
      ),
      ...(deletedGroups.length && { groups: groupsRef.current.filter(group => !deletedGroups.includes(group)) }),
    });
    if (deletedGroups.length) {
      setSelectedGroupId(undefined);
    }
  }, [ready, doAction, groups, selectedGroup]);

  const copySelected = useCallback(() => {
    const selectedNodes = nodesRef.current.filter(node =>
      selectedGroup ? selectedGroup.nodeIds.includes(node.id) :
        node.selected && !node.data.templateGrouped && (ready || node.data.templateGeometry));
    if (!selectedNodes.length) return;
    const ids = new Set(selectedNodes.map((n) => n.id));
    clipboard.current = {
      nodes: clone(selectedNodes),
      edges: clone(
        edgesRef.current.filter((e) => ids.has(e.source) && ids.has(e.target)),
      ),
      groupName: selectedGroup?.name,
      templateId: selectedGroup?.templateId,
    };
    pasteCount.current = 0;
  }, [ready, selectedGroup]);
  const paste = useCallback(() => {
    if (!clipboard.current?.nodes.length) return;
    const localOnly = localTemplates && clipboard.current.nodes.every(node => node.data.templateGeometry);
    if (!ready && !localOnly) return;
    const triggerDefinition = getTriggerDefinition();
    const copiedTriggers = clipboard.current.nodes.filter((node) => isTriggerNode(node.type)).length;
    const existingTriggers = nodesRef.current.filter((node) => isTriggerNode(node.type)).length;
    if (triggerDefinition?.maxInstances !== undefined && copiedTriggers && existingTriggers + copiedTriggers > triggerDefinition.maxInstances) {
      setCanvasError(`無法貼上。${triggerDefinition.maxInstancesError ?? "觸發節點已達數量上限。"}`);
      return;
    }
    setCanvasError("");
    pasteCount.current++;
    const offset = 48 * pasteCount.current;
    const idMap = new Map<string, string>();
    const copiedNodeIds = new Set(clipboard.current.nodes.map(node => node.id));
    const copiedLayouts = new Map<string, string>();
    const pastedNodes: WorkflowNode[] = clipboard.current.nodes.map((node) => {
      const id = `${node.type ?? "node"}-${crypto.randomUUID()}`;
      idMap.set(node.id, id);
      const copy = clone(node);
      delete copy.data.templateAddedToGroup;
      const layout = copy.data.templateLayout;
      if (layout) {
        const complete = nodesRef.current.every(item => item.data.templateLayout?.id !== layout.id || copiedNodeIds.has(item.id));
        if (complete) {
          const nextId = copiedLayouts.get(layout.id) ?? crypto.randomUUID();
          copiedLayouts.set(layout.id, nextId);
          layout.id = nextId;
        } else {
          delete copy.data.templateLayout;
        }
      }
      return {
        ...copy,
        id,
        selected: !clipboard.current?.groupName,
        position: { x: node.position.x + offset, y: node.position.y + offset },
      };
    });
    const pastedEdges = clipboard.current.edges.map((edge) => {
      const copy = clone(edge);
      if (copy.data) delete copy.data.templateAddedToGroup;
      return {
        ...copy, id: `edge-${crypto.randomUUID()}`, source: idMap.get(edge.source)!,
        target: idMap.get(edge.target)!, selected: false,
      };
    });
    const group = clipboard.current.groupName ? {
      id: crypto.randomUUID(), name: clipboard.current.groupName,
      templateId: clipboard.current.templateId,
      nodeIds: pastedNodes.map(node => node.id), edgeIds: pastedEdges.map(edge => edge.id),
    } : undefined;
    doAction({
      nodes: [
        ...nodesRef.current.map((n) => ({ ...n, selected: false })),
        ...pastedNodes,
      ],
      edges: [
        ...edgesRef.current.map((e) => ({ ...e, selected: false })),
        ...pastedEdges,
      ],
      ...(group && { groups: [...groupsRef.current, group] }),
    });
    if (group) {
      setSelectedGroupId(group.id);
      setToolPanel(null);
      setDraftKind(undefined);
      setClosingStyle(undefined);
      setAnnotationId(null);
      setEdgePanelId(null);
    } else {
      setSelectedGroupId(undefined);
    }
  }, [ready, localTemplates, doAction]);

  const onNodeDragStart = useCallback((_event: MouseEvent | TouchEvent, node: WorkflowNode) => {
    stopCapture();
    const layout = node.data.templateLayout;
    if (localTemplates && layout?.id && isMeasuredTemplate(layout.kind) && !node.data.templateGrouped) {
      setMeasurementGestureId(node.id);
    }
  }, [localTemplates, stopCapture]);
  const onNodeDragStop = useCallback(() => {
    setMeasurementGestureId(undefined);
    stopCapture();
  }, [stopCapture]);

  // 使用 React Flow 畫布根元素範圍，避免攔截其他頁面/表單快捷鍵。
  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if ((!ready && !localTemplates) || isTypingTarget(event.target)) return;
      const modifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (modifier && key === "s") {
        event.preventDefault();
        save();
        return;
      }
      if (modifier && key === "a") {
        event.preventDefault();
        selectAll();
        return;
      }
      if (modifier && key === "c") {
        event.preventDefault();
        copySelected();
        return;
      }
      if (modifier && key === "v") {
        event.preventDefault();
        paste();
        return;
      }
      if (modifier && key === "y") {
        event.preventDefault();
        redo();
        return;
      }
      if (modifier && key === "z" && !event.shiftKey) {
        event.preventDefault();
        undo();
        return;
      }
      if (!modifier && (key === "delete" || key === "backspace")) {
        event.preventDefault();
        deleteSelected();
        return;
      }
      if (!modifier && key === "escape") {
        clearSelection();
      }
    },
    [
      ready,
      localTemplates,
      save,
      selectAll,
      copySelected,
      paste,
      redo,
      undo,
      deleteSelected,
      clearSelection,
    ],
  );

  function toggleToolPanel(panel: "nodes" | "templates") {
    setPlacementTemplate(undefined);
    setPlacementPoint(undefined);
    setSelectedGroupId(undefined);
    setClosingStyle(undefined);
    setDraftKind(undefined);
    setAnnotationId(null);
    setEdgePanelId(null);
    setToolPanel(current => (current === undefined ? defaultToolPanel : current) === panel ? null : panel);
  }

  function selectTemplate(template: BoardTemplate) {
    if (!localTemplates) return;
    clearSelection();
    setToolMode("select");
    setPlacementTemplate(template);
    placementPointer.current = null;
    setPlacementPoint(undefined);
    setCanvasError("");
  }

  const placing = Boolean(localTemplates && placementTemplate && toolPanel === "templates");
  const measurement = localTemplates && toolMode === "select" && !placing && !selectedGroup &&
    !edges.some(edge => edge.selected) ? templateGuideMembers(nodes, groups) : undefined;
  const canvasNodes = useMemo(() => placing
    ? nodes.map(node => node.draggable || node.connectable
      ? { ...node, draggable: false, connectable: false } : node)
    : nodes, [nodes, placing]);

  function placeTemplate(event: ReactMouseEvent<HTMLDivElement>) {
    if (!placing || !placementTemplate || !flowRef.current || !isPlacementSurface(event.target)) return;
    event.stopPropagation();
    try {
      const point = flowRef.current.screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const instance = instantiateTemplate(placementTemplate, point);
      doAction({
        nodes: [...nodesRef.current, ...ungroupTemplateNodes(instance.group, instance.nodes)],
        edges: [...edgesRef.current, ...instance.edges],
      });
      setPlacementTemplate(undefined);
      setPlacementPoint(undefined);
      setToolPanel(null);
      setToolMode("select");
    } catch (error) {
      setCanvasError(error instanceof Error ? error.message : "無法放置範本。");
    }
  }

  function selectGroup(group: TemplateGroup, nodeId?: string) {
    clearSelection();
    setSelectedGroupId(group.id);
    setActiveTemplateNodeId(nodeId);
    setClosingStyle(undefined);
    setDraftKind(undefined);
    setAnnotationId(null);
    setEdgePanelId(null);
    setToolPanel(null);
  }

  function ungroup(group: TemplateGroup) {
    if (!localTemplates) return;
    const next = ungroupTemplateNodes(group, nodesRef.current);
    doAction({
      nodes: next, edges: edgesRef.current,
      groups: groupsRef.current.filter(item => item.id !== group.id),
    });
    setSelectedGroupId(undefined);
  }

  function appendTemplateObjects(newNodes: WorkflowNode[], newEdges: WorkflowEdge[], group?: TemplateGroup,
    updatedMembers?: WorkflowNode[], removedEdges: string[] = [], editNode = newNodes[0], updatedEdges?: WorkflowEdge[]) {
    if (!editNode) return;
    const byId = updatedMembers && new Map(updatedMembers.map(node => [node.id, node]));
    const removed = new Set(removedEdges);
    const relinked = updatedEdges && new Map(updatedEdges.map(edge => [edge.id, edge]));
    editorRef.current?.focus({ preventScroll: true });
    doAction({
      nodes: [...nodesRef.current.map(node => {
        const current = byId?.get(node.id) ?? node;
        return current.selected ? { ...current, selected: false } : current;
      }), ...newNodes.map(node => node.id === editNode.id && !group ? { ...node, selected: true } : node)],
      edges: [...edgesRef.current.filter(edge => !removed.has(edge.id)).map(edge => {
        const current = relinked?.get(edge.id) ?? edge;
        return current.selected ? { ...current, selected: false } : current;
      }), ...newEdges],
      ...(group && { groups: groupsRef.current.map(item => item.id !== group.id ? item : {
        ...item, templateId: group.templateId,
        nodeIds: [...item.nodeIds, ...newNodes.map(node => node.id)],
        edgeIds: [...item.edgeIds.filter(id => !removed.has(id)), ...newEdges.map(edge => edge.id)],
      }) }),
    });
    setSelectedGroupId(group?.id);
    setActiveTemplateNodeId(group ? editNode.id : undefined);
    setAnnotationId(group ? null : editNode.id);
    setEdgePanelId(null);
    setDraftKind(undefined);
    setClosingStyle(undefined);
    setToolPanel(null);
    setTemplateEditRequest(editNode.id);
    const flow = flowRef.current;
    const rect = editorRef.current?.getBoundingClientRect();
    const size = editNode.data.templateGeometry!;
    const center = { x: editNode.position.x + size.width / 2, y: editNode.position.y + size.height / 2 };
    if (flow && rect) {
      const screen = flow.flowToScreenPosition(center);
      if (screen.x < rect.left || screen.x > rect.right || screen.y < rect.top || screen.y > rect.bottom) {
        void flow.setCenter(center.x, center.y, { zoom: flow.getZoom() });
      }
    }
  }

  function expansionLayout(id: string) {
    const node = nodesRef.current.find(item => item.id === id);
    if (!node) return;
    const group = groupsRef.current.find(item => item.nodeIds.includes(id));
    const individualLayout = node.data.templateLayout;
    if (!group && !individualLayout) return;
    const members = group ? nodesRef.current.filter(item => group.nodeIds.includes(item.id))
      : nodesRef.current.filter(item => item.data.templateLayout?.id === individualLayout?.id && !item.data.templateGrouped);
    const memberIds = new Set(members.map(item => item.id));
    const kind = group ? groupTemplateId(group, members) : individualLayout?.kind;
    const journey = group ? resolveJourneyNodes(group, members) : kind === "journey-map" ? members : undefined;
    const links = edgesRef.current.filter(edge => {
      if (group) return group.edgeIds.includes(edge.id);
      if (!memberIds.has(edge.source) || !memberIds.has(edge.target)) return false;
      return kind !== "org-chart" || (edge.sourceHandle === templateHandleId("source", "bottom") &&
        edge.targetHandle === templateHandleId("target", "top"));
    });
    return { group, members, kind, journey, links };
  }

  function addConnectedObject(nodeId: string, side: Side) {
    const node = nodesRef.current.find(item => item.id === nodeId);
    if (!node?.data.templateGeometry) return;
    const layout = expansionLayout(nodeId);
    const group = layout?.group;
    if (layout?.kind === "org-chart") {
      const next = extendOrganization(group?.id, layout.members, layout.links, nodeId, side);
      if (next) appendTemplateObjects([next.added], [next.edge],
        group && { ...group, templateId: layout.kind }, next.members);
      return;
    }
    if (layout?.kind === "learning-map") {
      const members = group ? learningNodesFor(group, layout.members) : layout.members;
      const next = extendLearningMap(group?.id, members, layout.links, nodeId, side);
      if (next) appendTemplateObjects(next.added, next.edges,
        group && { ...group, templateId: layout.kind }, next.members, next.removed);
      return;
    }
    if (layout?.kind === "mind-map") {
      const next = extendMindMapBranch(nodeId, side, layout.members, layout.links, group?.id);
      if (next) appendTemplateObjects([next.added], [next.edge], group && { ...group, templateId: layout.kind },
        next.members, [], next.added, next.updatedEdges);
      return;
    }
    if (layout?.kind === "timeline") {
      const next = extendTimeline(layout.members, layout.links, nodeId, side, group?.id);
      if (next) appendTemplateObjects(next.added, next.edges,
        group && { ...group, templateId: layout.kind }, next.members, next.removed, next.focus);
      return;
    }
    if (!node.data.journeyCell && !openTemplateSides(node, edgesRef.current).includes(side)) return;
    const reference = edgesRef.current.find(edge => edge.source === nodeId || edge.target === nodeId) ??
      edgesRef.current.find(edge => group?.edgeIds.includes(edge.id));
    const added = extendTemplateNode(node, side, nodesRef.current, group?.id, reference);
    appendTemplateObjects(added.nodes, node.data.journeyCell ? [] : added.edges, group);
  }

  function addJourneyBand(nodeId: string, side: Side) {
    const layout = expansionLayout(nodeId);
    if (!layout?.journey?.length) return;
    const next = extendJourneyGrid(layout.journey, nodeId, side, layout.group?.id);
    if (next) appendTemplateObjects(next.added, [],
      layout.group && { ...layout.group, templateId: "journey-map" }, next.members, [], next.heading);
  }

  function chooseFlowObject(kind: FlowObjectType) {
    if (!flowMenu) return;
    const { location } = flowMenu;
    const selectedEdge = "edgeId" in location ? edgesRef.current.find(edge => edge.id === location.edgeId) : undefined;
    const id = "nodeId" in location ? location.nodeId : selectedEdge?.source;
    const layout = id && expansionLayout(id);
    if (!layout || layout.kind !== "flowchart") {
      setFlowMenu(undefined);
      return;
    }
    const next = addFlowObject(kind, location, nodesRef.current, layout.links, layout.group?.id);
    if (!next) {
      setCanvasError("附近沒有可放置流程物件的空間。");
      return;
    }
    setCanvasError("");
    setFlowMenu(undefined);
    setSelectedExpansionEdge(undefined);
    appendTemplateObjects([next.node], next.edges, layout.group && { ...layout.group, templateId: layout.kind },
      next.members, next.removed, next.node, next.updatedEdges);
  }

  function openFlowMenu(location: FlowAddLocation, point: ExpansionPoint) {
    const flow = flowRef.current;
    const rect = editorRef.current?.getBoundingClientRect();
    if (flow && rect) {
      const screen = flow.flowToScreenPosition(point);
      point = flow.screenToFlowPosition({
        x: Math.max(rect.left + 8, Math.min(screen.x + 34, rect.right - 176)),
        y: Math.max(rect.top + 8, Math.min(screen.y + 12, rect.bottom - 185)),
      }, { snapToGrid: false });
    }
    setFlowMenu({ location, point });
  }

  function applyExpansionHover(target?: ExpansionHover) {
    activeExpansion.current = target;
    setExpansionHover(previous => target && sameExpansion(previous, target) && !target.point ? previous : target);
  }

  function reconcileExpansionHover() {
    const current = activeExpansion.current;
    if (focusedExpansion.current && ![...expansionButtons.values()].some(button =>
      sameExpansion(focusedExpansion.current, button.hover))) focusedExpansion.current = undefined;
    const candidate = focusedExpansion.current ?? pointerExpansion.current;
    if (!current || sameExpansion(current, candidate) || withinExpansionArea(current, expansionPointer.current)) {
      if (expansionTimer.current !== null) clearTimeout(expansionTimer.current);
      expansionTimer.current = null;
      if (!current && candidate) applyExpansionHover(candidate);
      return;
    }
    if (expansionTimer.current !== null) return;
    expansionTimer.current = setTimeout(() => {
      expansionTimer.current = null;
      applyExpansionHover(focusedExpansion.current ?? pointerExpansion.current);
    }, 250);
  }

  function enterExpansion(target: ExpansionHover, event: { clientX: number; clientY: number }) {
    pointerExpansion.current = target;
    expansionPointer.current = { x: event.clientX, y: event.clientY };
    reconcileExpansionHover();
  }

  function leaveExpansion(target: ExpansionHover, event: { clientX: number; clientY: number }) {
    if (sameExpansion(pointerExpansion.current, target)) pointerExpansion.current = undefined;
    expansionPointer.current = { x: event.clientX, y: event.clientY };
    reconcileExpansionHover();
  }

  function focusExpansion(target?: ExpansionHover) {
    focusedExpansion.current = target;
    if (target) {
      if (expansionTimer.current !== null) clearTimeout(expansionTimer.current);
      expansionTimer.current = null;
      applyExpansionHover(target);
    } else {
      reconcileExpansionHover();
    }
  }

  function edgeExpansionTarget(edge: WorkflowEdge, target: Element): ExpansionHover {
    const path = target.querySelector<SVGPathElement>(".react-flow__edge-path");
    const point = path?.getPointAtLength(path.getTotalLength() * (edge.label ? 0.28 : 0.5));
    return { kind: "edge", id: edge.id, point: point && { x: point.x, y: point.y } };
  }

  type ExpansionButton = { id: string; anchor?: ExpansionPoint; x: number; y: number; label: string; add: () => void; hover: ExpansionHover };
  const expansionButtons = new Map<string, ExpansionButton>();
  function addExpansionButton(node: WorkflowNode, side: Side, label: string, add: (point: ExpansionPoint) => void,
    hover: ExpansionHover = { kind: "node", id: node.id }) {
    const bounds = templateGroupBounds([node]);
    const obstacles: ExpansionObstacle[] = [];
    if (!node.data.templateGrouped && node.data.config?.kind === "shape" &&
      (node.connectable ?? ready) && (!node.data.learningCell || node.data.learningCell.order === 0)) {
      for (const port of node.data.learningCell ? ["left", "right"] as const : templateSides) {
        obstacles.push({
          x: bounds.x + bounds.width * (port === "left" ? 0 : port === "right" ? 1 : 0.5),
          y: bounds.y + bounds.height * (port === "top" ? 0 : port === "bottom" ? 1 : 0.5),
          radius: 10 * templateZoom,
        });
      }
    }
    if (resizeBounds) {
      for (const direction of groupResizeDirections) {
        if (!selectedGroup && !multiSelectionId && direction.length === 1) continue;
        obstacles.push({
          x: resizeBounds.x + resizeBounds.width * (direction.includes("w") ? 0 : direction.includes("e") ? 1 : 0.5),
          y: resizeBounds.y + resizeBounds.height * (direction.includes("n") ? 0 : direction.includes("s") ? 1 : 0.5),
          radius: 7,
        });
      }
      if (selectedGroup) {
        const offset = groupTemplate === "org-chart" ? 48 / templateZoom : 27;
        obstacles.push({
          x: resizeBounds.x + resizeBounds.width / 2, y: resizeBounds.y - offset + 8,
          radius: 22 * templateZoom,
        });
      }
    }
    const point = expansionButtonPosition(bounds, side, templateZoom, obstacles);
    const id = `${node.id}-${side}`;
    expansionButtons.set(id, { id, ...point, label, add: () => add(point), hover });
  }

  const timelineLayouts = new Map<string, WorkflowNode[]>();
  if (localTemplates && !placing && toolMode === "select") {
    for (const group of groups) {
      const members = nodes.filter(node => group.nodeIds.includes(node.id));
      if (groupTemplateId(group, members) === "timeline") timelineLayouts.set(group.id, members);
    }
    for (const node of nodes) {
      const layout = node.data.templateLayout;
      if (layout?.kind !== "timeline" || node.data.templateGrouped) continue;
      const members = timelineLayouts.get(layout.id) ?? [];
      members.push(node);
      timelineLayouts.set(layout.id, members);
    }
  }
  const axisCaps = [...timelineLayouts.values()].flatMap(members => {
    const markers = members.filter(node => timelineRole(node) === "milestone")
      .sort((a, b) => a.position.x - b.position.x);
    return markers.length ? [{ node: markers[0], side: "left" as const }, { node: markers[markers.length - 1], side: "right" as const }]
      .map(cap => {
        const { x, y, width, height } = templateGroupBounds([cap.node]);
        return { ...cap, x: x + (cap.side === "right" ? width : 0), y: y + height / 2,
          hover: { kind: "node", id: cap.node.id } as const };
      }) : [];
  });

  for (const cap of axisCaps) {
    if (sameExpansion(expansionHover, cap.hover) || expansionNode?.id === cap.node.id) {
      addExpansionButton(cap.node, cap.side, "新增時間階段", () => addConnectedObject(cap.node.id, cap.side), cap.hover);
    }
  }

  const hoverNode = expansionHover?.kind === "node" ? nodes.find(node => node.id === expansionHover.id) : undefined;
  for (const node of new Set([expansionNode, hoverNode])) {
    if (!node?.data.templateGeometry) continue;
    const layout = expansionLayout(node.id);
    if (layout?.journey) {
      const cell = layout.journey.find(item => item.id === node.id)?.data.journeyCell;
      const options = cell?.row === -1 ? ["left", "right"] as const
        : cell?.column === -1 ? ["top", "bottom"] as const : [];
      for (const side of options) {
        addExpansionButton(node, side, `在${templateSideLabels[side]}方新增一${cell?.row === -1 ? "欄" : "列"}`,
          () => addJourneyBand(node.id, side));
      }
      continue;
    }
    if (layout?.kind === "timeline") {
      if (timelineRole(node) === "event") {
        const side = timelineEventSide(node, layout.links);
        addExpansionButton(node, side, "新增同階段事件", () => addConnectedObject(node.id, side));
      }
      continue;
    }
    const repeatable = layout?.kind === "flowchart";
    const options = layout?.kind === "org-chart" ? organizationAddOptions(node.id, layout.links)
      : layout?.kind === "learning-map" ? learningAddOptions(node)
        : layout?.kind === "mind-map" ? mindMapAddOptions(layout.members, layout.links, node.id)
        : (node.data.journeyCell || repeatable ? templateSides : openTemplateSides(node, edges)).map(side => ({
          side, label: layout?.kind === "flowchart" ? `在${templateSideLabels[side]}方新增流程物件`
            : `在${templateSideLabels[side]}方新增相同物件${node.data.journeyCell ? "" : "並連接"}`,
        }));
    for (const { side, label } of options) {
      addExpansionButton(node, side, label, point => {
        if (layout?.kind === "flowchart") openFlowMenu({ nodeId: node.id, side }, point);
        else addConnectedObject(node.id, side);
      });
    }
  }
  for (const target of [selectedExpansionEdge, expansionHover]) {
    if (target?.kind !== "edge") continue;
    const edge = edges.find(item => item.id === target.id);
    const source = edge && nodes.find(node => node.id === edge.source);
    const destination = edge && nodes.find(node => node.id === edge.target);
    if (!edge || !source?.data.templateGeometry || !destination?.data.templateGeometry) continue;
    const layout = expansionLayout(source.id);
    if (!layout?.links.some(link => link.id === edge.id)) continue;
    const timeline = layout.kind === "timeline" && timelineRole(source) === "milestone" && timelineRole(destination) === "milestone";
    if (!timeline && layout.kind !== "flowchart") continue;
    const a = templateGroupBounds([source]), b = templateGroupBounds([destination]);
    const leftNode = a.x <= b.x ? source : destination;
    const gapPoint = { x: (a.x + a.width / 2 + b.x + b.width / 2) / 2, y: (a.y + a.height / 2 + b.y + b.height / 2) / 2 };
    const point = timeline ? gapPoint : target.point ?? gapPoint;
    const id = `edge-${edge.id}`;
    expansionButtons.set(id, { id, ...point, hover: target,
      label: timeline ? "在兩階段之間新增時間階段" : "插入流程物件",
      add: () => {
        if (timeline) addConnectedObject(leftNode.id, "right");
        else openFlowMenu({ edgeId: edge.id }, point);
      },
    });
  }

  function withinExpansionArea(target: ExpansionHover, point?: ExpansionPoint) {
    const flow = flowRef.current;
    if (!flow || !point) return false;
    const inBox = (a: ExpansionPoint, b: ExpansionPoint, pad = 0) => point.x >= Math.min(a.x, b.x) - pad &&
      point.x <= Math.max(a.x, b.x) + pad && point.y >= Math.min(a.y, b.y) - pad &&
      point.y <= Math.max(a.y, b.y) + pad;
    if (target.kind === "node") {
      const node = nodesRef.current.find(item => item.id === target.id);
      const size = node?.data.templateGeometry;
      if (node && size && inBox(flow.flowToScreenPosition(node.position), flow.flowToScreenPosition({
        x: node.position.x + size.width, y: node.position.y + size.height,
      }))) return true;
    }
    return [...expansionButtons.values()].some(button => {
      if (!sameExpansion(button.hover, target)) return false;
      const end = flow.flowToScreenPosition({ x: button.x, y: button.y });
      const start = button.anchor ? flow.flowToScreenPosition(button.anchor) : end;
      return inBox(start, end, expansionButtonRadius);
    });
  }

  function startTemplateGesture(event: ReactPointerEvent<HTMLButtonElement>, direction?: ResizeDirection) {
    if (!localTemplates || event.button !== 0 || !flowRef.current || !resizeTargetId || !resizeBounds) return;
    event.preventDefault();
    event.stopPropagation();
    editorRef.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    stopCapture();
    templateGesture.current = {
      targetId: resizeTargetId,
      isGroup: Boolean(selectedGroup),
      isMultiSelection: Boolean(multiSelectionId),
      pointerId: event.pointerId,
      point: flowRef.current.screenToFlowPosition({ x: event.clientX, y: event.clientY }),
      nodes: multiSelectionId ? multiTemplateNodes : resizeNode ? [resizeNode] : groupNodes,
      edges: multiSelectionId ? multiTemplateEdges : groupEdges,
      direction,
      measurementPending: Boolean(direction && measurement?.target.id === resizeTargetId),
    };
  }

  function moveTemplateGesture(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = templateGesture.current;
    if (!localTemplates || !gesture || gesture.pointerId !== event.pointerId || !flowRef.current) return;
    const point = flowRef.current.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const delta = { x: point.x - gesture.point.x, y: point.y - gesture.point.y };
    if (gesture.measurementPending && (delta.x !== 0 || delta.y !== 0)) {
      gesture.measurementPending = false;
      setMeasurementGestureId(gesture.targetId);
    }
    const groupResize = gesture.isGroup || gesture.isMultiSelection;
    const config = gesture.nodes[0]?.data.config;
    const fixedAspectShape = !groupResize && config?.kind === "shape"
      && fixedAspectShapeIndexes.has(Number(config.shapeIndex));
    const transformed = transformTemplateGroup(
      gesture.nodes, templateGroupBounds(gesture.nodes), delta, gesture.direction,
      groupResize || fixedAspectShape, groupResize,
    );
    const byId = new Map(transformed.map(node => [node.id, node]));
    const proportional = (gesture.isGroup || gesture.isMultiSelection) && gesture.direction?.length === 2;
    const scale = transformed[0].data.templateGeometry!.width / gesture.nodes[0].data.templateGeometry!.width;
    const labelStyles = new Map(proportional ? gesture.edges.map(edge => {
      const originalSize = Number(edge.labelStyle?.fontSize ?? 22);
      return [edge.id, { ...edge.labelStyle, fontSize: originalSize * scale }] as const;
    }) : []);
    updateGraph({
      nodes: nodesRef.current.map(node => {
        const transformed = byId.get(node.id);
        if (!transformed || Boolean(node.data.templateGrouped) !== gesture.isGroup) return node;
        if (!gesture.direction) return { ...node, position: transformed.position };
        const resized = resizeTemplateNode(node, transformed.data.templateGeometry!);
        return {
          ...resized, position: transformed.position,
          ...(proportional && { data: {
            ...resized.data, config: { ...resized.data.config, fontSize: transformed.data.config?.fontSize },
          } }),
        };
      }),
      edges: edgesRef.current.map(edge => {
        const labelStyle = labelStyles.get(edge.id);
        return labelStyle ? { ...edge, labelStyle: { ...edge.labelStyle, fontSize: labelStyle.fontSize } } : edge;
      }),
    });
  }

  function finishTemplateGesture() {
    if (!templateGesture.current) return;
    templateGesture.current = null;
    setMeasurementGestureId(undefined);
    stopCapture();
  }

  return (
    <CurrentCommentAvatar.Provider value={latestAvatar === undefined ? undefined : { authorId: commentAuthor.id, avatar: latestAvatar }}>
    <CommentDrafts.Provider value={commentConfirm.drafts}>
    <NodeExecutionStates.Provider value={canvasStates}>
      <StickyNoteActionsProvider actions={stickyActions}>
        <TemplateEditRequestContext.Provider value={templateEditRequest}>
        <div className="workflow-editor-layout" onPointerDownCapture={event => {
          if (flowMenu && event.target instanceof Element &&
            !event.target.closest(".template-flow-menu, .template-expand-button")) setFlowMenu(undefined);
        }} onKeyDownCapture={event => {
          if (commentConfirm.confirmation) return;
          if (commentPanel && event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            closeComment();
            return;
          }
          if (flowMenu && event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setFlowMenu(undefined);
            editorRef.current?.focus({ preventScroll: true });
            return;
          }
          if (placementTemplate && event.key === "Escape" && !isTypingTarget(event.target)) {
            event.preventDefault();
            event.stopPropagation();
            setPlacementTemplate(undefined);
            setPlacementPoint(undefined);
            editorRef.current?.focus({ preventScroll: true });
          }
        }}>
          {workflowHeader &&
            createPortal(
              <>
                <button ref={commentOverviewButton} type="button" className="icon-control board-comment-overview-toggle"
                  aria-label="白板留言" title="白板留言" aria-expanded={Boolean(commentOverview)} onClick={openOverview}>
                  <img src="/images/editor/comment.svg" width={24} height={24} alt="" />
                </button>
                <EditorHeaderActions
                  connected={collab.connected}
                  ready={ready}
                  collaborators={collab.collaborators}
                />
                <button type="button" className="editor-invite editor-preview-button" aria-haspopup="dialog"
                  disabled={!!editingAnnotationId} onClick={openBoardPreview}>預覽</button>
                {executing ? (
                  <button
                    type="button"
                    className="editor-run-cancel"
                    onClick={() => void cancelWorkflow()}
                  >
                    Stop
                  </button>
                ) : run && !executionOpen ? (
                  <button
                    type="button"
                    className="editor-run-history"
                    onClick={() => setExecutionOpen(true)}
                  >
                    View execution
                  </button>
                ) : null}
                <button
                  type="button"
                  className="primary-button editor-run-button"
                  disabled={!ready || executing}
                  onClick={() => void startWorkflow()}
                >
                  Execute Workflow
                </button>
              </>,
              workflowHeader,
            )}
          <div
            className={`editor-wrap${placing ? " placing-template" : ""}`}
            ref={editorRef}
            tabIndex={0}
            onKeyDown={handleKeyDown}
            onPointerDown={(event) => {
              if (!isTypingTarget(event.target)) editorRef.current?.focus({ preventScroll: true });
            }}
            onClickCapture={placeTemplate}
            onPointerMove={event => {
              if (!placing) {
                if (activeExpansion.current) {
                  expansionPointer.current = { x: event.clientX, y: event.clientY };
                  reconcileExpansionHover();
                }
                return;
              }
              if (!flowRef.current) return;
              placementPointer.current = isPlacementSurface(event.target)
                ? { x: event.clientX, y: event.clientY } : null;
              setPlacementPoint(placementPointer.current
                ? flowRef.current.screenToFlowPosition(placementPointer.current) : undefined);
            }}
            onPointerLeave={() => {
              pointerExpansion.current = undefined;
              expansionPointer.current = undefined;
              reconcileExpansionHover();
              if (!placing) return;
              placementPointer.current = null;
              setPlacementPoint(undefined);
            }}
          >
            <ReactFlow<WorkflowNode, WorkflowEdge>
              nodes={canvasNodes}
              edges={edges.map(edge => {
                if (localTemplates && !executionGraph.edges.some(item => item.id === edge.id)) return edge;
                if (executionScope && (!executionScope.has(edge.source) || !executionScope.has(edge.target))) return edge;
                const entries = run?.nodeRuns.filter(n => n.nodeId === edge.source && n.status === "success") || [];
                if (!entries.length || staleNodeIds.has(edge.source) || staleNodeIds.has(edge.target) || !run?.snapshot?.edges.some(e => e.id === edge.id && e.source === edge.source && e.target === edge.target && e.sourceHandle === edge.sourceHandle)) return edge;
                const count = entries.reduce((sum,n) => sum + (n.outputItemsByPort[edge.sourceHandle || "main"]?.length || 0), 0);
                return { ...edge, label: `${count} ${count === 1 ? "item" : "items"}${entries.length > 1 ? " total" : ""}`, labelShowBg: true, labelStyle: { fill: "#64748b", fontSize: 11 }, style: { ...edge.style, stroke: count ? "#16a34a" : "#9ca3af" } };
              })}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onInit={(instance) => {
                flowRef.current = instance;
                if (localTemplates) {
                  const zoom = instance.getZoom();
                  setTemplateZoom(zoom);
                  editorRef.current?.style.setProperty("--template-handle-scale", String(1 / zoom));
                }
              }}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onMove={(_, viewport) => {
                if (localTemplates) {
                  setTemplateZoom(viewport.zoom);
                  editorRef.current?.style.setProperty("--template-handle-scale", String(1 / viewport.zoom));
                }
                if (placing && placementPointer.current && flowRef.current) {
                  setPlacementPoint(flowRef.current.screenToFlowPosition(placementPointer.current));
                }
              }}
              onPaneClick={event => {
                const position = { x: event.clientX, y: event.clientY };
                changeCommentTool(() => {
                  if (draftKind && flowRef.current) addNode("stickyNote", draftKind,
                    flowRef.current.screenToFlowPosition(position));
                  else if (selectedGroup || selectedExpansionEdge) clearSelection();
                });
              }}
              onNodeClick={(_, node) => {
                setSelectedExpansionEdge(undefined);
                const group = groupForNode(node.id);
                if (group) {
                  selectGroup(group, node.id);
                  return;
                }
                setSelectedGroupId(undefined);
                setClosingStyle(undefined);
                setDraftKind(undefined);
                setEdgePanelId(null);
                setAnnotationId(node.type === "stickyNote" ? node.id : null);
                if (node.type === "stickyNote") setToolPanel(null);
              }}
              onNodeMouseEnter={(event, node) => {
                if (localTemplates && node.data.templateGeometry) enterExpansion({ kind: "node", id: node.id }, event);
              }}
              onNodeMouseLeave={(event, node) => {
                if (localTemplates && node.data.templateGeometry) leaveExpansion({ kind: "node", id: node.id }, event);
              }}
              onEdgeMouseEnter={(event, edge) => {
                if (!localTemplates) return;
                const layout = expansionLayout(edge.source);
                if (!layout?.links.some(link => link.id === edge.id)) return;
                const timeline = layout.kind === "timeline" && layout.members.some(node =>
                  node.id === edge.source && timelineRole(node) === "milestone") && layout.members.some(node =>
                  node.id === edge.target && timelineRole(node) === "milestone");
                if (timeline || layout.kind === "flowchart") enterExpansion(edgeExpansionTarget(edge, event.currentTarget), event);
              }}
              onEdgeMouseLeave={(event, edge) => {
                if (localTemplates) leaveExpansion({ kind: "edge", id: edge.id }, event);
              }}
              onEdgeClick={(event, edge) => {
                const group = groups.find(item => item.edgeIds.includes(edge.id));
                if (group) {
                  selectGroup(group);
                  if (localTemplates) setSelectedExpansionEdge(edgeExpansionTarget(edge, event.currentTarget));
                  return;
                }
                setSelectedGroupId(undefined);
                setClosingStyle(undefined);
                setDraftKind(undefined);
                setEdgePanelId(edge.id);
                setAnnotationId(null);
                setToolPanel(null);
                if (localTemplates) setSelectedExpansionEdge(edgeExpansionTarget(edge, event.currentTarget));
              }}
              onNodeDoubleClick={(_, node) => {
                if (!templateTest && node.type !== "stickyNote") setEditingNodeId(node.id);
              }}
              onNodeDragStart={onNodeDragStart}
              onNodeDragStop={onNodeDragStop}
              deleteKeyCode={null}
              nodesDraggable={ready && !placing}
              nodesConnectable={ready && !placing}
              elementsSelectable={(ready || localTemplates) && !placing}
              panOnDrag={toolMode === "pan" ? true : [1, 2]}
              selectionOnDrag={toolMode === "select" && !placing}
              fitView
            >
              {!templateTest && <CommentMarkers threads={threads} selectedId={selectedCommentId}
                draft={commentDraft} onOpen={thread => openComment(thread)} />}
              {commentDraft && collab.commentStore && <CommentFloatingPanel point={commentDraft.point}
                canvas={editorRef} overview={commentOverviewElement} isOverviewVisible={Boolean(commentOverview)}
                title="新增留言" actions={<CommentIconButton label="關閉新增留言" onClick={closeComment}><X size={18} /></CommentIconButton>}>
                <div className="board-comment-composer-author"><Avatar author={commentAuthor} /><strong>{commentAuthor.name}</strong></div>
                <CommentComposer label="輸入留言內容..." submitLabel="送出留言" onCancel={closeComment}
                  onSubmit={body => {
                    if (!collab.commentStore) return false;
                    const id = createComment(collab.commentStore, commentAuthor, commentDraft.point, body);
                    if (!id) return false;
                    setCommentPanel({ kind: "discussion", id });
                    return true;
                  }} />
              </CommentFloatingPanel>}
              {visibleDiscussion && collab.commentStore && <CommentFloatingPanel key={visibleDiscussion.id} point={visibleDiscussion.point}
                canvas={editorRef} overview={commentOverviewElement} isOverviewVisible={Boolean(commentOverview)}
                title="留言討論" actions={<>
                  {activeComment && commentRole !== "檢視者" && <CommentIconButton
                    label={activeComment.resolved ? "重新開啟留言" : "標記為已解決"}
                    onClick={() => {
                      if (!collab.commentStore) return;
                      resolveComment(collab.commentStore, activeComment.id, !activeComment.resolved);
                      setCommentPanel({ kind: "discussion", id: activeComment.id });
                    }}>
                    {activeComment.resolved ? <RotateCcw size={18} /> : <CheckCircle size={18} />}
                  </CommentIconButton>}
                  <CommentIconButton label="關閉留言討論" onClick={closeComment}><X size={18} /></CommentIconButton>
                </>}>
                <CommentDiscussion thread={visibleDiscussion} unavailable={!activeComment} store={collab.commentStore} author={commentAuthor}
                  guard={commentConfirm.guard} confirmDelete={commentConfirm.confirmDelete} />
              </CommentFloatingPanel>}
              <Background gap={18} size={1} color="#dbdbe0" />
              <Controls className="editor-canvas-controls" />
              <MiniMap zoomable pannable className="editor-canvas-minimap" />
              {measurement && (
                <TemplateMeasurementGuides {...measurement} zoom={templateZoom} buttons={expansionButtons.values()}
                  manipulating={measurement.target.id === measurementGestureId}
                  resizeHandles={resizeNode?.id === measurement.target.id} />
              )}
              {placing && placementPoint && placementTemplate && (
                <ViewportPortal>
                  <div className="template-placement-preview" style={{
                    left: placementPoint.x - placementTemplate.width / 2,
                    top: placementPoint.y - placementTemplate.height / 2,
                    width: placementTemplate.width,
                    height: placementTemplate.height,
                  }}>
                    <TemplateThumbnail template={placementTemplate} placement />
                  </div>
                </ViewportPortal>
              )}
              {resizeBounds && (
                <ViewportPortal>
                  <div className="template-group-outline" style={{
                    left: resizeBounds.x, top: resizeBounds.y,
                    width: resizeBounds.width, height: resizeBounds.height,
                  }}
                    onPointerMove={moveTemplateGesture}
                    onPointerUp={finishTemplateGesture}
                    onPointerCancel={finishTemplateGesture}
                    onLostPointerCapture={finishTemplateGesture}
                  >
                    {selectedGroup && <button className="template-group-move nodrag nopan" type="button"
                      data-template={groupTemplate}
                      aria-label="移動群組" title="拖曳以移動群組"
                      onPointerDown={event => startTemplateGesture(event)}
                      onClick={event => event.stopPropagation()} />}
                    {groupResizeDirections.filter(direction => selectedGroup || multiSelectionId || direction.length === 2).map(direction => (
                      <button className="template-group-handle nodrag nopan" type="button" key={direction}
                        data-direction={direction}
                        aria-label={`調整${selectedGroup ? "群組" : multiSelectionId ? "所選物件" : resizeNode?.data.config?.kind === "shape" ? "圖形" : "便條紙"}尺寸（${resizeDirectionLabels[direction]}）`}
                        onPointerDown={event => startTemplateGesture(event, direction)}
                        onClick={event => event.stopPropagation()} />
                    ))}
                  </div>
                </ViewportPortal>
              )}
              {!placing && toolMode === "select" && (axisCaps.length > 0 || expansionButtons.size > 0 || flowMenu) && (
                <ViewportPortal>
                  {axisCaps.map(cap => (
                    <span key={`${cap.hover.id}-${cap.side}`} className="template-axis-hover nopan" data-side={cap.side}
                      style={{ left: cap.x, top: cap.y }}
                      onPointerEnter={event => enterExpansion(cap.hover, event)}
                      onPointerLeave={event => leaveExpansion(cap.hover, event)} />
                  ))}
                  {[...expansionButtons.values()].map(button => (
                    <button type="button" key={button.id} className="template-expand-button nodrag nopan"
                      style={{ left: button.x, top: button.y }}
                      aria-label={button.label} title={button.label}
                      onPointerDown={event => event.stopPropagation()}
                      onPointerEnter={event => enterExpansion(button.hover, event)}
                      onPointerLeave={event => leaveExpansion(button.hover, event)}
                      onFocus={() => focusExpansion(button.hover)}
                      onBlur={() => focusExpansion()}
                      onClick={event => { event.stopPropagation(); button.add(); }}>+</button>
                  ))}
                  {flowMenu && (
                    <div className="template-flow-menu nodrag nopan"
                      ref={flowMenuRef} role="group" aria-label="選擇流程物件"
                      style={{ left: flowMenu.point.x, top: flowMenu.point.y }}
                      onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
                      {flowObjectTypes.map(item => (
                        <button type="button" key={item.id} data-flow-type={item.id} onClick={() => chooseFlowObject(item.id)}>
                          <span aria-hidden="true" />{item.label}
                        </button>
                      ))}
                    </div>
                  )}
                </ViewportPortal>
              )}
              {selectedGroupNode?.data.templateGeometry && (
                <ViewportPortal>
                  <div className="template-active-object" style={{
                    left: selectedGroupNode.position.x, top: selectedGroupNode.position.y,
                    ...selectedGroupNode.data.templateGeometry,
                  }} />
                </ViewportPortal>
              )}
            </ReactFlow>
            {!templateTest && editingNode && (
              <NodeConfigEditor
                key={editingNode.id}
                node={editingNode}
                nodeRuns={
                  editingRun?.nodeRuns.filter(
                    (n) => n.nodeId === editingNode.id,
                  ) || []
                }
                allNodeRuns={
                  (editingRun || run)?.nodeRuns.filter(
                    (n) =>
                      n.status === "success" && !(editingRun?.snapshot ? changedExecutionNodes(editingRun.snapshot, executionGraph).has(n.nodeId) : staleNodeIds.has(n.nodeId)),
                  ) || []
                }
                edges={edges}
                nodeLabels={Object.fromEntries(
                  nodes.map((n) => {
                    const index = nodes.filter(other => other.type === n.type).findIndex(other => other.id === n.id);
                    return [n.id, `${getNodeDefinition(n.type)?.runLabel || n.data.label}${index > 0 ? ` ${index + 1}` : ""}`];
                  }),
                )}
                apiBase={API_BASE}
                workflowId={workflowId}
                onChange={(changes, defaults) =>
                  updateNodeConfig(editingNode.id, changes, defaults)
                }
                onPinnedDataChange={(pinnedData) => updateNodePinnedData(editingNode.id, pinnedData)}
                onClose={() => setEditingNodeId(null)}
                onExecuteToHere={() => startWorkflow(editingNode.id)}
                onCancelExecution={() => void cancelWorkflow()}
                executionBusy={executing}
                targetStatus={isEditingRunTarget ? run?.status : undefined}
                executionError={
                  isEditingRunTarget ? runError || run?.error || "" : ""
                }
                stale={editingStale}
              />
            )}
            {executionOpen && (
              <ExecutionPanel
                key={activeRunId}
                run={run}
                previousRuns={previousRuns}
                error={runError}
                onClose={() => setExecutionOpen(false)}
                onCancel={() => void cancelWorkflow()}
                staleNodeIds={staleNodeIds}
              />
            )}
            {templateTest && (
              <div className="template-test-connection" role="status">
                {!collab.connected ? "尚未連線至本機協作服務（127.0.0.1:1234），範本可離線操作。" :
                  !ready ? "已連線，正在載入測試白板…" : `本機協作已同步 · ${collab.collaborators.length} 人在線`}
              </div>
            )}
            {commentPanel?.kind === "placing" && <button type="button" className="board-comment-placement"
              aria-label="在白板選擇留言位置" autoFocus onPointerDown={event => event.stopPropagation()} onClick={placeComment} />}
            {commentOverview && <CommentOverview threads={threads} selectedId={activeComment?.id} anchor={commentOverviewButton}
              canvas={editorRef} panel={commentOverviewElement} collapsed={commentOverview === "collapsed"}
              onCollapse={() => setCommentOverview(value => value === "collapsed" ? "expanded" : "collapsed")}
              onClose={() => setCommentOverview(undefined)} onLocate={thread => openComment(thread, true)} />}
            {commentConfirm.confirmation && <CommentConfirm kind={commentConfirm.confirmation.kind}
              onAccept={commentConfirm.accept} onCancel={commentConfirm.cancel} />}
            <EditorToolbar
              mode={toolMode}
              onMode={mode => changeCommentTool(() => {
                if (activeStyle) setClosingStyle(activeStyle);
                setPlacementTemplate(undefined); setPlacementPoint(undefined);
                setSelectedGroupId(undefined); setDraftKind(undefined); setToolMode(mode);
                setToolPanel(null); setAnnotationId(null); setEdgePanelId(null);
              })}
              activeAnnotation={activeStyle && (activeStyle.kind ?? "sticky")}
              onAnnotation={kind => changeCommentTool(() => chooseAnnotation(kind))}
              commentMode={commentPanel?.kind === "placing" || commentPanel?.kind === "draft"}
              onStartComment={!templateTest && collab.commentStore && (ready || localTemplates) ? startComment : undefined}
              panelOpen={toolPanel === "nodes"}
              onTogglePanel={() => changeCommentTool(() => toggleToolPanel("nodes"))}
              templatePanelOpen={toolPanel === "templates"}
              onToggleTemplatePanel={localTemplates ? () => changeCommentTool(() => toggleToolPanel("templates")) : undefined}
            />
          </div>
          {canvasError && (
            <div className="editor-canvas-error" role="alert">
              {canvasError}
            </div>
          )}
          {toolPanel === "nodes" && <EditorToolPanel ready={ready && !templateTest} onAdd={addNode} />}
          {localTemplates && toolPanel === "templates" && (
            <aside id="editor-template-catalog" className="editor-tool-panel template-test-catalog" aria-label="範本">
              <div className="editor-tool-heading">
                <h2>範本</h2>
                <p>{placementTemplate ? "點擊畫布放置，或按 Esc 取消。" : "選擇範本後，可在畫布上放置。"}</p>
                <p>{collab.connected && ready ? "範本會與同一房間的協作者同步。" : "離線變更會在重新連線後同步。"}</p>
              </div>
              <TemplateCards selectedId={placementTemplate?.id} onSelect={selectTemplate} />
            </aside>
          )}
          {selectedGroup && groupBounds && (
            <TemplateGroupPanel key={selectedGroup.id} group={selectedGroup} nodes={groupNodes} edges={groupEdges}
              onRename={name => {
                if (selectedGroup.name === name) return;
                doAction({
                  nodes: nodesRef.current, edges: edgesRef.current,
                  groups: groupsRef.current.map(group => group.id === selectedGroup.id ? { ...group, name } : group),
                });
              }}
              onUngroup={() => ungroup(selectedGroup)} />
          )}
          {collab.snapshotError && (
            <div className="editor-canvas-error" role="alert">無法讀取或儲存本機白板快照。</div>
          )}
          {(activeStyle || closingStyle) && !toolPanel && !selectedGroup && <div className={`annotation-drawer${activeStyle ? "" : " closing"}`}
            inert={!activeStyle} onAnimationEnd={event => { if (event.target === event.currentTarget && !activeStyle) setClosingStyle(undefined); }}>
            <AnnotationPanel key={`${annotationId ?? "tool"}-${panelVersion}`} style={(activeStyle ?? closingStyle)!} onChange={changeAnnotation} onBack={closeStylePanel} />
            {activeStyle && !draftKind && annotation?.data.templateGeometry && (
              <fieldset className="template-object-size" key={annotation.id}>
                <legend>物件尺寸（px）</legend>
                {(["width", "height"] as const).map(axis => {
                  const value = Number(annotation.data.templateGeometry![axis].toFixed(2));
                  return <label key={axis}>{axis === "width" ? "寬度" : "高度"}
                    <input type="number" min="24" step="any" key={value} defaultValue={value}
                      onBlur={event => {
                        if (event.currentTarget.validity.valid && event.currentTarget.value) {
                          changeAnnotationSize(axis, event.currentTarget.valueAsNumber);
                        } else {
                          event.currentTarget.value = String(value);
                        }
                      }}
                      onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
                  </label>;
                })}
              </fieldset>
            )}
          </div>}
          {styledEdge && !toolPanel && !selectedGroup && <ArrowPanel key={styledEdge.id} edge={styledEdge} onChange={changeEdge} onBack={closeStylePanel} />}
        </div>
        {previewOpen && <TemplateEditRequestContext.Provider value={undefined}>
          <BoardPreviewDialog nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
            onClose={closeBoardPreview} />
        </TemplateEditRequestContext.Provider>}
        </TemplateEditRequestContext.Provider>
      </StickyNoteActionsProvider>
    </NodeExecutionStates.Provider>
    </CommentDrafts.Provider>
    </CurrentCommentAvatar.Provider>
  );
}
