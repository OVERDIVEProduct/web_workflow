import {useDemoConfirmation} from '../demo/useDemoConfirmation';
import { usePageTitle } from '../../../app/PageTitles';
import { AccessApplication, AccessDialog, AccessWarning, BoardAccessPanel, accessFailure, type AccessFailure } from "./BoardAccessPanel";
import { Onboarding } from "../../onboarding/Onboarding";
import { watchRunEvents } from "../api/runEventWatch";
import BoardPreviewDialog from "../preview/BoardPreviewDialog";
import CollaboratorCursor from "./CollaboratorCursor";
import TemplateUnlockDialog from "../../payments/TemplateUnlockDialog";
import { useTemplateAccess } from "../../payments/useTemplateAccess";
import {
  markTemplateGraph,
  nodeTemplateId,
  paidTemplate,
  templateMutationIssue,
} from "../../../../../../packages/shared/src/templateAccess.js";
import {
  executionSessionFor,
  readPendingRun,
  savePendingRun,
  isTerminalRun,
  mergeRunHistory,
  pollFailure,
  pollRetryDelay,
  MAX_POLL_FAILURES,
} from "../api/runLifecycle";
import {
  captureExecutionPayload,
  submitConfirmedExecution,
  type BroadcastConsent,
} from "../api/executionSnapshot";
import { useBoardRecovery } from "./useBoardRecovery";
import {
  getBoardSession,
  type BoardSession,
} from "../api/anonymousSession";
import { readLocalDocument, addLocalDocument } from "../localBoardStore";
import { canSaveDemo, type DemoRoom } from "../api/demoRooms";
import { DemoBoardActions } from "./DemoBoardActions";
import { DemoContext, requireDemoCopyPermission } from "../demo/DemoContext";
import { rememberDraft } from "../demo/demoLibrary";
import { DemoInputContext } from "../demo/DemoPrivateFields";
import { DemoRoomTools } from "../demo/DemoRoomTools";
import { supportsSample } from "../demo/demoSample";
import { localizeDemoRun, runDemoWorkflow, runDemoStep, validateDemoConfig, type DemoInputs } from "../demo/demoExecution";
import { useLocalBoardPersistence } from "../useLocalBoardPersistence";
import {
  legacyFilterEdges,
  removeLegacyFilterEdges,
} from "../../../../../../packages/shared/src/filterPorts.js";
import { useBoardLock, selectionOnly } from "../useBoardLock";
import { Lock, LockOpen, CheckCircle, RotateCcw, X } from "lucide-react";
import {
  Avatar,
  CommentDiscussion,
  CommentFloatingPanel,
  CommentIconButton,
  CommentMarkers,
  CommentOverview,
  CurrentCommentAvatar,
  useBoardComments,
} from "../comments/BoardComments";
import { CommentComposer, CommentDrafts } from "../comments/CommentComposer";
import { CommentConfirm, useCommentConfirm } from "../comments/CommentConfirm";
import {
  createComment,
  resolveComment,
  type CommentPoint,
  type CommentThread,
} from "../comments/commentStore";
import { useCommentIdentity } from "../comments/useCommentIdentity";
import { fetchExecution, readExecutionJson } from "../api/executionApi";
import SharedExecutionPanel from "./SharedExecutionPanel";
import { useBoardRunSummaries, type BoardRunSummary } from "../api/useBoardRunSummaries";
import { RunAction, RunHistoryMenu } from "./WorkflowRunControls";
import { AutomaticTriggers } from "./AutomaticTriggers";
import { ScheduleControls } from "./ScheduleControls";
import {
  getRegisteredAccountId,
} from "../../profile/api/registrationApi";
import { usePreferences } from "../../preferences/preferences";
import { t } from "../../preferences/translations";
import { BoardTransferError } from "../api/boardTransferFeedback";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate, useOutletContext } from "react-router";
import {
  ReactFlow,
  Background,
  Controls,
  ControlButton,
  MiniMap,
  ViewportPortal,
  ConnectionLineType,
  addEdge,
  useNodesState,
  useEdgesState,
  type Connection,
  type NodeChangeset,
  type EdgeChangeset,
  type ReactFlowInstance,
} from "@xyflow/react";
import {
  NodeExecutionStates,
  type NodeExecutionState,
} from "../nodes/WorkflowNodeCard";
import {
  getNodeDefinition,
  getNodeTypeLabel,
  isTriggerNode,
} from "../nodes/registry";
import {
  AnnotationPanel,
  type AnnotationKind,
  type AnnotationStyle,
} from "./AnnotationPanel";
import ArrowPanel from "./ArrowPanel";
import SelectionResizeControls from "./SelectionResizeControls";
import { annotationSelectionBounds } from "../annotationSelection";
import { arrowFontSize } from "../arrowLabelStyle";
import { nodeTypes, edgeTypes } from "../preview/graphRenderers";
import ConnectionKeyboardShortcuts from "./ConnectionKeyboardShortcuts";
import ExpansionConnectButton from "./ExpansionConnectButton";
import TemplateExpansionPreview from "./TemplateExpansionPreview";
import AlignmentGuideLines from "./AlignmentGuideLines";
import type { StickyNoteDropTarget } from "./StickyNoteDragPreview";
import { snapDraggedAnnotations } from "../alignmentGuides";
import {
  annotationNodeSize,
  extendGeneralAnnotation,
  isGeneralExpandableAnnotation,
} from "../shapeExpansion";
import {
  annotationHandleId,
  annotationPortEnabled,
  canConnectAnnotations,
  withoutAnnotations,
} from "../annotationConnections";
import NodeConfigEditor, { type ConfigChange } from "./NodeConfigEditor";
import {
  createStarterGraph,
  createWorkflowNode,
} from "../nodes/workflowNodeFactory";
import ExecutionPanel, { type WorkflowRun } from "./ExecutionPanel";
import { hasNodeResult, hasRunResult, runMessage } from "./executionResults";
import { changedExecutionNodes, nodeExecutionKey } from "../../../../../../packages/shared/src/executionGraph.js";
import { remapParameterExpressions } from "../../../../../../packages/shared/src/expression.js";
import type { SourceRun } from "./node-config/nodeConfigTypes";
import {
  EditorHeaderActions,
  EditorToolbar,
  EditorToolPanel,
} from "./EditorChrome";
import TemplateGroupPanel from "./TemplateGroupPanel";
import { TemplateCards, TemplateThumbnail } from "../templates/TemplateCards";
import { templatePreview, type BoardTemplate, type Side } from "../templates/catalog";
import {
  instantiateTemplate,
  ungroupTemplateNodes,
  resizeTemplateNode,
  templateGroupBounds,
  transformTemplateGroup,
  addFlowObject,
  flowObjectTypes,
  extendJourneyGrid,
  extendTemplateNode,
  extendMindMapBranch,
  extendTimeline,
  mindMapAddOptions,
  openTemplateSides,
  resolveJourneyNodes,
  timelineEventSide,
  timelineRole,
  extendLearningMap,
  extendOrganization,
  groupTemplateId,
  learningAddOptions,
  learningNodesFor,
  organizationAddOptions,
  templateHandleId,
  templateSides,
  type FlowAddLocation,
  type FlowObjectType,
  type ResizeDirection,
} from "../templates/instantiate";
import "./editorChrome.css";
import "./httpRequestEditor.css";
import { TemplateEditRequestContext } from "../nodes/StickyNoteNode";
import { StickyNoteActionsProvider } from "../nodes/StickyNoteActions";
import {
  readWorkflowInitialization,
  recoverLegacyLocalSnapshot,
  useCollaborativeWorkflow,
  type Graph,
} from "../collaboration/useCollaborativeWorkflow";
import {
  isAutomaticTrigger,
  type WorkflowNode,
  type WorkflowEdge,
  type WorkflowNodeKind,
  type WorkflowDocument,
  type TemplateGroup,
} from "../types/workflow";
import {
  exportBoardJsonFromServer,
  type BoardAccess,
  fetchWorkflowDocument,
  importBoardJsonToServer,
} from "../api/workflowApi";
import {
  exportBoardJson,
  remapImportedGraph,
  serializeBoardDownload,
  type ParsedBoardImport,
} from "../api/boardTransfer";
import BoardTransferDialog from "./BoardTransferDialog";
import {
  getBoards,
  saveBoard,
  createLocalBoard,
  boardsChanged,
} from "../boards";
import {
  boardMode,
  canManageBoardSharing,
  mayExecute,
  mayUseComments,
  type Board,
} from "../boardState";
import type { PinnedData } from "../../../../../../packages/shared/src/pinnedData.js";
import {
  validatePinnedData,
  validatePinnedDataCollection,
} from "../../../../../../packages/shared/src/pinnedData.js";

const clone = <T,>(value: T): T => structuredClone(value);

function loadDocument(
  id: string,
  templateTest: boolean,
): WorkflowDocument | undefined {
  try {
    const saved = localStorage.getItem(
      `${templateTest ? "overdrive:template-test" : "overdrive"}:workflow:${id}`,
    );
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
// Check only locally requested edits and history previews. Peer updates have already committed.
function confirmWebhookRemoval(before: Graph, after: Graph, language: Parameters<typeof t>[0]) {
  if (before.nodes === after.nodes) return true;
  const removed = before.nodes.some(node => node.type === "webhookTrigger" &&
    !after.nodes.some(next => next.id === node.id && next.type === node.type));
  return !removed || window.confirm(t(language, "autoDeleteNodeConfirm"));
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
const groupResizeDirections = [
  "nw",
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
] as const;
const resizeDirectionLabels = {
  nw: "editorTopLeft",
  n: "editorTop",
  ne: "editorTopRight",
  e: "editorRight",
  se: "editorBottomRight",
  s: "editorBottom",
  sw: "editorBottomLeft",
  w: "editorLeft",
} as const;
const templateSideLabels = { top: "editorTop", right: "editorRight", bottom: "editorBottom", left: "editorLeft" } as const;
type ExpansionPoint = { x: number; y: number };
type ExpansionHover = {
  kind: "node" | "edge";
  id: string;
  point?: ExpansionPoint;
};
type ExpansionObstacle = ExpansionPoint & { radius: number };
const expansionButtonRadius = 14;
const expansionEdgeGap = 3;

function alignmentGuideMembers(nodes: WorkflowNode[], activeId?: string) {
  const selected = nodes.filter((node) => node.selected);
  const target =
    nodes.find(
      (node) => node.id === activeId || node.dragging || node.resizing,
    ) ?? (selected.length === 1 ? selected[0] : undefined);
  if (!target || target.type !== "stickyNote" || target.hidden) return;
  return {
    target,
    neighbors: nodes.filter(
      (node) =>
        node.id !== target.id &&
        !node.selected &&
        !node.hidden &&
        node.type === "stickyNote",
    ),
  };
}

function sameExpansion(a?: ExpansionHover, b?: ExpansionHover) {
  return Boolean(a && b && a.kind === b.kind && a.id === b.id);
}

function expansionButtonPosition(
  bounds: { x: number; y: number; width: number; height: number },
  side: Side,
  zoom: number,
  obstacles: ExpansionObstacle[],
) {
  const horizontal = side === "left" || side === "right";
  const normal = horizontal ? "x" : "y",
    tangent = horizontal ? "y" : "x";
  const sign = side === "left" || side === "top" ? -1 : 1;
  const edge = {
    x:
      (bounds.x +
        bounds.width * (side === "left" ? 0 : side === "right" ? 1 : 0.5)) *
      zoom,
    y:
      (bounds.y +
        bounds.height * (side === "top" ? 0 : side === "bottom" ? 1 : 0.5)) *
      zoom,
  };
  const clearance = expansionButtonRadius + 1;
  const ideal = expansionButtonRadius + expansionEdgeGap;
  // Keep the side midpoint fixed; avoid obstacles only by moving outward.
  const distance = obstacles.reduce((gap, item) => {
    const radius = item.radius + clearance;
    if (Math.abs(item[tangent] * zoom - edge[tangent]) >= radius) return gap;
    return Math.max(gap, sign * (item[normal] * zoom - edge[normal]) + radius);
  }, ideal);
  const anchor = { x: edge.x / zoom, y: edge.y / zoom };
  const position = {
    ...anchor,
    [normal]: (edge[normal] + sign * distance) / zoom,
  };
  return { anchor, ...position };
}

function splitTemplateTestGraph(graph: Graph) {
  const localIds = new Set(
    graph.nodes
      .filter((node) => node.data.templateGeometry)
      .map((node) => node.id),
  );
  const localEdge = (edge: WorkflowEdge) =>
    localIds.has(edge.source) || localIds.has(edge.target);
  return {
    local: {
      nodes: graph.nodes.filter((node) => localIds.has(node.id)),
      edges: graph.edges.filter(localEdge),
      groups: (graph.groups ?? []).filter((group) =>
        group.nodeIds.some((id) => localIds.has(id)),
      ),
    },
    shared: {
      nodes: graph.nodes.filter((node) => !localIds.has(node.id)),
      edges: graph.edges.filter((edge) => !localEdge(edge)),
      groups: (graph.groups ?? []).filter(
        (group) => !group.nodeIds.some((id) => localIds.has(id)),
      ),
    },
  };
}

function isPlacementSurface(target: EventTarget | null) {
  return (
    target instanceof Element &&
    Boolean(
      target.closest(".react-flow__pane, .react-flow__node, .react-flow__edge"),
    ) &&
    !target.closest(
      ".editor-dock, .react-flow__controls, .react-flow__minimap, .react-flow__handle",
    )
  );
}

type EditorProps = {
  workflowId: string;
  templateTest?: boolean;
  demoMode?: boolean;
  demoRoom?: DemoRoom;
  demoHeader?: HTMLDivElement | null;
};

export default function WorkflowEditor(props: EditorProps) {
  return <BoardGuard key={props.workflowId} {...props} />;
}

// Unmount the editor, Y.Doc, run subscriptions and transient results together.
function BoardGuard(props: EditorProps) {
  const [issue, setIssue] = useState<AccessFailure>();
  const retry = useCallback(() => setIssue(undefined), []);
  return issue
    ? <BoardAccessPanel boardId={props.workflowId} issue={issue} retry={retry} />
    : <WorkflowEditorContent {...props} deny={setIssue} />;
}

function WorkflowEditorContent({
  workflowId,
  templateTest = false,
  demoMode = false,
  demoRoom,
  demoHeader,
  deny,
}: EditorProps & { deny: (issue: AccessFailure) => void }) {
  const {confirm: confirmDemoAction, confirmation: demoConfirmation} = useDemoConfirmation();
  const { language, toolbarPosition } = usePreferences();
  const localTemplates = true;
  const templateAccess = useTemplateAccess(!demoMode);
  const [unlockTemplateId, setUnlockTemplateId] = useState<string>();
  const historyGuard = useRef<(before: Graph, after: Graph) => boolean>(
    () => true,
  );
  const outlet = useOutletContext<{
    workflowHeader: HTMLDivElement | null;
  } | null>();
  const workflowHeader = templateTest
    ? null
    : demoMode
      ? demoHeader
      : outlet?.workflowHeader;
  const [previewOpen, setPreviewOpen] = useState(false);
  const navigate = useNavigate();
  const [memberSession, setMemberSession] = useState<BoardSession>();
  const [sharingBusy, setSharingBusy] = useState(false);
  const manageDemo = useContext(DemoContext)?.manage;
  const [demoInputs] = useState<DemoInputs>(() => new Map());
  const [roomTools, setRoomTools] = useState(false);
  const [webhookRevision, setWebhookRevision] = useState(0);
  const [roomResult, setRoomResult] = useState<WorkflowRun | null>(null);
  useEffect(() => {
    if (templateTest) return;
    let active = true;
    void getBoardSession()
      .then((value) => {
        if (active) setMemberSession(value);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [templateTest]);
  const importing = useRef(false);
  const [transferMode, setTransferMode] = useState<"import" | "export" | null>(
    null,
  );
  useEffect(() => {
    if (demoRoom && !canSaveDemo(demoRoom) && transferMode === "export") setTransferMode(null);
  }, [demoRoom, transferMode]);
  const [catalogueMetadata, setCatalogueMetadata] = useState(() =>
    getBoards().find((board) => board.id === workflowId),
  );
  // Freeze storage mode for this route; list refreshes must not reinitialize a live editor.
  const [mode] = useState(() =>
    demoRoom
      ? "demo"
      : demoMode && workflowId.startsWith("demo-draft-")
        ? "local"
        : demoMode || templateTest
          ? boardMode(workflowId, catalogueMetadata)
          : "server",
  );
  const [authorizedMetadata, setAuthorizedMetadata] = useState<Board>();
  useEffect(() => {
    const refresh = () =>
      setCatalogueMetadata(
        getBoards().find((board) => board.id === workflowId),
      );
    window.addEventListener(boardsChanged, refresh);
    return () => window.removeEventListener(boardsChanged, refresh);
  }, [workflowId]);
  const boardMetadata =
    mode === "server"
      ? authorizedMetadata
        ? {
            ...authorizedMetadata,
            ...(catalogueMetadata?.storage === "server"
              ? {
                  name: catalogueMetadata.name,
                  updatedAt: catalogueMetadata.updatedAt,
                }
              : {}),
          }
        : undefined
      : catalogueMetadata;
  usePageTitle(
    demoRoom ? 'pageTitleSharedRoom' : demoMode
      ? workflowId.startsWith('demo-draft-') ? 'pageTitleLocalDraft' : 'pageTitleDemo'
      : 'pageTitleBoards',
    !demoRoom && (!demoMode || workflowId.startsWith('demo-draft-')) ? boardMetadata?.name : undefined,
    { enabled: !templateTest, nameOnly: !demoMode },
  );
  const [localImportNotice, setLocalImportNotice] = useState(
    () =>
      localStorage.getItem("overdrive:board-import-notice:" + workflowId) ?? "",
  );
  const [chosenTool, setToolMode] = useState<"select" | "pan">("select");
  const altPressed = useRef(false);
  const rawDragPositions = useRef<Map<string, { x: number; y: number }> | null>(
    null,
  );
  const [toolPanelChoice, setToolPanel] = useState<
    "nodes" | "templates" | null | undefined
  >(() => demoMode && window.matchMedia("(max-width: 740px)").matches ? null : undefined);
  const [placementTemplate, setPlacementTemplate] = useState<BoardTemplate>();
  const [placementPoint, setPlacementPoint] = useState<{
    x: number;
    y: number;
  }>();
  const [journeyFitBounds, setJourneyFitBounds] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  }>();
  const placementPointer = useRef<{ x: number; y: number }>(null);
  const [groups, setGroups] = useState<TemplateGroup[]>([]);
  const groupsRef = useRef<TemplateGroup[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string>();
  const [activeTemplateNodeId, setActiveTemplateNodeId] = useState<string>();
  const [templateEditRequest, setTemplateEditRequest] = useState<string>();
  const [expansionHover, setExpansionHover] = useState<ExpansionHover>();
  const [yellowConnecting, setYellowConnecting] = useState(false);
  type ExpansionPlan = Parameters<typeof appendTemplateObjects>;
  const [expansionPreview, setExpansionPreview] = useState<{
    id: string;
    plan: ExpansionPlan;
    nodes: WorkflowNode[];
    edges: WorkflowEdge[];
    groups: TemplateGroup[];
  }>();
  const [templateZoom, setTemplateZoom] = useState(1);
  const [measurementGestureId, setMeasurementGestureId] = useState<string>();
  useEffect(() => {
    if (!measurementGestureId || previewOpen) return;
    const clear = () => setMeasurementGestureId(undefined);
    const clearOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") clear();
    };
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
  const [selectedExpansionEdge, setSelectedExpansionEdge] =
    useState<ExpansionHover>();
  const [flowMenu, setFlowMenu] = useState<{
    location: FlowAddLocation;
    point: ExpansionPoint;
  }>();
  const expansionTimer = useRef<ReturnType<typeof setTimeout>>(null);
  const activeExpansion = useRef<ExpansionHover>(undefined);
  const pointerExpansion = useRef<ExpansionHover>(undefined);
  const focusedExpansion = useRef<ExpansionHover>(undefined);
  const expansionPointer = useRef<ExpansionPoint>(undefined);
  const flowMenuRef = useRef<HTMLDivElement>(null);
  const selectedGroup = groups.find((group) => group.id === selectedGroupId);
  const groupForNode = (id: string) =>
    groups.find((group) => group.nodeIds.includes(id));
  const [annotationId, setAnnotationId] = useState<string | null>(null);
  const [retainedAnnotation, setRetainedAnnotation] = useState<WorkflowNode>();
  const beforeGroupLock = useRef<() => boolean>(null);
  const beforeStyleLock = useRef<() => boolean>(null);
  const finishText = useRef<(() => boolean) | null>(null);
  const [editingAnnotationId, setEditingAnnotationId] = useState<string>();
  const [hasTextDraft, setHasTextDraft] = useState(false);
  const [edgePanelId, setEdgePanelId] = useState<string | null>(null);
  const [draftKind, setDraftKind] = useState<AnnotationKind>();
  const [draftStyles, setDraftStyles] = useState<
    Partial<Record<AnnotationKind, AnnotationStyle>>
  >({});
  const [stickyPreviewAppearance, setStickyPreviewAppearance] =
    useState<AnnotationStyle>({});
  const [panelVersion, setPanelVersion] = useState(0);
  const [closingStyle, setClosingStyle] = useState<AnnotationStyle>();
  const [localSaved, setLocalSaved] = useState<WorkflowDocument | undefined>(
    () => (templateTest ? loadDocument(workflowId, true) : undefined),
  );
  const explicitLocalDraft = mode !== "server";
  const [remoteSaved, setRemoteSaved] = useState<WorkflowDocument | null>(null);
  const [remoteProjectId, setRemoteProjectId] = useState<string | null>(null);
  const [boardAccess, setBoardAccess] = useState<
    "loading" | "authorized" | "local" | "denied"
  >(explicitLocalDraft ? "local" : "loading");
  const targetProjectId = remoteProjectId;
  const serverExportAvailable =
    mode === "server" && boardAccess === "authorized" &&
    (authorizedMetadata?.accessRole === "owner" ||
      authorizedMetadata?.accessRole === "editor" ||
      authorizedMetadata?.accessRole === "guest-editor");
  const serverImportAvailable =
    serverExportAvailable && authorizedMetadata?.accessRole !== "guest-editor";
  const useBoardSnapshotExecution =
    !templateTest && mode === "server" && boardAccess === "authorized";
  const [persistenceReady, setPersistenceReady] = useState(false);
  useEffect(() => {
    setRemoteSaved(null);
    setAuthorizedMetadata(undefined);
    setRemoteProjectId(null);
    setPersistenceReady(false);
    setBoardAccess(explicitLocalDraft ? "local" : "loading");
    setBoardAccessError("");
  }, [workflowId, explicitLocalDraft]);
  useEffect(() => {
    const key = "overdrive:board-project:" + workflowId;
    if (!remoteProjectId) {
      sessionStorage.removeItem(key);
      return;
    }
    sessionStorage.setItem(key, remoteProjectId);
    return () => sessionStorage.removeItem(key);
  }, [workflowId, remoteProjectId]);
  useEffect(() => {
    if (templateTest) return;
    if (explicitLocalDraft) {
      if (demoRoom) {
        setLocalSaved(undefined);
        setBoardAccess("local");
        setBoardAccessError("");
        setPersistenceReady(true);
        return;
      }
      if (
        !(demoMode && workflowId.startsWith("demo-draft-")) &&
        !getBoards().some((board) => board.id === workflowId)
      ) {
        setLocalSaved(undefined);
        setBoardAccess("denied");
        setBoardAccessError("此白板不在目前帳號的本機工作區，無法存取。");
        return;
      }
      setRemoteSaved(null);
      setRemoteProjectId(null);
      setBoardAccess("local");
      setBoardAccessError("");
      let active = true;
      void readLocalDocument(workflowId, () =>
        recoverLegacyLocalSnapshot(workflowId),
      )
        .then((document) => {
          if (!active) return;
          if (
            !document &&
            (workflowId.startsWith("demo-draft-") ||
              readWorkflowInitialization(workflowId))
          )
            throw Error(
              "找不到已初始化的本機白板，未覆蓋原始資料。請從 JSON 備份復原。",
            );
          setLocalSaved(document);
          setPersistenceReady(true);
        })
        .catch((error) => {
          if (active) {
            setBoardAccess("denied");
            setBoardAccessError(
              error instanceof Error ? error.message : "本機白板載入失敗。",
            );
          }
        });
      return () => {
        active = false;
      };
    }
    let active = true;
    void fetchWorkflowDocument(workflowId)
      .then((document) => {
        if (!active) return;
        if (!document) return deny("unknown");
        setBoardAccess("authorized");
        setBoardAccessError("");
        setRemoteSaved(document.document);
        setAuthorizedMetadata(document.board);
        setRemoteProjectId(document?.projectId ?? null);
      })
      .catch((error) => {
        if (active) deny(accessFailure(error));
      })
      .finally(() => {
        if (active) setPersistenceReady(true);
      });
    return () => {
      active = false;
    };
  }, [workflowId, templateTest, explicitLocalDraft, demoRoom?.id, demoMode]);
  const [application, setApplication] = useState(false);
  const [change, setChange] = useState<{viewer:boolean; saved:string}>();
  const previousRole = useRef<Board["accessRole"]>(undefined);
  const savedStatus = useRef("");
  const confirmedRevision = useRef<number | undefined>(undefined);
  const checkRole = boardAccess === "authorized" && !templateTest && !explicitLocalDraft && Boolean(getRegisteredAccountId());
  const applyAccess = useCallback((value: BoardAccess) => {
    setAuthorizedMetadata(old => old && ({
      ...old, accessRole: value.accessRole, projectId: value.projectId ?? undefined,
      directTeamId: value.directTeamId ?? undefined,
    }));
    setRemoteProjectId(value.projectId);
  }, []);
  const { pause, shield, refreshRole, recover, recoveryKey, recoverRuns, runsPaused, retryRuns } = useBoardRecovery(
    workflowId, checkRole, applyAccess, deny,
  );
  const recoverAccess = checkRole ? recoverRuns : undefined;
  const initialization = readWorkflowInitialization(workflowId, templateTest);
  const isLocalDraft = explicitLocalDraft;
  const collaborationTemplatesEnabled =
    templateTest ||
    (localTemplates && (boardAccess === "authorized" || isLocalDraft));
  const savedDocument = templateTest
    ? initialization === "empty"
      ? emptyGraph
      : localSaved
    : mode === "server"
      ? boardAccess === "authorized"
        ? (remoteSaved ?? emptyGraph)
        : emptyGraph
      : (localSaved ?? (initialization === "empty" ? emptyGraph : undefined));
  const saved =
    templateTest && localTemplates && savedDocument
      ? splitTemplateTestGraph(savedDocument).shared
      : savedDocument;
  const defaultGraph =
    !templateTest && workflowId === "demo" && !initialization
      ? demoGraph
      : emptyGraph;
  const [nodes, setNodes] = useNodesState<WorkflowNode>(
    saved?.nodes ?? defaultGraph.nodes,
  );
  const [edges, setEdges] = useEdgesState<WorkflowEdge>(
    saved?.edges ?? defaultGraph.edges,
  );
  useEffect(() => {
    if (!demoMode || !demoInputs.size) return;
    const live = new Set(nodes.map(node => node.id));
    for (const id of demoInputs.keys()) if (!live.has(id)) demoInputs.delete(id);
  }, [demoMode, demoInputs, nodes]);
  const legacyEdges = useMemo(
    () => legacyFilterEdges(nodes, edges),
    [nodes, edges],
  );
  const legacyEdgeIds = useMemo(
    () => new Set(legacyEdges.map((edge) => edge.id)),
    [legacyEdges],
  );
  const canvasEdges = useMemo(
    () => legacyEdgeIds.size ? edges.filter((edge) => !legacyEdgeIds.has(edge.id)) : edges,
    [edges, legacyEdgeIds],
  );
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const editorRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<ReactFlowInstance<WorkflowNode, WorkflowEdge>>(null);
  const connectionCancelled = useRef(false);
  const cancelConnection = useCallback(() => {
    connectionCancelled.current = true;
  }, []);
  const previewViewport =
    useRef<ReturnType<ReactFlowInstance["getViewport"]>>(null);

  function openBoardPreview() {
    previewViewport.current = flowRef.current?.getViewport() ?? null;
    setPreviewOpen(true);
  }

  function closeBoardPreview() {
    const previous = previewViewport.current;
    const current = flowRef.current?.getViewport();
    if (
      previous &&
      current &&
      (previous.x !== current.x ||
        previous.y !== current.y ||
        previous.zoom !== current.zoom)
    ) {
      void flowRef.current?.setViewport(previous);
    }
    setPreviewOpen(false);
  }

  const cancelSelectionResize = useRef<(() => void) | null>(null);
  const selectionResizeBefore = useRef<Graph | null>(null);
  const templateGesture = useRef<{
    targetId: string;
    isGroup: boolean;
    pointerId: number;
    point: { x: number; y: number };
    nodes: WorkflowNode[];
    edges: WorkflowEdge[];
    direction?: ResizeDirection;
    measurementPending: boolean;
  }>(null);

  const applyGraph = useCallback(
    (graph: Graph) => {
      nodesRef.current = graph.nodes;
      edgesRef.current = graph.edges;
      setNodes(graph.nodes);
      setEdges(graph.edges);
      if (graph.groups && graph.groups !== groupsRef.current) {
        groupsRef.current = graph.groups;
        setGroups(graph.groups);
      }
    },
    [setNodes, setEdges],
  );
  useEffect(() => {
    if (boardAccess !== "denied") return;
    groupsRef.current = [];
    setGroups([]);
    applyGraph(emptyGraph);
  }, [boardAccess, applyGraph]);

  const [deletedDraft, setDeletedDraft] = useState<string>();
  const applyRemote = useCallback(
    (graph: Graph) => {
      selectionResizeBefore.current = null;
      cancelSelectionResize.current?.();
      // Do not continue resizing with geometry captured before a peer update.
      if (templateGesture.current) {
        templateGesture.current = null;
        setMeasurementGestureId(undefined);
      }
      const input =
        editorRef.current?.querySelector<HTMLTextAreaElement>(
          ".sticky-note-input",
        );
      const editingId = input
        ?.closest(".react-flow__node")
        ?.getAttribute("data-id");
      if (
        input &&
        editingId &&
        !graph.nodes.some((node) => node.id === editingId)
      ) {
        setDeletedDraft(input.value);
      }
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
        setSelectedGroupId((id) =>
          graph.groups?.some((group) => group.id === id) ? id : undefined,
        );
        setAnnotationId((id) =>
          graph.nodes.some((node) => node.id === id) ? id : null,
        );
        setEdgePanelId((id) =>
          graph.edges.some((edge) => edge.id === id) ? id : null,
        );
      }
    },
    [applyGraph],
  );

  // Only refresh authorization. Graph synchronization belongs to Yjs.
  const unlocking = useRef(false);
  const viewerProjection =
    demoRoom?.role === "viewer" ||
    authorizedMetadata?.accessRole === "viewer" ||
    authorizedMetadata?.accessRole === "guest-viewer";
  const [syncPaused, setSyncPaused] = useState(false);
  const readOnlyBoard = viewerProjection || Boolean(pause) || (checkRole && syncPaused);
  const [connectionEpoch, setConnectionEpoch] = useState(0);
  const { isBoardLocked, canEditBoard, mayWrite, toggle } = useBoardLock(
    workflowId,
    readOnlyBoard,
    [boardAccess, authorizedMetadata?.accessRole, connectionEpoch].join(":"),
  );
  const toolMode = isBoardLocked ? "pan" : chosenTool;
  const canConfigureDiscord = useBoardSnapshotExecution && !demoMode && canEditBoard &&
    memberSession?.kind === "member" &&
    (authorizedMetadata?.accessRole === "owner" || authorizedMetadata?.accessRole === "editor");
  const previousTool = useRef(chosenTool);
  const collab = useCollaborativeWorkflow(
    workflowId,
    saved ?? defaultGraph,
    confirmDemoAction,
    applyRemote,
    templateTest ||
      (persistenceReady &&
        (boardAccess === "authorized" || boardAccess === "local")),
    templateTest,
    collaborationTemplatesEnabled,
    isLocalDraft && !demoRoom,
    historyGuard,
    mayWrite,
    demoRoom,
    viewerProjection,
    recoveryKey,
    checkRole ? recover : undefined,
    demoRoom ? (change) => {
      if (change === "permissions") void manageDemo?.({action: "state"});
      else setWebhookRevision(value => value + 1);
    } : undefined,
  );
  useLayoutEffect(() => {
    const role = authorizedMetadata?.accessRole;
    const old = previousRole.current;
    if (old && role && viewerProjection !== (old === "viewer" || old === "guest-viewer")) {
      setApplication(false);
      setChange({viewer:viewerProjection, saved:savedStatus.current});
    }
    previousRole.current=role;
    if (collab.durability.receipt) confirmedRevision.current = collab.durability.receipt.moduleRevisions.workflow;
    const revision = confirmedRevision.current;
    savedStatus.current=(revision == null ? "尚無伺服器確認紀錄" : "上次伺服器確認版本 R"+revision)
      + (collab.durability.saved ? " · 已確認儲存" : " · 最新變更尚未確認");
  }, [authorizedMetadata?.accessRole, viewerProjection, collab.durability]);
  useEffect(() => {
    if (checkRole && collab.connected && !unlocking.current) void refreshRole();
  }, [checkRole, collab.connected, refreshRole]);
  useLayoutEffect(() => {
    if (boardAccess === "authorized") setConnectionEpoch((value) => value + 1);
  }, [boardAccess, collab.connected, collab.ready]);
  useLayoutEffect(() => {
    // A reconnect authenticates the socket before a fresh sync can permit writes.
    setSyncPaused(!collab.connected || !collab.ready || !collab.durability.synced);
  }, [collab.connected, collab.ready, collab.durability.synced]);
  const threads = useBoardComments(collab.commentStore);
  const currentParticipant = collab.collaborators.find(
    (participant) => participant.isSelf,
  );
  const {
    author: browserCommentAuthor,
    latestAvatar,
    role: browserCommentRole,
  } = useCommentIdentity(workflowId, currentParticipant?.name);
  // The browser catalogue is not an authority for comment authors or roles.
  const commentPrincipal = memberSession?.principalId;
  const commentAuthor = isLocalDraft
    ? browserCommentAuthor
    : {
        id: commentPrincipal
          ? `${memberSession?.kind === "member" ? "account" : "guest"}:${commentPrincipal}`
          : browserCommentAuthor.id,
        name:
          memberSession?.displayName ||
          memberSession?.identity?.displayName ||
          browserCommentAuthor.name,
        avatar:
          memberSession?.kind === "member" &&
          browserCommentAuthor.id === `account:${commentPrincipal}`
            ? browserCommentAuthor.avatar
            : undefined,
      };
  const commentRole = isLocalDraft
    ? browserCommentRole
    : authorizedMetadata?.accessRole === "owner" &&
        memberSession?.kind === "member"
      ? "擁有者"
      : "檢視者";
  const [commentOverview, setCommentOverview] = useState<
    "expanded" | "collapsed"
  >();
  const commentOverviewButton = useRef<HTMLButtonElement>(null);
  const commentOverviewElement = useRef<HTMLElement>(null);
  const [commentPanel, setCommentPanel] = useState<
    | { kind: "placing" }
    | { kind: "draft"; point: CommentPoint }
    | { kind: "discussion"; id: string; showResolved?: boolean }
  >();
  const commentConfirm = useCommentConfirm();
  const activeComment =
    commentPanel?.kind === "discussion"
      ? threads.find((thread) => thread.id === commentPanel.id)
      : undefined;
  const lastDiscussion = useRef<CommentThread>(undefined);
  useEffect(() => {
    if (activeComment) lastDiscussion.current = activeComment;
    else if (commentPanel?.kind !== "discussion")
      lastDiscussion.current = undefined;
  }, [activeComment, commentPanel]);
  const removedComment =
    commentPanel?.kind === "discussion" &&
    !activeComment &&
    lastDiscussion.current?.id === commentPanel.id
      ? lastDiscussion.current
      : undefined;
  const visibleDiscussion =
    activeComment ??
    (removedComment && {
      ...removedComment,
      root: { ...removedComment.root, body: "", deleted: true },
      replies: [],
    });
  const selectedCommentId =
    activeComment &&
    (!activeComment.resolved ||
      (commentPanel?.kind === "discussion" && commentPanel.showResolved))
      ? activeComment.id
      : undefined;
  const commentDraft =
    commentPanel?.kind === "draft"
      ? { point: commentPanel.point, author: commentAuthor }
      : undefined;
  const openOverview = () =>
    setCommentOverview((value) => (value ? undefined : "expanded"));
  const closeComment = () =>
    commentConfirm.guard(() => setCommentPanel(undefined));

  function changeCommentTool(action: () => void) {
    if (!commentPanel) {
      action();
      return;
    }
    commentConfirm.guard(() => {
      setCommentPanel(undefined);
      action();
    });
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
    const collapseOverview = () =>
      setCommentOverview((value) =>
        value === "expanded" ? "collapsed" : value,
      );
    if (
      commentPanel?.kind === "discussion" &&
      commentPanel.id === thread.id &&
      !locate
    ) {
      collapseOverview();
      return;
    }
    const open = () => {
      collapseOverview();
      const flow = flowRef.current;
      const board = editorRef.current?.getBoundingClientRect();
      if (locate && flow && board) {
        const zoom = flow.getZoom();
        const overview =
          commentOverviewElement.current?.getBoundingClientRect();
        const available =
          overview && overview.left - board.left > 240
            ? overview.left - board.left
            : board.width;
        const offset = available * 0.42 - board.width * 0.5;
        void flow.setCenter(thread.point.x - offset / zoom, thread.point.y, {
          zoom,
          duration: 180,
        });
      }
      setCommentPanel({
        kind: "discussion",
        id: thread.id,
        showResolved: locate && thread.resolved,
      });
    };
    if (commentPanel?.kind === "discussion" && commentPanel.id === thread.id)
      open();
    else commentConfirm.guard(open);
  }

  function placeComment(event: ReactMouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (!flowRef.current) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const point = flowRef.current.screenToFlowPosition(
      event.detail
        ? { x: event.clientX, y: event.clientY }
        : {
            x: bounds.left + bounds.width / 2,
            y: bounds.top + bounds.height / 2,
          },
      { snapToGrid: false },
    );
    setCommentPanel({ kind: "draft", point });
  }
  const defaultToolPanel =
    localTemplates && collab.createdFromTemplate === true ? null : "nodes";
  const toolPanel =
    toolPanelChoice === undefined ? defaultToolPanel : toolPanelChoice;
  const {
    publish,
    stopCapture,
    undo,
    redo,
    saveSnapshot,
    boardDeleted,
    requestConfirmation,
    isDurablySaved,
    getExecutionVersion,
  } = collab;
  const ready =
    collab.ready &&
    (templateTest || boardAccess === "authorized" || boardAccess === "local") &&
    !boardDeleted;
  useEffect(() => {
    if (!ready) setPreviewOpen(false);
  }, [ready]);
  const canUseComments =
    !demoRoom &&
    !readOnlyBoard &&
    mayUseComments(
      boardAccess,
      ready,
      templateTest,
      isLocalDraft,
      Boolean(collab.commentStore),
      collab.connected,
      Boolean(commentPrincipal),
    );
  const anonymousGuestEditor =
    authorizedMetadata?.accessRole === "guest-editor" &&
    (memberSession?.kind !== "member" || !memberSession.personal) &&
    !authorizedMetadata.projectId &&
    !authorizedMetadata.directTeamId;
  const { runs: sharedRuns, status: summaryStatus } = useBoardRunSummaries(
    API_BASE, workflowId, useBoardSnapshotExecution && !boardDeleted && !anonymousGuestEditor && !shield && !runsPaused,
    recoveryKey, recoverAccess,
  );
  const executionSuspended = useBoardSnapshotExecution && (runsPaused || Boolean(pause) || (checkRole && syncPaused));
  const executionDenied = boardAccess === "denied" || boardDeleted || anonymousGuestEditor || (!pause && summaryStatus === "denied");
  const canExecute =
    (!demoRoom || (collab.connected && demoRoom.expiresAt > Date.now() &&
      (demoRoom.role === "owner" || (demoRoom.role === "editor" && demoRoom.permissions.allowEditorRun)))) &&
    mayExecute(boardAccess, ready, templateTest) &&
    !readOnlyBoard && !runsPaused &&
    !executionDenied;
  const executionGraph = useMemo(() => {
    const graph = { nodes, edges };
    return withoutAnnotations(graph);
  }, [nodes, edges]);
  const clipboard = useRef<
    (Graph & { groupName?: string; templateId?: string }) | null
  >(null);
  const pasteCount = useRef(0);
  // 只控制 HTTP Request 測試設定頁的開關；不更動流程資料。
  const beforeConfigLock = useRef<() => boolean>(null);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [executionOpen, setExecutionOpen] = useState(false);
  const [followRunId, setFollowRunId] = useState<string>();
  // Keep just one isolated source preview. It is never part of a workflow batch or Yjs.
  const [previewStep, setPreviewStep] = useState<SourceRun>();
  const previewSource = previewStep && executionGraph.nodes.find(n => n.id === previewStep.nodeId);
  const previewValid = canExecute && previewSource && previewStep &&
    !executionGraph.edges.some(e => e.target === previewStep.nodeId) &&
    nodeExecutionKey(previewSource) === previewStep.stepConfigKey;
  useEffect(() => {
    if (previewStep && !previewValid) setPreviewStep(undefined);
  }, [previewValid, previewStep]);
  const [run, setRun] = useState<WorkflowRun | null>(null);
  const [runError, setRunError] = useState("");
  const [canvasError, setCanvasError] = useState("");
  const route = useLocation();
  const targetThread = new URLSearchParams(route.search).get("comment");
  const located = useRef<string>("");
  useEffect(() => {
    if (
      !targetThread ||
      located.current === route.key ||
      boardAccess !== "authorized"
    )
      return;
    const thread = threads.find((item) => item.id === targetThread);
    const timeout = window.setTimeout(() => {
      clearInterval(timer);
      setCanvasError(t(language, "commentUnavailableRetry"));
    }, 15000);
    const locate = () => {
      if (!thread || !canUseComments || !flowRef.current?.viewportInitialized)
        return;
      clearInterval(timer);
      clearTimeout(timeout);
      located.current = route.key;
      openComment(thread, true);
    };
    const timer = window.setInterval(locate, 150);
    return () => {
      clearInterval(timer);
      clearTimeout(timeout);
    };
  }, [route.key, targetThread, threads, boardAccess, canUseComments]);

  const [boardAccessError, setBoardAccessError] = useState("");
  const hasTrigger = nodes.some((node) => isTriggerNode(node.type));
  const automaticTrigger = nodes.find(node => isAutomaticTrigger(node.type));
  const TriggerControls = automaticTrigger?.type === "scheduleTrigger" ? ScheduleControls : AutomaticTriggers;
  useEffect(() => {
    if (!hasTrigger) setCanvasError("");
  }, [hasTrigger]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [sharedDetail, setSharedDetail] = useState<{
    id: string; follow: boolean; nodeId?: string;
  } | null>(null);
  const sharedDetailId = sharedDetail?.id;
  const latestRun = sharedRuns.at(-1);
  const inProgress = sharedRuns.filter(entry => !isTerminalRun(entry.status)).at(-1);
  const viewSharedRun = (entry: BoardRunSummary, nodeId?: string) => {
    if (executionDenied || executionSuspended) return;
    setSharedDetail({ id: entry.id, nodeId, follow: entry.id === latestRun?.id || !isTerminalRun(entry.status) });
    setExecutionOpen(false);
  };
  useEffect(() => {
    setSharedDetail(null);
  }, [workflowId, useBoardSnapshotExecution, executionDenied]);
  const sharedRun = useMemo(() => {
    if (sharedDetailId) return sharedRuns.find(entry => entry.id === sharedDetailId) ?? null;
    if (activeRunId || executionOpen) return null;
    if (inProgress && inProgress.id !== run?.id) return inProgress;
    // Do not paint an older collaborator's result over a newer local run.
    return !run || (latestRun?.finishedAt ?? latestRun?.createdAt ?? "") > (run.finishedAt ?? run.createdAt ?? "") ? latestRun : null;
  }, [activeRunId, run, sharedDetailId, sharedRuns, executionOpen, inProgress, latestRun]);
  useEffect(() => {
    if (!boardDeleted) return;
    if (!demoRoom) return deny("deleted");
    setBoardAccess("denied");
    setBoardAccessError(
      demoRoom
        ? "範例房間已失效。請重新開啟分享網址，從本機備份恢復。"
        : "此白板已由其他協作者刪除；目前已停止編輯、儲存及執行。請返回白板清單。",
    );
    setActiveRunId(null);
  }, [boardDeleted, demoRoom]);
  const [activeRunBoardId, setActiveRunBoardId] = useState<string | null>(null);
  const [executionSession] = useState(() =>
    executionSessionFor(workflowId, sessionStorage, () => crypto.randomUUID()),
  );
  const [pollPaused, setPollPaused] = useState(false);
  const [pollAttempt, setPollAttempt] = useState(0);
  const runStartedHere = useRef(false);
  const restoredRun = useRef(false);
  const [startingRun, setStartingRun] = useState(false);
  const startingController = useRef<AbortController | null>(null);
  useEffect(() => () => startingController.current?.abort(), []);
  const [previousRuns, setPreviousRuns] = useState<WorkflowRun[]>([]);
  const resumeId = useRef<string | null>(null);
  const [retryHistory, setRetryHistory] = useState(0);
  const listedRuns = useRef(new Set<string>());
  useEffect(() => {
    if (summaryStatus !== "ready" || !canExecute) return;
    const before = listedRuns.current;
    listedRuns.current = new Set(sharedRuns.map(entry => entry.id));
    // A removal notification can mean expiry or just a full summary list.
    // Revalidate the exact result only when it disappears, not on every event.
    const emptied = before.size > 0 && sharedRuns.length === 0;
    if (run && isTerminalRun(run.status) && (emptied || before.has(run.id)) && !listedRuns.current.has(run.id)) {
      resumeId.current = run.id;
      setRetryHistory(value => value + 1);
    }
  }, [summaryStatus, sharedRuns, run, canExecute]);
  // A temporary transport pause is not a role change. Keep only the run IDs.
  // The active watcher resumes via GET; completed results come from authorized history.
  useLayoutEffect(() => {
    if (executionDenied || viewerProjection) {
      resumeId.current = null;
      startingController.current?.abort();
      setPreviousRuns([]);
      setRun(null);
      setActiveRunId(null);
      setPollPaused(false);
      setExecutionOpen(false);
      setRunError("");
      savePendingRun(workflowId, sessionStorage, null);
    } else if (executionSuspended) {
      if (run && !activeRunId) resumeId.current = run.id;
      setPreviousRuns([]);
      setRun(null);
    }
  }, [workflowId, executionDenied, viewerProjection, executionSuspended, run, activeRunId]);
  // Only the server returns results belonging to this board and principal.
  // Keep the local token in tab sessionStorage, not raw execution data.
  useEffect(() => {
    // Demo runs are synchronous, in-memory results; never restore/poll formal or legacy runs.
    if (demoMode || !canExecute) return;
    if (!restoredRun.current) {
      restoredRun.current = true;
      const pending = readPendingRun(workflowId, sessionStorage);
      if (pending && !runStartedHere.current) {
        runStartedHere.current = true;
        setActiveRunId(pending.id);
        setActiveRunBoardId(useBoardSnapshotExecution ? workflowId : null);
        setFollowRunId(pending.id);
        setExecutionOpen(true);
      }
    }
    const controller = new AbortController();
    const restore = resumeId.current;
    const restoring = () => !!restore && resumeId.current === restore && !controller.signal.aborted;
    const failRestore = (status: number, remaining: WorkflowRun[] = []) => {
      if (!restoring()) return;
      resumeId.current = null;
      setRun(null);
      setPreviousRuns(status === 401 || status === 403 ? [] : remaining);
      setRunError(t(language, status === 401 || status === 403 ? "runAccessLost" : "runExpired"));
    };
    const path = useBoardSnapshotExecution
      ? `/boards/${encodeURIComponent(workflowId)}/runs/history`
      : `/runs/history?workflowId=${encodeURIComponent(workflowId)}`;
    void (async () => {
      try {
        const response = await fetchExecution(API_BASE, path, {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(10000),
          ]),
          headers: { "x-execution-session": executionSession },
        }, recoverAccess);
        if (recoverAccess && [401, 403].includes(response.status)) return;
        if ([401, 403, 404, 410].includes(response.status)) return failRestore(response.status);
        if (!response.ok) throw Error("History unavailable");
        const data = await readExecutionJson(response);
        if (controller.signal.aborted) return;
        if (!Array.isArray(data.runs)) throw Error("Invalid history");
        const entries = (data.runs as WorkflowRun[]).filter(
          (entry) =>
            hasRunResult(entry) && isTerminalRun(entry.status),
        );
        if (restore) {
          if (!restoring()) return;
          let result = entries.find(entry => entry.id === restore);
          if (!result) {
            // The history response is capped by count and bytes. Check the exact ID
            // before reporting expiry, never substitute another collaborator's run.
            const detail = await fetchExecution(API_BASE,
              `/boards/${encodeURIComponent(workflowId)}/runs/${encodeURIComponent(restore)}`,
              { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) }, recoverAccess);
            if (recoverAccess && [401, 403].includes(detail.status)) return;
            if ([401, 403, 404, 410].includes(detail.status)) return failRestore(detail.status, entries);
            if (!detail.ok) throw Error("Run unavailable");
            const value = await readExecutionJson(detail);
            if (!restoring()) return;
            if (!hasRunResult(value, restore) || !isTerminalRun(value.status)) return failRestore(404);
            result = value as WorkflowRun;
          }
          resumeId.current = null;
          setRunError("");
          setRun(result);
        } else if (!runStartedHere.current && entries.length) setRun(entries.at(-1)!);
        setPreviousRuns((old) => mergeRunHistory(restore ? [] : old, entries));
      } catch {
        if (restoring()) setRunError(t(language, "runRestoreFailed"));
      }
    })();
    return () => controller.abort();
  }, [
    canExecute,
    useBoardSnapshotExecution,
    workflowId,
    executionSession,
    boardAccess,
    readOnlyBoard,
    anonymousGuestEditor,
    boardDeleted,
    demoMode,
    retryHistory,
    recoverAccess,
    recoveryKey,
  ]);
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
    for (const id of ids)
      for (const edge of run.snapshot?.edges || [])
        if (edge.target === id) ids.add(edge.source);
    return ids;
  }, [run]);
  const canvasStates = useMemo(() => {
    const states = new Map<string, NodeExecutionState>();
    if (sharedRun)
      for (const item of sharedRun.nodes) {
        if (executionGraph.nodes.some((node) => node.id === item.nodeId)) {
          states.set(item.nodeId, {
            status: item.status,
            stale: false,
            count: item.executions,
          });
        }
      }
    // A skipped branch has no result in this batch, even if it ran previously.
    if (!sharedRun && run) {
      for (const item of run.nodeRuns) {
        states.set(item.nodeId, {
          status: item.status,
          stale: staleNodeIds.has(item.nodeId),
          count: (states.get(item.nodeId)?.count ?? 0) + 1,
        });
      }
    }
    return states;
  }, [run, staleNodeIds, executionGraph, sharedRun]);
  // Preserve an open draft for copying if a peer deletes the underlying node.
  const openedNode = useRef<WorkflowNode | null>(null);
  const liveNode = nodes.find((node) => node.id === editingNodeId);
  const editingNode =
    liveNode ??
    (editingNodeId && boardAccess !== "denied" ? openedNode.current : null);
  const viewerRunGroups = useMemo(() => {
    const seen = new Set<string>();
    return [run, ...previousRuns.slice().reverse()].flatMap((entry) => {
      if (!entry || seen.has(entry.id)) return [];
      seen.add(entry.id);
      return [
        {
          id: entry.id,
          status: entry.status,
          finishedAt: entry.finishedAt,
          targetNodeId: entry.targetNodeId,
          snapshotVersion: entry.snapshotVersion,
          snapshotEdges: entry.snapshot?.edges,
          nodeRuns: entry.nodeRuns.map((n) => ({
            ...n,
            snapshotVersion: entry.snapshotVersion,
          })),
          staleNodeIds: entry.snapshot
            ? changedExecutionNodes(entry.snapshot, executionGraph)
            : new Set(entry.nodeRuns.map((n) => n.nodeId)),
        },
      ];
    });
  }, [run, previousRuns, executionGraph]);
  const defaultViewerGroup = viewerRunGroups.find(
    (entry) => entry.id === run?.id,
  );

  const updateGraph = useCallback(
    (next: Graph) => {
      if (!mayWrite()) return;
      if (
        !templateTest &&
        boardAccess !== "authorized" &&
        boardAccess !== "local"
      )
        return;
      if (!templateTest && !ready) return;
      const previous = {
        nodes: nodesRef.current,
        edges: edgesRef.current,
        groups: groupsRef.current,
      };
      const issue =
        !templateTest &&
        templateMutationIssue(
          previous,
          { ...next, groups: next.groups ?? groupsRef.current },
          templateAccess.unlocked,
        );
      if (issue) {
        setUnlockTemplateId(issue.templateId);
        return;
      }
      if (!confirmWebhookRemoval(previous, next, language)) return;
      applyGraph(next);
      publish(next, previous);
    },
    [
      mayWrite,
      applyGraph,
      publish,
      language,
      boardAccess,
      templateTest,
      mode,
      ready,
      templateAccess.unlocked,
      demoRoom?.role,
    ],
  );
  historyGuard.current = (before, after) => {
    if (readOnlyBoard || unlockTemplateId) return false;
    const issue =
      !templateTest &&
      templateMutationIssue(before, after, templateAccess.unlocked);
    if (issue) {
      setUnlockTemplateId(issue.templateId);
      return false;
    }
    return confirmWebhookRemoval(before, after, language);
  };

  const canEditAnnotation = useCallback(
    (id: string) => {
      if (!mayWrite() || (!ready && !localTemplates)) return false;
      const node = nodesRef.current.find((item) => item.id === id);
      const templateId = nodeTemplateId(node, groupsRef.current);
      if (
        !templateTest &&
        node?.data.templateAccess?.origin === "imported" &&
        paidTemplate(templateId) &&
        !templateAccess.unlocked.includes(templateId!)
      ) {
        setUnlockTemplateId(templateId);
        return false;
      }
      return true;
    },
    [mayWrite, ready, localTemplates, templateTest, templateAccess.unlocked],
  );

  const updateNodeConfig = useCallback(
    (
      id: string,
      changes: ConfigChange[],
      defaults: Record<string, unknown>,
    ) => {
      if (!mayWrite()) throw Error("白板目前無法編輯。");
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
      if (demoMode && target.type === "httpRequest") validateDemoConfig(config);
      if (JSON.stringify(existing) === JSON.stringify(config)) return config;
      const next = current.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, config } } : n,
      );
      stopCapture();
      updateGraph({ nodes: next, edges: edgesRef.current });
      stopCapture();
      if (nodesRef.current !== next) throw Error("節點設定尚未套用。");
      return config;
    },
    [demoMode, mayWrite, ready, updateGraph, stopCapture],
  );

  const updateNodePinnedData = useCallback(
    (id: string, pinnedData: PinnedData | null) => {
      if (!mayWrite()) throw Error("白板目前無法編輯。");
      if (!ready) throw Error("協作文件尚未載入。");
      const current = nodesRef.current;
      const target = current.find((node) => node.id === id);
      if (!target) throw Error("此節點已被刪除。");
      if (pinnedData) {
        const definition = getNodeDefinition(target.type);
        const handles =
          definition?.resultPorts ?? definition?.outputHandles ?? [];
        const error = validatePinnedData(pinnedData, handles);
        if (error) throw Error(error);
      }
      const collectionError = validatePinnedDataCollection(
        current.map((node) =>
          node.id === id ? (pinnedData ?? undefined) : node.data.pinnedData,
        ),
      );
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
    [mayWrite, ready, updateGraph, stopCapture],
  );

  const startWorkflow = useCallback(
    async (targetNodeId?: string, sample = false, shareResult = false) => {
      if (
        (targetNodeId && !mayWrite()) ||
        !canExecute ||
        executing ||
        startingController.current
      )
        return false;
      const controller = new AbortController();
      startingController.current = controller;
      resumeId.current = null;
      runStartedHere.current = true;
      setPollPaused(false);
      setStartingRun(true);
      setPreviewStep(undefined);
      setRunError("");
      if (demoMode && !targetNodeId) {
        setRoomTools(false);
        setRoomResult(null);
        setFollowRunId(undefined);
        setRun(null);
        setExecutionOpen(true);
      }
      try {
        const triggers = nodesRef.current.filter((node) =>
          isTriggerNode(node.type),
        );
        if (!triggers.length) throw Error(t(language, "triggerRequired"));
        if (triggers.length > 1) throw Error(t(language, "triggerNodeLimitReached"));
        const triggerId = triggers[0].id;
        const current = { nodes: nodesRef.current, edges: edgesRef.current };
        const graph = captureExecutionPayload({
          id: workflowId,
          ...withoutAnnotations(current),
        });
        const incompatible = legacyFilterEdges(graph.nodes, graph.edges);
        if (incompatible.length)
          throw Error(incompatible.map(edge => t(language, "legacyEdge", { id: edge.id, source: edge.source, target: edge.target, handle: edge.sourceHandle ?? "" })).join("; ") + " " + t(language, "legacyHelp"));
        if (demoMode) {
          const result = await runDemoWorkflow(
            graph,
            triggerId,
            demoRoom,
            targetNodeId,
            controller.signal,
            demoInputs,
            sample,
            shareResult,
            confirmDemoAction,
          );
          if (controller.signal.aborted) return false;
          if (!hasRunResult(result)) throw Error(t(language, "invalidRunData"));
          setRun(result as WorkflowRun);
          setSharedDetail(null);
          setFollowRunId(targetNodeId ? undefined : result.id);
          setPreviousRuns((history) =>
            mergeRunHistory(history, [result as WorkflowRun]),
          );
          setExecutionOpen(!targetNodeId);
          return;
        }
        const expectedVersion = useBoardSnapshotExecution
          ? await getExecutionVersion(controller.signal)
          : undefined;
        const boardRunPath = `/boards/${encodeURIComponent(workflowId)}/runs`;
        const submit = async (confirmWrites: boolean, confirmBroadcast?: BroadcastConsent) => {
          if (targetNodeId && !mayWrite())
            throw Error("目前無法執行至指定節點。");
          const response = await fetchExecution(
            API_BASE,
            useBoardSnapshotExecution ? boardRunPath : "/runs",
            {
              method: "POST",
              signal: AbortSignal.timeout(20000),
              credentials: useBoardSnapshotExecution
                ? "include"
                : "same-origin",
              headers: {
                "content-type": "application/json",
                "x-execution-session": executionSession,
              },
              body: JSON.stringify({
                ...(!useBoardSnapshotExecution
                  ? { graph }
                  : { expectedVersion }),
                triggerId,
                targetNodeId,
                sessionKey: executionSession,
                confirmWrites,
                confirmBroadcast,
              }),
            },
          );
          return { response, data: await readExecutionJson(response) };
        };
        const result = await submitConfirmedExecution(
          submit,
          (message, discord, mention) => window.confirm(mention ? t(language, "discordBroadcastConfirm", { mention })
            : discord ? t(language, "discordConfirmSend") : message),
          controller.signal,
        );
        if (!result) return false;
        if (controller.signal.aborted) {
          // A POST may already have started a Run. Cancel by the returned ID
          // rather than aborting the HTTP response and losing its identity.
          if (result.response.ok && result.data.runId) {
            const path = useBoardSnapshotExecution
              ? `${boardRunPath}/${result.data.runId}/cancel`
              : `/runs/${result.data.runId}/cancel`;
            await fetchExecution(API_BASE, path, {
              method: "POST",
              ...(useBoardSnapshotExecution
                ? {}
                : { headers: { "x-execution-session": executionSession } }),
            });
          }
          return false;
        }
        if (!result.response.ok)
          throw Error(
            runMessage(language, result.data.code, result.data.errors?.join("; ") || result.data.error) || t(language, "runNotStarted"),
          );
        if (typeof result.data.runId !== "string" || !result.data.runId) throw Error(t(language, "invalidRunData"));
        setRun(null);
        savePendingRun(workflowId, sessionStorage, {
          id: result.data.runId,
          targetNodeId,
        });
        setActiveRunId(result.data.runId);
        setActiveRunBoardId(useBoardSnapshotExecution ? workflowId : null);
        setSharedDetail(null);
        setFollowRunId(targetNodeId ? undefined : result.data.runId);
        setExecutionOpen(!targetNodeId);
      } catch (error) {
        if (demoMode && controller.signal.aborted) {
          setRunError(t(language, "runCancelled"));
          return false;
        }
        setRunError(
          error instanceof Error && error.name === "TimeoutError"
            ? t(language, "executionRequestTimedOut")
            : error instanceof Error
              ? error.message
              : String(error),
        );
        if (!targetNodeId) {
          setSharedDetail(null);
          setFollowRunId(undefined);
          setRun(null);
          setExecutionOpen(true);
        } else throw error;
      } finally {
        if (startingController.current === controller)
          startingController.current = null;
        setStartingRun(false);
      }
    },
    [
      mayWrite,
      workflowId,
      executionSession,
      executing,
      language,
      canExecute,
      localTemplates,
      useBoardSnapshotExecution,
      getExecutionVersion,
      demoMode,
      demoRoom,
      demoInputs,
    ],
  );
  const executeNodeStep = useCallback(
    async (nodeId: string, inputItems: unknown[], signal: AbortSignal) => {
      if (!mayWrite() || !canExecute || executing || startingController.current)
        throw Error("目前白板不允許執行或已有執行進行中。");
      const node = nodesRef.current.find((item) => item.id === nodeId);
      if (!node) throw Error("節點已不存在。");
      const captured = captureExecutionPayload({ node, inputItems });
      if (demoMode)
        return runDemoStep(
          captured.node,
          captured.inputItems,
          demoRoom,
          signal,
          demoInputs,
          confirmDemoAction,
        );
      const expectedVersion = useBoardSnapshotExecution
        ? await getExecutionVersion(signal)
        : undefined;
      const path = useBoardSnapshotExecution
        ? `/boards/${encodeURIComponent(workflowId)}/steps`
        : "/steps";
      const payload = useBoardSnapshotExecution
        ? { nodeId, inputItems: captured.inputItems, expectedVersion }
        : captured;
      const result = await submitConfirmedExecution(
        async (confirmWrites, confirmBroadcast) => {
          if (!mayWrite()) throw Error("目前無法執行單一節點。");
          const response = await fetchExecution(API_BASE, path, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ...payload, confirmWrites, confirmBroadcast }),
            signal,
          });
          return { response, data: await readExecutionJson(response) };
        },
        (message, discord, mention) => window.confirm(mention ? t(language, "discordBroadcastConfirm", { mention })
          : discord ? t(language, "discordConfirmSend") : message),
        signal,
      );
      if (!result) return null;
      if (!result.response.ok)
        throw Error(runMessage(language, result.data.code, result.data.error) || t(language, "runNotStarted"));
      if (!hasNodeResult(result.data) || result.data.nodeId !== nodeId || !isTerminalRun(result.data.status))
        throw Error(t(language, "invalidRunData"));
      return result.data;
    },
    [
      mayWrite,
      canExecute,
      executing,
      language,
      useBoardSnapshotExecution,
      getExecutionVersion,
      workflowId,
      demoMode,
      demoRoom,
      demoInputs,
    ],
  );
  const cancelWorkflow = useCallback(async () => {
    if (startingController.current) {
      startingController.current.abort();
      return;
    }
    if (!activeRunId) return;
    try {
      const boardPath = activeRunBoardId
        ? `/boards/${encodeURIComponent(activeRunBoardId)}/runs/${activeRunId}/cancel`
        : `/runs/${activeRunId}/cancel`;
      const response = await fetchExecution(API_BASE, boardPath, {
        method: "POST",
        credentials: activeRunBoardId ? "include" : "same-origin",
        ...(activeRunBoardId
          ? {}
          : { headers: { "x-execution-session": executionSession } }),
      });
      if (!response.ok) throw Error("無法取消執行。");
      setPollPaused(false);
      setPollAttempt((n) => n + 1);
    } catch {
      setRunError(t(language, "cancelExecutionFailed"));
    }
  }, [activeRunId, activeRunBoardId, executionSession]);
  useEffect(() => {
    if (!activeRunId || pollPaused || executionSuspended || executionDenied || viewerProjection) return;
    const controller = new AbortController();
    let failures = 0;
    const poll = async () => {
      try {
        const boardPath = activeRunBoardId
          ? `/boards/${encodeURIComponent(activeRunBoardId)}/runs/${activeRunId}`
          : `/runs/${activeRunId}`;
        const res = await fetchExecution(API_BASE, boardPath, {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(10000),
          ]),
          credentials: activeRunBoardId ? "include" : "same-origin",
          ...(activeRunBoardId
            ? {}
            : { headers: { "x-execution-session": executionSession } }),
        }, recoverAccess);
        if (controller.signal.aborted) return;
        if (activeRunBoardId && recoverAccess && [401, 403].includes(res.status)) return null;
        if (!res.ok && pollFailure(res.status) === "stop") {
          setRunError(
            res.status === 401 || res.status === 403
              ? t(language, "runAccessLost")
              : t(language, "runExpired"),
          );
          setActiveRunId(null);
          savePendingRun(workflowId, sessionStorage, null);
          // Do not retain inaccessible server data (404 can also hide an ACL denial).
          if (activeRunBoardId || res.status === 401 || res.status === 403) {
            setRun(null);
            setPreviousRuns([]);
          }
          return null;
        }
        if (!res.ok) throw Error(`無法取得後端執行狀態（HTTP ${res.status}）`);
        const data = (await readExecutionJson(res)) as WorkflowRun;
        if (controller.signal.aborted) return;
        if (!hasRunResult(data, activeRunId)) throw Error(t(language, "invalidRunData"));
        failures = 0;
        setRun(data);
        setRunError("");
        if (isTerminalRun(data.status)) {
          setActiveRunId(null);
          savePendingRun(workflowId, sessionStorage, null);
          setPreviousRuns((history) => mergeRunHistory(history, [data]));
          return null;
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        failures++;
        if (failures >= MAX_POLL_FAILURES) {
          setRunError(t(language, "executionPollingPaused"));
          setPollPaused(true);
          return null;
        }
        setRunError(
          t(language, "executionPollingRetrying", {
            failures,
            max: MAX_POLL_FAILURES,
          }),
        );
      }
      return failures ? -pollRetryDelay(failures) : 450;
    };
    const stop = watchRunEvents({
      base: API_BASE,
      boardId: activeRunBoardId,
      runId: activeRunId,
      sessionKey: executionSession,
      poll,
      onDenied: () => {
        if (controller.signal.aborted) return;
        controller.abort();
        setRun(null);
        setPreviousRuns([]);
        if (activeRunBoardId && recoverAccess) return recoverAccess();
        setActiveRunId(null);
        savePendingRun(workflowId, sessionStorage, null);
        setRunError(t(language, "runAccessLost"));
      },
    });
    return () => {
      controller.abort();
      stop();
    };
  }, [
    activeRunId,
    activeRunBoardId,
    executionSession,
    pollPaused,
    pollAttempt,
    recoveryKey,
    recoverAccess,
    executionSuspended,
    executionDenied,
    viewerProjection,
    workflowId,
  ]);

  const doAction = useCallback(
    (next: Graph) => {
      if (!mayWrite()) return;
      stopCapture();
      updateGraph(next);
      stopCapture();
    },
    [mayWrite, stopCapture, updateGraph],
  );

  const removeLegacyFilterConnections = useCallback(() => {
    if (
      !mayWrite() ||
      !ready ||
      boardAccess === "denied" ||
      boardAccess === "loading" ||
      templateTest ||
      executing
    )
      return;
    const obsolete = legacyFilterEdges(nodesRef.current, edgesRef.current);
    if (
      !obsolete.length ||
      !window.confirm(
        t(language, "removeLegacyFilterConnectionsConfirm", {
          count: obsolete.length,
        }),
      )
    )
      return;
    doAction(
      removeLegacyFilterEdges({
        nodes: nodesRef.current,
        edges: edgesRef.current,
        groups: groupsRef.current,
      }),
    );
  }, [mayWrite, ready, boardAccess, templateTest, executing, doAction]);

  // React Flow discards cached handle bounds when a fresh Yjs projection
  // lacks measured dimensions. Keep DOM measurements outside the shared graph.
  const [displaySizes, setDisplaySizes] = useState(
    () => new Map<string, { width: number; height: number }>(),
  );
  const onNodesChange = useCallback(
    (changes: NodeChangeset<WorkflowNode>) => {
      const sizes = changes
        .getByType("dimensions")
        .filter(
          (change) =>
            change.dimensions && !change.resizing && !change.setAttributes,
        );
      if (sizes.length)
        setDisplaySizes((previous) => {
          const next = new Map(previous);
          for (const change of sizes) next.set(change.id, change.dimensions!);
          return next;
        });
      if (selectionResizeBefore.current) {
        const next = changes.applyTo(nodesRef.current);
        nodesRef.current = next;
        setNodes(next);
        return;
      }
      if (!mayWrite()) {
        if (isBoardLocked && !readOnlyBoard && (ready || localTemplates)) {
          const before = nodesRef.current;
          const next = selectionOnly(before, changes.getByType("select"));
          if (next !== before) {
            nodesRef.current = next;
            setNodes(next);
          }
        }
        return;
      }
      if (!ready && !localTemplates) return;

      const previous = { nodes: nodesRef.current, edges: edgesRef.current };
      const previousById = new Map(
        previous.nodes.map((node) => [node.id, node]),
      );
      let nextNodes = changes.applyTo(previous.nodes).map((node) => {
        const config = node.data.config;
        // Keep the user's resize height separate from content measurements so
        // deleting text can shrink the object back to the chosen minimum.
        if (
          node.type !== "stickyNote" ||
          node.data.templateGeometry ||
          config?.kind !== "text" ||
          !(node.resizing || previousById.get(node.id)?.resizing) ||
          node.height === undefined
        )
          return node;
        const minimumHeight = Math.max(
          config.kind === "text" ? 40 : 160,
          node.height,
        );
        if (config.minimumHeight === minimumHeight) return node;
        return {
          ...node,
          data: { ...node.data, config: { ...config, minimumHeight } },
        };
      });
      const moving = nextNodes.filter(
        (node) => node.dragging || previousById.get(node.id)?.dragging,
      );
      if (moving.length) {
        const positions = new Map(
          moving.map((node) => {
            const hasPosition = changes
              .getForNode(node.id)
              .some((change) => change.type === "position" && change.position);
            return [
              node.id,
              hasPosition
                ? node.position
                : (rawDragPositions.current?.get(node.id) ?? node.position),
            ];
          }),
        );
        nextNodes = nextNodes.map((node) =>
          positions.has(node.id)
            ? { ...node, position: positions.get(node.id)! }
            : node,
        );
        if (!altPressed.current)
          nextNodes = snapDraggedAnnotations(
            nextNodes,
            new Set(positions.keys()),
            flowRef.current?.getZoom() ?? 1,
          );
        rawDragPositions.current = moving.some((node) => node.dragging)
          ? positions
          : null;
      }

      if (!ready) {
        const shared = previous.nodes.filter(
          (node) => !node.data.templateGeometry,
        );
        const local = nextNodes.filter((node) => node.data.templateGeometry);
        const before = previous.nodes.filter(
          (node) => node.data.templateGeometry,
        );
        if (
          local.length === before.length &&
          local.every((node, index) => node === before[index])
        )
          return;
        updateGraph({ nodes: [...shared, ...local], edges: previous.edges });
        return;
      }
      updateGraph({ nodes: nextNodes, edges: previous.edges });
    },
    [
      ready,
      localTemplates,
      updateGraph,
      mayWrite,
      isBoardLocked,
      readOnlyBoard,
      setNodes,
    ],
  );

  const refreshDragSnap = useCallback(() => {
    const raw = rawDragPositions.current;
    if (!raw) return;
    const current = nodesRef.current;
    const restored = current.map((node) =>
      raw.has(node.id) ? { ...node, position: raw.get(node.id)! } : node,
    );
    const next = !altPressed.current
      ? snapDraggedAnnotations(
          restored,
          new Set(raw.keys()),
          flowRef.current?.getZoom() ?? 1,
        )
      : restored;
    if (
      next.some(
        (node, index) =>
          node.position.x !== current[index].position.x ||
          node.position.y !== current[index].position.y,
      )
    )
      updateGraph({ nodes: next, edges: edgesRef.current });
  }, [updateGraph]);
  useEffect(() => {
    refreshDragSnap();
  }, [refreshDragSnap]);
  useEffect(() => {
    const track = (event: KeyboardEvent | MouseEvent) => {
      if (altPressed.current === event.altKey) return;
      altPressed.current = event.altKey;
      refreshDragSnap();
    };
    const clear = () => {
      altPressed.current = false;
      rawDragPositions.current = null;
    };
    window.addEventListener("keydown", track, true);
    window.addEventListener("keyup", track, true);
    window.addEventListener("mousemove", track, true);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", track, true);
      window.removeEventListener("keyup", track, true);
      window.removeEventListener("mousemove", track, true);
      window.removeEventListener("blur", clear);
    };
  }, [refreshDragSnap]);

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<WorkflowEdge>) => {
      if (!mayWrite()) {
        if (isBoardLocked && !readOnlyBoard && (ready || localTemplates)) {
          const before = edgesRef.current;
          const next = selectionOnly(before, changes.getByType("select"));
          if (next !== before) {
            edgesRef.current = next;
            setEdges(next);
          }
        }
        return;
      }
      if (!ready && !localTemplates) return;

      const previous = { nodes: nodesRef.current, edges: edgesRef.current };
      const nextEdges = changes.applyTo(previous.edges);

      if (!ready) {
        const { shared, local: before } = splitTemplateTestGraph(previous);
        const { local } = splitTemplateTestGraph({
          nodes: previous.nodes,
          edges: nextEdges,
        });
        if (
          local.edges.length === before.edges.length &&
          local.edges.every((edge, index) => edge === before.edges[index])
        )
          return;
        updateGraph({
          nodes: previous.nodes,
          edges: [...shared.edges, ...local.edges],
        });
        return;
      }
      updateGraph({ nodes: previous.nodes, edges: nextEdges });
    },
    [
      ready,
      localTemplates,
      updateGraph,
      mayWrite,
      isBoardLocked,
      readOnlyBoard,
      setEdges,
    ],
  );

  const isValidConnection = useCallback(
    (connection: Connection | WorkflowEdge) => {
      if (!mayWrite()) return false;
      if (
        !connection.source ||
        !connection.target ||
        connection.source === connection.target
      )
        return false;
      const source = nodesRef.current.find((n) => n.id === connection.source);
      const target = nodesRef.current.find((n) => n.id === connection.target);
      if (source?.type === "stickyNote" || target?.type === "stickyNote") {
        const editable =
          ready ||
          (localTemplates &&
            source?.data.templateGeometry &&
            target?.data.templateGeometry);
        return Boolean(
          editable &&
          canConnectAnnotations(
            {
              source: connection.source,
              target: connection.target,
              sourceHandle: connection.sourceHandle ?? null,
              targetHandle: connection.targetHandle ?? null,
            },
            nodesRef.current,
            edgesRef.current,
          ),
        );
      }
      const sourceDefinition = getNodeDefinition(source?.type);
      const targetDefinition = getNodeDefinition(target?.type);
      if (
        !ready ||
        !source ||
        !target ||
        !sourceDefinition?.outputHandles.length ||
        !targetDefinition?.inputHandles.length
      )
        return false;
      const port = connection.sourceHandle || "main";
      if (!sourceDefinition.outputHandles.includes(port)) return false;
      if (
        connection.targetHandle &&
        !targetDefinition.inputHandles.includes(connection.targetHandle)
      )
        return false;
      if (
        edgesRef.current.some(
          (e) =>
            e.source === connection.source &&
            e.target === connection.target &&
            (e.sourceHandle || "main") === port,
        )
      )
        return false;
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
        if (current === connection.source) return false;
        if (visited.has(current)) continue;
        visited.add(current);
        pending.push(...(adjacency.get(current) ?? []));
      }
      return true;
    },
    [ready, localTemplates, mayWrite],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (
        !mayWrite() ||
        connectionCancelled.current ||
        !isValidConnection(connection)
      )
        return;
      const annotation = nodesRef.current.some(
        (node) => node.id === connection.source && node.type === "stickyNote",
      );
      doAction({
        nodes: nodesRef.current,
        edges: addEdge(
          annotation
            ? {
                ...connection,
                id: crypto.randomUUID(),
                type: "overdrive",
                style: { stroke: "#B1B1B7", strokeWidth: 2 },
                data: { arrowPath: 0, arrowStart: 0, arrowEnd: 1 },
              }
            : connection,
          edgesRef.current,
        ),
      });
    },
    [mayWrite, isValidConnection, doAction],
  );

  const addNode = useCallback(
    (
      type: WorkflowNodeKind,
      annotationKind: AnnotationKind = "sticky",
      at?: { x: number; y: number },
    ) => {
      if (!mayWrite()) return;
      const canvas = editorRef.current;
      const flow = flowRef.current;
      const offlineShape =
        !ready &&
        templateTest &&
        type === "stickyNote" &&
        annotationKind === "shape";
      if ((!ready && !offlineShape) || !canvas || !flow) return;
      const current = nodesRef.current;
      const definition = getNodeDefinition(type);
      if (definition?.isTrigger && current.some(node => isTriggerNode(node.type))) {
        setCanvasError(t(language, "triggerNodeLimitReached"));
        return;
      }
      if (
        definition?.maxInstances !== undefined &&
        current.filter((node) => node.type === type).length >=
          definition.maxInstances
      ) {
        setCanvasError(
          definition.maxInstancesError ??
            `此 Workflow 的 ${definition.displayName} 節點已達數量上限。`,
        );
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
            ...(offlineShape
              ? { style: { width, height }, draggable: true, connectable: true }
              : {}),
            data: {
              config: { ...draftStyles[annotationKind], kind: annotationKind },
              ...(offlineShape ? { templateGeometry: { width, height } } : {}),
              label: "",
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
    [mayWrite, ready, templateTest, doAction, draftStyles, language],
  );

  const selectedNodes = nodes.filter((node) => node.selected);
  const annotation =
    selectedNodes.length === 1
      ? selectedNodes.find(
          (node) => node.id === annotationId && node.type === "stickyNote",
        )
      : undefined;
  useEffect(() => {
    if (annotation) setRetainedAnnotation(annotation);
  }, [annotation]);
  const styledEdge = edges.find((edge) => edge.id === edgePanelId);
  const groupNodes = selectedGroup
    ? nodes.filter((node) => selectedGroup.nodeIds.includes(node.id))
    : [];
  const groupEdges = selectedGroup
    ? edges.filter((edge) => selectedGroup.edgeIds.includes(edge.id))
    : [];
  const groupBounds = groupNodes.length
    ? templateGroupBounds(groupNodes)
    : undefined;
  const multiResizeNodes =
    localTemplates &&
    !selectedGroup &&
    selectedNodes.length > 1 &&
    selectedNodes.every((node) => node.type === "stickyNote" && !node.hidden)
      ? selectedNodes
      : [];
  const multiResizeIds = new Set(multiResizeNodes.map((node) => node.id));
  const multiResizeEdges = edges.filter(
    (edge) =>
      multiResizeIds.has(edge.source) && multiResizeIds.has(edge.target),
  );
  const multiSelectionId = multiResizeNodes.length
    ? JSON.stringify([...multiResizeIds].sort())
    : undefined;
  const selectedTemplateNode =
    localTemplates &&
    !selectedGroup &&
    !toolPanel &&
    annotation?.selected &&
    !multiSelectionId &&
    annotation.data.templateGeometry &&
    !annotation.data.templateGrouped
      ? annotation
      : undefined;
  const resizeNode =
    selectedTemplateNode?.data.config?.kind === "text"
      ? undefined
      : selectedTemplateNode;
  const resizeTargetId =
    selectedGroup?.id ?? multiSelectionId ?? resizeNode?.id;
  const resizeBounds = editingAnnotationId
    ? undefined
    : (groupBounds ??
      (multiSelectionId
        ? annotationSelectionBounds(multiResizeNodes)
        : resizeNode
          ? templateGroupBounds([resizeNode])
          : undefined));
  const groupTemplate =
    selectedGroup && groupTemplateId(selectedGroup, groupNodes);
  const selectedGroupNode = groupNodes.find(
    (node) => node.id === activeTemplateNodeId,
  );
  const selectedGeneralAnnotation =
    ready &&
    !toolPanel &&
    !selectedGroup &&
    !editingAnnotationId &&
    selectedNodes.length === 1 &&
    annotation?.selected &&
    isGeneralExpandableAnnotation(annotation)
      ? annotation
      : undefined;
  const expansionNode = selectedGroup
    ? selectedGroupNode
    : (selectedGeneralAnnotation ?? selectedTemplateNode);
  useEffect(
    () => () => {
      if (expansionTimer.current !== null) clearTimeout(expansionTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (flowMenu)
      flowMenuRef.current
        ?.querySelector("button")
        ?.focus({ preventScroll: true });
  }, [flowMenu]);
  useEffect(() => {
    if (
      templateEditRequest &&
      !nodes.some((node) => node.id === templateEditRequest)
    ) {
      setTemplateEditRequest(undefined);
    }
  }, [nodes, templateEditRequest]);
  useEffect(() => {
    if (
      !templateGesture.current ||
      templateGesture.current.targetId === resizeTargetId
    )
      return;
    templateGesture.current = null;
    setMeasurementGestureId(undefined);
    stopCapture();
  }, [resizeTargetId, stopCapture]);
  const activeStyle: AnnotationStyle | undefined = draftKind
    ? { ...draftStyles[draftKind], kind: draftKind }
    : annotation
      ? (annotation.data.config ?? { kind: "sticky" })
      : undefined;
  const retainedPanel =
    !draftKind &&
    !styledEdge &&
    retainedAnnotation?.data.config?.kind !== "shape" &&
    !selectedNodes.some((node) => node.type !== "stickyNote")
      ? retainedAnnotation
      : undefined;
  useEffect(() => {
    setStickyPreviewAppearance({});
  }, [annotation, draftKind]);
  const retainedStyle: AnnotationStyle | undefined = retainedPanel
    ? (retainedPanel.data.config ?? { kind: "sticky" })
    : undefined;
  const panelStyle =
    activeStyle ??
    (retainedStyle &&
      (!retainedStyle.kind || retainedStyle.kind === "sticky"
        ? { ...retainedStyle, ...stickyPreviewAppearance }
        : retainedStyle));
  const sizeAnnotation = annotation ?? retainedPanel;
  function sidebarStickyDropTarget(point: {
    x: number;
    y: number;
  }): StickyNoteDropTarget | undefined {
    const flow = flowRef.current,
      canvas = editorRef.current;
    if (!mayWrite() || !ready || !flow || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (
      point.x < rect.left ||
      point.x > rect.right ||
      point.y < rect.top ||
      point.y > rect.bottom
    )
      return;
    const element = document.elementFromPoint(point.x, point.y);
    if (
      !element ||
      !canvas.contains(element) ||
      !element.closest(".react-flow") ||
      element.closest(
        ".react-flow__controls, .react-flow__minimap, .template-expand-button, .template-flow-menu, .board-comment-floating-panel",
      )
    )
      return;
    const position = flow.screenToFlowPosition(point, { snapToGrid: false });
    return { x: position.x - 80, y: position.y - 80, zoom: flow.getZoom() };
  }
  function createSidebarSticky(
    target: StickyNoteDropTarget,
    style: AnnotationStyle,
  ) {
    if (!mayWrite()) return;
    if (!ready) return;
    const config = { ...style, kind: "sticky" };
    delete config.link;
    delete config.minimumHeight;
    const node: WorkflowNode = {
      id: `stickyNote-${crypto.randomUUID()}`,
      type: "stickyNote",
      position: { x: target.x, y: target.y },
      width: 160,
      height: 160,
      style: { width: 160, height: 160 },
      selected: true,
      data: { label: "", config },
    };
    doAction({
      nodes: [
        ...nodesRef.current.map((item) =>
          item.selected ? { ...item, selected: false } : item,
        ),
        node,
      ],
      edges: edgesRef.current.map((edge) =>
        edge.selected ? { ...edge, selected: false } : edge,
      ),
    });
    setDraftKind(undefined);
    setAnnotationId(node.id);
    setEdgePanelId(null);
    setSelectedGroupId(undefined);
    setClosingStyle(undefined);
    setToolPanel(null);
  }
  function chooseAnnotation(kind: AnnotationKind) {
    if (!mayWrite()) return;
    setRetainedAnnotation(undefined);
    setPlacementTemplate(undefined);
    setPlacementPoint(undefined);
    setSelectedGroupId(undefined);
    setClosingStyle(undefined);
    setPanelVersion((v) => v + 1);
    setAnnotationId(null);
    setEdgePanelId(null);
    setToolPanel(null);
    setToolMode("select");
    setDraftKind(kind);
  }
  function closeStylePanel() {
    if (panelStyle) setClosingStyle(panelStyle);
    setRetainedAnnotation(undefined);
    setDraftKind(undefined);
    setAnnotationId(null);
    setEdgePanelId(null);
    setToolMode("select");
  }
  function changeEdge(change: Partial<WorkflowEdge>) {
    if (!mayWrite()) return;
    if (
      !styledEdge ||
      !edgesRef.current.some(
        (edge) => edge.id === styledEdge.id && edge.selected,
      )
    )
      return;
    if (
      !ready &&
      !nodesRef.current.some(
        (node) =>
          node.data.templateGeometry &&
          (node.id === styledEdge.source || node.id === styledEdge.target),
      )
    )
      return;
    doAction({
      nodes: nodesRef.current,
      edges: edgesRef.current.map((edge) =>
        edge.id === styledEdge.id ? { ...edge, ...change } : edge,
      ),
    });
  }
  function resizeSelection(
    resizedNodes: WorkflowNode[],
    resizedEdges: WorkflowEdge[],
    resizing: boolean,
  ) {
    if (!mayWrite() || (!ready && !templateTest)) return;
    const byId = new Map(resizedNodes.map((node) => [node.id, node]));
    if (
      resizing &&
      !resizedNodes.every((node) =>
        nodesRef.current.some(
          (current) => current.id === node.id && current.selected,
        ),
      )
    )
      return;
    const edgeById = new Map(resizedEdges.map((edge) => [edge.id, edge]));
    const next = {
      nodes: nodesRef.current.map((node) => {
        const next = byId.get(node.id);
        return next ? { ...next, selected: node.selected, resizing } : node;
      }),
      edges: edgesRef.current.map((edge) => {
        const next = edgeById.get(edge.id);
        return next ? { ...edge, labelStyle: next.labelStyle } : edge;
      }),
    };
    if (resizing) {
      selectionResizeBefore.current ??= {
        nodes: nodesRef.current,
        edges: edgesRef.current,
        groups: groupsRef.current,
      };
      applyGraph(next);
    } else {
      const before = selectionResizeBefore.current;
      selectionResizeBefore.current = null;
      // Commit one graph change. Esc restores the original graph without adding an undo entry.
      if (before) applyGraph(before);
      updateGraph(next);
    }
  }
  function changeAnnotation(change: AnnotationStyle) {
    if (!mayWrite()) return;
    if (draftKind) {
      setDraftStyles((styles) => ({
        ...styles,
        [draftKind]: { ...styles[draftKind], ...change },
      }));
      return;
    }
    const selected = nodesRef.current.filter((node) => node.selected);
    const target =
      selected.length === 1 && selected[0].id === annotation?.id
        ? selected[0]
        : undefined;
    if (!target) {
      if (
        !activeStyle &&
        retainedStyle &&
        (!retainedStyle.kind || retainedStyle.kind === "sticky")
      ) {
        const previewChange: AnnotationStyle = {};
        if (change.backgroundColor !== undefined)
          previewChange.backgroundColor = change.backgroundColor;
        if (change.opacity !== undefined)
          previewChange.opacity = change.opacity;
        setStickyPreviewAppearance((previous) => ({
          ...previous,
          ...previewChange,
        }));
      }
      return;
    }
    if (!ready && !target.data.templateGeometry) return;
    const next = nodesRef.current.map((node) =>
      node.id === target.id
        ? {
            ...node,
            data: { ...node.data, config: { ...node.data.config, ...change } },
          }
        : node,
    );
    doAction({ nodes: next, edges: edgesRef.current });
  }

  function changeAnnotationSize(axis: "width" | "height", value: number) {
    if (!mayWrite()) return;
    const selected = nodesRef.current.filter((node) => node.selected);
    const target =
      selected.length === 1 && selected[0].id === annotation?.id
        ? selected[0]
        : undefined;
    if (!target?.data.templateGeometry || !Number.isFinite(value) || value < 24)
      return;
    const geometry = { ...target.data.templateGeometry, [axis]: value };
    doAction({
      nodes: nodesRef.current.map((node) =>
        node.id === target.id ? resizeTemplateNode(node, geometry) : node,
      ),
      edges: edgesRef.current,
    });
  }

  const commitStickyNote = useCallback(
    (id: string, text: string, original?: string) => {
      const current = nodesRef.current;
      const target = current.find(
        (n) => n.id === id && n.type === "stickyNote",
      );
      if (
        !mayWrite() ||
        !target ||
        (!ready && !(templateTest && target.data.templateGeometry))
      )
        return false;
      if (
        original !== undefined &&
        original !== target.data.label &&
        text !== target.data.label
      )
        return false;
      if (templateEditRequest === id) setTemplateEditRequest(undefined);
      if (target.data.label === text) return true;
      const next = current.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, label: text } } : n,
      );
      doAction({ nodes: next, edges: edgesRef.current });
      return nodesRef.current === next;
    },
    [mayWrite, ready, templateTest, doAction, templateEditRequest],
  );
  const updateNodeLabel = useCallback((id: string, label: string) => {
    if (!mayWrite() || !ready) return;
    const current = nodesRef.current;
    const target = current.find((node) => node.id === id);
    if (!target || target.data.label === label) return;
    doAction({
      nodes: current.map((node) =>
        node.id === id ? { ...node, data: { ...node.data, label } } : node,
      ),
      edges: edgesRef.current,
    });
  }, [mayWrite, ready, doAction]);
  const resizeShape = useCallback(
    (
      id: string,
      rect: { x: number; y: number; width: number; height: number },
      resizing = false,
    ) => {
      if (selectionResizeBefore.current) return;
      if (!mayWrite() || (!ready && !templateTest)) return;
      const target = nodesRef.current.find((node) => node.id === id);
      if (
        !target ||
        target.data.config?.kind !== "shape" ||
        !canEditAnnotation(id)
      )
        return;
      const { x, y, width, height } = rect;
      if (
        ![x, y, width, height].every(Number.isFinite) ||
        width <= 0 ||
        height <= 0
      )
        return;
      const size = { width, height };
      updateGraph({
        nodes: nodesRef.current.map((node) =>
          node.id !== id
            ? node
            : {
                ...(node.data.templateGeometry
                  ? resizeTemplateNode(node, size)
                  : {
                      ...node,
                      ...size,
                      style: { ...node.style, ...size },
                    }),
                position: { x, y },
                resizing,
              },
        ),
        edges: edgesRef.current,
      });
    },
    [mayWrite, ready, templateTest, canEditAnnotation, updateGraph],
  );
  const stickyActions = useMemo(
    () => ({
      finishText,
      readOnly: !canEditBoard,
      commitText: commitStickyNote,
      canEdit: canEditAnnotation,
      canResize:
        canEditBoard && (ready || templateTest) && toolMode === "select",
      resizeShape,
      canResizeShape: selectedNodes.length === 1,
      stopCapture,
      onEditingChange: setEditingAnnotationId,
      onDraftChange: setHasTextDraft,
    }),
    [
      canEditAnnotation,
      canEditBoard,
      commitStickyNote,
      ready,
      templateTest,
      toolMode,
      resizeShape,
      stopCapture,
      selectedNodes.length,
    ],
  );

  const localPersistence = useLocalBoardPersistence(
    !templateTest && persistenceReady && isLocalDraft && ready && canSaveDemo(demoRoom),
    { id: workflowId, nodes, edges, groups },
    confirmDemoAction,
  );

  // Creating a separate document never grants write access to the current graph.
  const copySession = useMemo(
    () => ({}),
    [workflowId, ready, boardAccess, memberSession?.principalId],
  );
  const activeCopySession = useRef<object | null>(null);
  const copying = useRef(false);
  useLayoutEffect(() => {
    activeCopySession.current = copySession;
    return () => {
      activeCopySession.current = null;
    };
  }, [copySession]);

  async function saveCopy(destination: "account" | "local") {
    const valid = () => activeCopySession.current === copySession;
    if (
      !valid() ||
      copying.current ||
      !ready ||
      !isLocalDraft ||
      boardAccess !== "local"
    )
      return;
    if (destination === "local" && mode !== "demo") return;
    if (
      destination === "account" &&
      (!memberSession?.personal ||
        memberSession.kind !== "member" ||
        !await confirmDemoAction(t(language, "saveCopyToAccountConfirm")))
    )
      return;
    if (!valid() || copying.current) return;
    copying.current = true;
    setSharingBusy(true);
    try {
      if (destination === "account") {
        const current = await getBoardSession();
        if (!valid()) return;
        if (
          current.kind !== "member" ||
          !current.personal ||
          current.principalId !== memberSession?.principalId
        )
          throw Error("請確認登入帳號後再另存。");
      }
      const source = {
        id: workflowId,
        nodes: nodesRef.current,
        edges: edgesRef.current,
        groups: groupsRef.current,
      };
      if (!(await localPersistence.flush(source)))
        throw Error("本機原始白板尚未儲存成功，請先備份或重試。");
      if (!valid()) return;
      let id: string;
      if (destination === "local") {
        id = "demo-draft-" + crypto.randomUUID();
        const graph = remapImportedGraph({
          nodes: source.nodes,
          edges: source.edges,
          groups: source.groups,
        });
        await addLocalDocument({ id, ...graph });
      } else {
        const boardName =
          (boardMetadata?.name ?? "白板").slice(0, 110) + "（正式副本）";
        const document = exportBoardJson({
          boardName,
          settings: boardMetadata,
          graph: source,
          includePinnedData: false,
        });
        const result = await importBoardJsonToServer(undefined, document);
        if (!valid()) return;
        id = result.boardId;
        saveBoard({
          id,
          name: boardName,
          owner: "self",
          accessRole: "owner",
          storage: "server",
          isMine: true,
          isDirectShare: false,
          canMove: true,
          createdAt: Date.now(),
        });
      }
      if (valid())
        navigate(
          destination === "local"
            ? "/demo/drafts/" + encodeURIComponent(id)
            : "/workflows/" + encodeURIComponent(id),
        );
    } catch (error) {
      if (valid())
        setCanvasError(
          error instanceof Error
            ? error.message
            : t(language, "saveCopyFailedLocalPreserved"),
        );
    } finally {
      copying.current = false;
      if (activeCopySession.current) setSharingBusy(false);
    }
  }
  const save = useCallback(() => {
    if (templateTest) {
      if (localTemplates) saveSnapshot();
      return;
    }
    if (!ready || (boardAccess !== "local" && boardAccess !== "authorized"))
      return;
    if (!isLocalDraft) {
      requestConfirmation();
      return;
    }
    if (!canSaveDemo(demoRoom)) return;
    void localPersistence.flush({
      id: workflowId,
      nodes: nodesRef.current,
      edges: edgesRef.current,
      groups: groupsRef.current,
    });
  }, [
    workflowId,
    templateTest,
    localTemplates,
    ready,
    saveSnapshot,
    isLocalDraft,
    boardAccess,
    requestConfirmation,
    localPersistence.flush,
    demoRoom,
  ]);

  // Server caches from older versions remain untouched, but are not merged.
  const downloadUnconfirmedBackup = () => {
    if (viewerProjection || (boardAccess === "authorized" && !serverExportAvailable)) return;
    try {
      const payload = exportBoardJson({
        boardName:
          (boardMetadata?.name ?? "白板").slice(0, 112) + "（未確認備份）",
        graph: {
          nodes: nodesRef.current,
          edges: edgesRef.current,
          groups: groupsRef.current,
        },
        includePinnedData: false,
      });
      const url = URL.createObjectURL(
        new Blob([serializeBoardDownload(payload)], {
          type: "application/json",
        }),
      );
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${workflowId}-unconfirmed.board.json`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setCanvasError(
        error instanceof Error
          ? error.message
          : t(language, "backupExportFailed"),
      );
    }
  };

  const selectAll = useCallback(() => {
    setSelectedGroupId(undefined);
    const next = nodesRef.current.map((node) =>
      ready || node.data.templateGeometry ? { ...node, selected: true } : node,
    );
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
    if (!mayWrite()) return;
    const current = { nodes: nodesRef.current, edges: edgesRef.current };
    const editable = ready ? current : splitTemplateTestGraph(current).local;
    const nodeIds = new Set(
      selectedGroup?.nodeIds ??
        editable.nodes.filter((node) => node.selected).map((node) => node.id),
    );
    const selectedEdges = new Set(
      selectedGroup
        ? []
        : editable.edges.filter((edge) => edge.selected).map((edge) => edge.id),
    );
    const deletedGroups = groups.filter((group) =>
      group.nodeIds.some((id) => nodeIds.has(id)),
    );
    deletedGroups.forEach((group) =>
      group.nodeIds.forEach((id) => nodeIds.add(id)),
    );
    if (!nodeIds.size && !selectedEdges.size) return;
    setCanvasError("");
    doAction({
      nodes: nodesRef.current.filter((n) => !nodeIds.has(n.id)),
      edges: edgesRef.current.filter(
        (e) =>
          !selectedEdges.has(e.id) &&
          !nodeIds.has(e.source) &&
          !nodeIds.has(e.target),
      ),
      ...(deletedGroups.length && {
        groups: groupsRef.current.filter(
          (group) => !deletedGroups.includes(group),
        ),
      }),
    });
    if (deletedGroups.length && !nodesRef.current.some(node => nodeIds.has(node.id))) {
      setSelectedGroupId(undefined);
    }
  }, [mayWrite, ready, doAction, groups, selectedGroup]);

  const copySelected = useCallback(() => {
    const selectedNodes = nodesRef.current.filter((node) =>
      selectedGroup
        ? selectedGroup.nodeIds.includes(node.id)
        : node.selected &&
          !node.data.templateGrouped &&
          (ready || node.data.templateGeometry),
    );
    if (!selectedNodes.length) return;
    const locked =
      !templateTest &&
      selectedNodes
        .map((node) => nodeTemplateId(node, groupsRef.current))
        .find(
          (id) => paidTemplate(id) && !templateAccess.unlocked.includes(id!),
        );
    if (locked) {
      setUnlockTemplateId(locked);
      return;
    }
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
  }, [ready, selectedGroup, templateTest, templateAccess.unlocked]);
  const paste = useCallback(() => {
    if (!mayWrite()) return;
    if (!clipboard.current?.nodes.length) return;
    const locked =
      !templateTest &&
      clipboard.current.nodes
        .map(
          (node) =>
            nodeTemplateId(node, clipboard.current?.groups) ??
            clipboard.current?.templateId,
        )
        .find(
          (id) => paidTemplate(id) && !templateAccess.unlocked.includes(id!),
        );
    if (locked) {
      setUnlockTemplateId(locked);
      return;
    }
    const localOnly =
      localTemplates &&
      clipboard.current.nodes.every((node) => node.data.templateGeometry);
    if (!ready && !localOnly) return;
    const copiedTriggers = clipboard.current.nodes.filter((node) =>
      isTriggerNode(node.type),
    ).length;
    const existingTriggers = nodesRef.current.filter((node) =>
      isTriggerNode(node.type),
    ).length;
    if (copiedTriggers && existingTriggers + copiedTriggers > 1) {
      setCanvasError(
        t(language, "cannotPasteNodeLimit", {
          reason: t(language, "triggerNodeLimitReached"),
        }),
      );
      return;
    }
    setCanvasError("");
    pasteCount.current++;
    const offset = 48 * pasteCount.current;
    // References can point to a node later in the clipboard.
    const idMap = new Map(
      clipboard.current.nodes.map((node) => [node.id, `${node.type ?? "node"}-${crypto.randomUUID()}`]),
    );
    const copiedLayouts = new Map<string, string>();
    const pastedNodes: WorkflowNode[] = clipboard.current.nodes.map((node) => {
      const copy = clone(node);
      if (copy.type && copy.type !== "stickyNote" && copy.data.config) {
        copy.data.config = remapParameterExpressions(copy.type, copy.data.config, idMap);
      }
      delete copy.data.templateAddedToGroup;
      const layout = copy.data.templateLayout;
      if (layout) {
        const complete = nodesRef.current.every(
          (item) =>
            item.data.templateLayout?.id !== layout.id ||
            idMap.has(item.id),
        );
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
        id: idMap.get(node.id)!,
        selected: !clipboard.current?.groupName,
        position: { x: node.position.x + offset, y: node.position.y + offset },
      };
    });
    const pastedEdges = clipboard.current.edges.map((edge) => {
      const copy = clone(edge);
      if (copy.data) delete copy.data.templateAddedToGroup;
      return {
        ...copy,
        id: `edge-${crypto.randomUUID()}`,
        source: idMap.get(edge.source)!,
        target: idMap.get(edge.target)!,
        selected: false,
      };
    });
    const group = clipboard.current.groupName
      ? {
          id: crypto.randomUUID(),
          name: clipboard.current.groupName,
          templateId: clipboard.current.templateId,
          nodeIds: pastedNodes.map((node) => node.id),
          edgeIds: pastedEdges.map((edge) => edge.id),
        }
      : undefined;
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
  }, [
    mayWrite,
    ready,
    localTemplates,
    doAction,
    templateTest,
    templateAccess.unlocked,
    language,
  ]);

  const onNodeDragStart = useCallback(
    (_event: MouseEvent | TouchEvent, node: WorkflowNode) => {
      stopCapture();
      if (node.type === "stickyNote") {
        setMeasurementGestureId(node.id);
      }
    },
    [stopCapture],
  );
  const onNodeDragStop = useCallback(() => {
    rawDragPositions.current = null;
    setMeasurementGestureId(undefined);
    stopCapture();
  }, [stopCapture]);

  // 使用 React Flow 畫布根元素範圍，避免攔截其他頁面/表單快捷鍵。
  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (
        event.defaultPrevented ||
        event.nativeEvent.isComposing ||
        event.keyCode === 229 ||
        isTypingTarget(event.target)
      )
        return;
      if (!persistenceReady && !templateTest) return;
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
      if (
        !mayWrite() &&
        (modifier
          ? ["v", "x", "y", "z"].includes(key)
          : ["delete", "backspace"].includes(key))
      ) {
        event.preventDefault();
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
      mayWrite,
      persistenceReady,
      templateTest,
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
    setRetainedAnnotation(undefined);
    setPlacementTemplate(undefined);
    setPlacementPoint(undefined);
    setSelectedGroupId(undefined);
    setClosingStyle(undefined);
    setDraftKind(undefined);
    setAnnotationId(null);
    setEdgePanelId(null);
    setToolPanel((current) =>
      (current === undefined ? defaultToolPanel : current) === panel
        ? null
        : panel,
    );
  }

  function selectTemplate(template: BoardTemplate) {
    if (!mayWrite()) return;
    if (!localTemplates) return;
    if (readOnlyBoard) return;
    if (
      !templateTest &&
      paidTemplate(template.id) &&
      !templateAccess.unlocked.includes(template.id)
    ) {
      setUnlockTemplateId(template.id);
      return;
    }
    clearSelection();
    setToolMode("select");
    setPlacementTemplate(template);
    placementPointer.current = null;
    setPlacementPoint(undefined);
    setCanvasError("");
  }

  const placing = Boolean(
    localTemplates && placementTemplate && toolPanel === "templates",
  );
  const measurement =
    (ready || localTemplates) &&
    toolMode === "select" &&
    !placing &&
    !selectedGroup &&
    !editingAnnotationId &&
    !edges.some((edge) => edge.selected)
      ? alignmentGuideMembers(nodes, measurementGestureId)
      : undefined;
  const canvasNodes = useMemo(
    () =>
      nodes.map((node) => {
        const id = nodeTemplateId(node, groups);
        const lockedImport =
          !templateTest &&
          node.data.templateAccess?.origin === "imported" &&
          paidTemplate(id) &&
          !templateAccess.unlocked.includes(id!);
        const measured = displaySizes.get(node.id) ?? node.measured;
        if (placing || lockedImport || !canEditBoard) {
          return {
            ...node,
            measured,
            draggable: false,
            connectable: false,
            className: `${node.className ?? ""} nopan`,
          };
        }
        return !node.measured && measured ? { ...node, measured } : node;
      }),
    [
      nodes,
      placing,
      groups,
      templateTest,
      templateAccess.unlocked,
      canEditBoard,
      displaySizes,
    ],
  );

  function placeTemplate(event: ReactMouseEvent<HTMLDivElement>) {
    if (!mayWrite()) return;
    if (
      !placing ||
      !placementTemplate ||
      !flowRef.current ||
      !isPlacementSurface(event.target)
    )
      return;
    event.stopPropagation();
    if (readOnlyBoard) return;
    if (
      !templateTest &&
      paidTemplate(placementTemplate.id) &&
      !templateAccess.unlocked.includes(placementTemplate.id)
    ) {
      setUnlockTemplateId(placementTemplate.id);
      return;
    }
    try {
      const point = flowRef.current.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      const instance = instantiateTemplate(templatePreview(placementTemplate, language), point);
      doAction({
        nodes: [
          ...nodesRef.current,
          ...ungroupTemplateNodes(instance.group, instance.nodes),
        ],
        edges: [...edgesRef.current, ...instance.edges],
      });
      setPlacementTemplate(undefined);
      setPlacementPoint(undefined);
      setToolPanel(null);
      setToolMode("select");
      if (placementTemplate.id === "journey-map")
        setJourneyFitBounds({
          x: point.x - placementTemplate.width / 2,
          y: point.y - placementTemplate.height / 2,
          width: placementTemplate.width,
          height: placementTemplate.height,
        });
    } catch (error) {
      setCanvasError(
        error instanceof Error
          ? error.message
          : t(language, "placeTemplateFailed"),
      );
    }
  }

  useEffect(() => {
    if (!journeyFitBounds) return;
    // Wait for the template sidebar to close and the canvas to receive its full width.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const canvas = editorRef.current,
          flow = flowRef.current;
        if (canvas && flow) {
          const rect = canvas.getBoundingClientRect();
          const overlays = canvas.querySelectorAll(
            ".editor-dock, .editor-durability-status, .react-flow__minimap",
          );
          let bottom = rect.bottom - 24;
          let right = rect.right - 40;
          const toolbarOnSide =
            canvas
              .querySelector(".editor-dock")
              ?.getAttribute("data-position") === "side";
          overlays.forEach((element) => {
            const box = element.getBoundingClientRect();
            if (box.height) {
              // Storage status can appear after the first save and wrap on narrow screens.
              if (element.matches(".editor-dock") && toolbarOnSide)
                right = Math.min(right, box.left - 24);
              else {
                const clearance = element.matches(".editor-dock") ? 96 : 24;
                bottom = Math.min(bottom, box.top - clearance);
              }
            }
          });
          const availableHeight = Math.max(1, bottom - rect.top - 24);
          const availableWidth = Math.max(1, right - rect.left - 40);
          const centerX = toolbarOnSide
            ? (right - rect.left) / 2
            : rect.width / 2;
          const zoom = Math.max(
            0.05,
            Math.min(
              1,
              availableWidth / journeyFitBounds.width,
              availableHeight / journeyFitBounds.height,
            ),
          );
          void flow.setViewport({
            zoom,
            x:
              centerX -
              (journeyFitBounds.x + journeyFitBounds.width / 2) * zoom,
            y:
              24 +
              availableHeight / 2 -
              (journeyFitBounds.y + journeyFitBounds.height / 2) * zoom,
          });
        }
        setJourneyFitBounds(undefined);
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [journeyFitBounds]);

  function selectGroup(group: TemplateGroup, nodeId?: string) {
    setRetainedAnnotation(undefined);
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
    if (!mayWrite()) return;
    if (!localTemplates) return;
    const next = ungroupTemplateNodes(group, nodesRef.current);
    doAction({
      nodes: next,
      edges: edgesRef.current,
      groups: groupsRef.current.filter((item) => item.id !== group.id),
    });
    setSelectedGroupId(undefined);
  }

  function appendTemplateObjects(
    newNodes: WorkflowNode[],
    newEdges: WorkflowEdge[],
    group?: TemplateGroup,
    updatedMembers?: WorkflowNode[],
    removedEdges: string[] = [],
    editNode = newNodes[0],
    updatedEdges?: WorkflowEdge[],
  ) {
    if (!mayWrite()) return;
    if (!editNode) return;
    if (readOnlyBoard) return;
    const templateId =
      nodeTemplateId(editNode, group ? [group] : groupsRef.current) ??
      nodeTemplateId(updatedMembers?.[0], groupsRef.current);
    if (
      !templateTest &&
      paidTemplate(templateId) &&
      !templateAccess.unlocked.includes(templateId!)
    ) {
      setUnlockTemplateId(templateId);
      setExpansionPreview(undefined);
      return;
    }
    newNodes = markTemplateGraph(
      { nodes: newNodes, edges: newEdges, groups: group ? [group] : [] },
      "created",
    ).nodes;
    const byId =
      updatedMembers && new Map(updatedMembers.map((node) => [node.id, node]));
    const removed = new Set(removedEdges);
    const relinked =
      updatedEdges && new Map(updatedEdges.map((edge) => [edge.id, edge]));
    editorRef.current?.focus({ preventScroll: true });
    doAction({
      nodes: [
        ...nodesRef.current.map((node) => {
          const current = byId?.get(node.id) ?? node;
          return current.selected ? { ...current, selected: false } : current;
        }),
        ...newNodes.map((node) =>
          node.id === editNode.id && !group
            ? { ...node, selected: true }
            : node,
        ),
      ],
      edges: [
        ...edgesRef.current
          .filter((edge) => !removed.has(edge.id))
          .map((edge) => {
            const current = relinked?.get(edge.id) ?? edge;
            return current.selected ? { ...current, selected: false } : current;
          }),
        ...newEdges,
      ],
      ...(group && {
        groups: groupsRef.current.map((item) =>
          item.id !== group.id
            ? item
            : {
                ...item,
                templateId: group.templateId,
                nodeIds: [...item.nodeIds, ...newNodes.map((node) => node.id)],
                edgeIds: [
                  ...item.edgeIds.filter((id) => !removed.has(id)),
                  ...newEdges.map((edge) => edge.id),
                ],
              },
        ),
      }),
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
    const size = annotationNodeSize(editNode);
    const center = {
      x: editNode.position.x + size.width / 2,
      y: editNode.position.y + size.height / 2,
    };
    if (flow && rect) {
      const screen = flow.flowToScreenPosition(center);
      if (
        screen.x < rect.left ||
        screen.x > rect.right ||
        screen.y < rect.top ||
        screen.y > rect.bottom
      ) {
        void flow.setCenter(center.x, center.y, { zoom: flow.getZoom() });
      }
    }
  }

  function expansionLayout(id: string) {
    const node = nodesRef.current.find((item) => item.id === id);
    if (!node) return;
    const group = groupsRef.current.find((item) => item.nodeIds.includes(id));
    const individualLayout = node.data.templateLayout;
    if (!group && !individualLayout) return;
    const members = group
      ? nodesRef.current.filter((item) => group.nodeIds.includes(item.id))
      : nodesRef.current.filter(
          (item) =>
            item.data.templateLayout?.id === individualLayout?.id &&
            !item.data.templateGrouped,
        );
    const memberIds = new Set(members.map((item) => item.id));
    const kind = group
      ? groupTemplateId(group, members)
      : individualLayout?.kind;
    const journey = group
      ? resolveJourneyNodes(group, members)
      : kind === "journey-map"
        ? members
        : undefined;
    const links = edgesRef.current.filter((edge) => {
      if (group) return group.edgeIds.includes(edge.id);
      if (!memberIds.has(edge.source) || !memberIds.has(edge.target))
        return false;
      return (
        kind !== "org-chart" ||
        (edge.sourceHandle === templateHandleId("source", "bottom") &&
          edge.targetHandle === templateHandleId("target", "top"))
      );
    });
    return { group, members, kind, journey, links };
  }

  function connectedObjectPlan(
    nodeId: string,
    side: Side,
  ): ExpansionPlan | undefined {
    const node = nodesRef.current.find((item) => item.id === nodeId);
    if (node && ready && isGeneralExpandableAnnotation(node)) {
      const next = extendGeneralAnnotation(node, side, nodesRef.current);
      return next && [[next.node], next.edge ? [next.edge] : []];
    }
    if (!node?.data.templateGeometry) return;
    const layout = expansionLayout(nodeId);
    const group = layout?.group;
    if (layout?.kind === "org-chart") {
      const next = extendOrganization(
        group?.id,
        layout.members,
        layout.links,
        nodeId,
        side,
      );
      return (
        next && [
          [next.added],
          [next.edge],
          group && { ...group, templateId: layout.kind },
          next.members,
        ]
      );
    }
    if (layout?.kind === "learning-map") {
      const members = group
        ? learningNodesFor(group, layout.members)
        : layout.members;
      const next = extendLearningMap(
        group?.id,
        members,
        layout.links,
        nodeId,
        side,
      );
      return (
        next && [
          next.added,
          next.edges,
          group && { ...group, templateId: layout.kind },
          next.members,
          next.removed,
        ]
      );
    }
    if (layout?.kind === "mind-map") {
      const next = extendMindMapBranch(
        nodeId,
        side,
        layout.members,
        layout.links,
        group?.id,
      );
      return (
        next && [
          [next.added],
          [next.edge],
          group && { ...group, templateId: layout.kind },
          next.members,
          [],
          next.added,
          next.updatedEdges,
        ]
      );
    }
    if (layout?.kind === "timeline") {
      const next = extendTimeline(
        layout.members,
        layout.links,
        nodeId,
        side,
        group?.id,
      );
      return (
        next && [
          next.added,
          next.edges,
          group && { ...group, templateId: layout.kind },
          next.members,
          next.removed,
          next.focus,
        ]
      );
    }
    if (
      !node.data.journeyCell &&
      !openTemplateSides(node, edgesRef.current).includes(side)
    )
      return;
    const reference =
      edgesRef.current.find(
        (edge) => edge.source === nodeId || edge.target === nodeId,
      ) ?? edgesRef.current.find((edge) => group?.edgeIds.includes(edge.id));
    const added = extendTemplateNode(
      node,
      side,
      nodesRef.current,
      group?.id,
      reference,
    );
    return [added.nodes, node.data.journeyCell ? [] : added.edges, group];
  }

  function addConnectedObject(nodeId: string, side: Side) {
    if (!mayWrite()) return;
    const plan = connectedObjectPlan(nodeId, side);
    if (plan) appendTemplateObjects(...plan);
  }

  function journeyBandPlan(
    nodeId: string,
    side: Side,
  ): ExpansionPlan | undefined {
    const layout = expansionLayout(nodeId);
    if (!layout?.journey?.length) return;
    const next = extendJourneyGrid(
      layout.journey,
      nodeId,
      side,
      layout.group?.id,
    );
    return (
      next && [
        next.added,
        [],
        layout.group && { ...layout.group, templateId: "journey-map" },
        next.members,
        [],
        next.heading,
      ]
    );
  }

  function flowObjectPlan(
    kind: FlowObjectType,
    location: FlowAddLocation,
  ): ExpansionPlan | undefined {
    const selectedEdge =
      "edgeId" in location
        ? edgesRef.current.find((edge) => edge.id === location.edgeId)
        : undefined;
    const id = "nodeId" in location ? location.nodeId : selectedEdge?.source;
    const layout = id && expansionLayout(id);
    if (!layout || layout.kind !== "flowchart") {
      return;
    }
    const next = addFlowObject(
      kind,
      location,
      nodesRef.current,
      layout.links,
      layout.group?.id,
    );
    return (
      next && [
        [next.node],
        next.edges,
        layout.group && { ...layout.group, templateId: layout.kind },
        next.members,
        next.removed,
        next.node,
        next.updatedEdges,
      ]
    );
  }

  function chooseFlowObject(kind: FlowObjectType) {
    if (!mayWrite()) return;
    if (!flowMenu) return;
    const plan =
      cachedExpansionPlan(`flow-${kind}`) ??
      flowObjectPlan(kind, flowMenu.location);
    if (!plan) {
      setCanvasError(t(language, "noNearbySpaceForWorkflowObject"));
      return;
    }
    setCanvasError("");
    setFlowMenu(undefined);
    setSelectedExpansionEdge(undefined);
    setExpansionPreview(undefined);
    appendTemplateObjects(...plan);
  }

  function openFlowMenu(location: FlowAddLocation, point: ExpansionPoint) {
    if (!mayWrite()) return;
    setExpansionPreview(undefined);
    const flow = flowRef.current;
    const rect = editorRef.current?.getBoundingClientRect();
    if (flow && rect) {
      const screen = flow.flowToScreenPosition(point);
      point = flow.screenToFlowPosition(
        {
          x: Math.max(rect.left + 8, Math.min(screen.x + 34, rect.right - 176)),
          y: Math.max(rect.top + 8, Math.min(screen.y + 12, rect.bottom - 185)),
        },
        { snapToGrid: false },
      );
    }
    setFlowMenu({ location, point });
  }

  function applyExpansionHover(target?: ExpansionHover) {
    if (!mayWrite()) return;
    activeExpansion.current = target;
    setExpansionHover((previous) =>
      target && sameExpansion(previous, target) && !target.point
        ? previous
        : target,
    );
  }

  function reconcileExpansionHover() {
    if (!mayWrite()) return;
    const current = activeExpansion.current;
    if (
      focusedExpansion.current &&
      ![...expansionButtons.values()].some((button) =>
        sameExpansion(focusedExpansion.current, button.hover),
      )
    )
      focusedExpansion.current = undefined;
    const candidate = focusedExpansion.current ?? pointerExpansion.current;
    if (
      !current ||
      sameExpansion(current, candidate) ||
      withinExpansionArea(current, expansionPointer.current)
    ) {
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

  function enterExpansion(
    target: ExpansionHover,
    event: { clientX: number; clientY: number },
  ) {
    if (!mayWrite() || yellowConnecting) return;
    pointerExpansion.current = target;
    expansionPointer.current = { x: event.clientX, y: event.clientY };
    reconcileExpansionHover();
  }

  function leaveExpansion(
    target: ExpansionHover,
    event: { clientX: number; clientY: number },
  ) {
    if (!mayWrite()) return;
    if (sameExpansion(pointerExpansion.current, target))
      pointerExpansion.current = undefined;
    expansionPointer.current = { x: event.clientX, y: event.clientY };
    reconcileExpansionHover();
  }

  function focusExpansion(target?: ExpansionHover) {
    if (!mayWrite() || yellowConnecting) return;
    focusedExpansion.current = target;
    if (target) {
      if (expansionTimer.current !== null) clearTimeout(expansionTimer.current);
      expansionTimer.current = null;
      applyExpansionHover(target);
    } else {
      reconcileExpansionHover();
    }
  }

  function edgeExpansionTarget(
    edge: WorkflowEdge,
    target: Element,
  ): ExpansionHover {
    const path = target.querySelector<SVGPathElement>(".react-flow__edge-path");
    const point = path?.getPointAtLength(
      path.getTotalLength() * (edge.label ? 0.28 : 0.5),
    );
    return {
      kind: "edge",
      id: edge.id,
      point: point && { x: point.x, y: point.y },
    };
  }

  function cachedExpansionPlan(id: string) {
    return expansionPreview?.id === id &&
      expansionPreview.nodes === nodesRef.current &&
      expansionPreview.edges === edgesRef.current &&
      expansionPreview.groups === groupsRef.current
      ? expansionPreview.plan
      : undefined;
  }
  function previewExpansion(
    id: string,
    calculate: () => ExpansionPlan | undefined,
  ) {
    if (!mayWrite() || yellowConnecting) return;
    if (cachedExpansionPlan(id)) return;
    const plan = calculate();
    setExpansionPreview(
      plan
        ? {
            id,
            plan,
            nodes: nodesRef.current,
            edges: edgesRef.current,
            groups: groupsRef.current,
          }
        : undefined,
    );
  }
  type ExpansionButton = {
    id: string;
    side: Side;
    anchor?: ExpansionPoint;
    x: number;
    y: number;
    label: string;
    add: () => void;
    preview: () => ExpansionPlan | undefined;
    commitPreview: boolean;
    hover: ExpansionHover;
  };
  const expansionButtons = new Map<string, ExpansionButton>();
  function addExpansionButton(
    node: WorkflowNode,
    side: Side,
    label: string,
    add: (point: ExpansionPoint) => void,
    hover: ExpansionHover = { kind: "node", id: node.id },
    preview = () => connectedObjectPlan(node.id, side),
    commitPreview = true,
  ) {
    const bounds = { ...node.position, ...annotationNodeSize(node) };
    const obstacles: ExpansionObstacle[] = [];
    if (
      !node.data.templateGrouped &&
      (node.connectable ?? ready) &&
      (!node.data.learningCell || node.data.learningCell.order === 0)
    ) {
      for (const port of node.data.learningCell
        ? (["left", "right"] as const)
        : templateSides) {
        obstacles.push({
          x:
            bounds.x +
            bounds.width * (port === "left" ? 0 : port === "right" ? 1 : 0.5),
          y:
            bounds.y +
            bounds.height * (port === "top" ? 0 : port === "bottom" ? 1 : 0.5),
          radius: 16 * templateZoom,
        });
      }
    }
    if (resizeBounds) {
      for (const direction of groupResizeDirections) {
        if (!selectedGroup && !multiSelectionId && direction.length === 1)
          continue;
        obstacles.push({
          x:
            resizeBounds.x +
            resizeBounds.width *
              (direction.includes("w") ? 0 : direction.includes("e") ? 1 : 0.5),
          y:
            resizeBounds.y +
            resizeBounds.height *
              (direction.includes("n") ? 0 : direction.includes("s") ? 1 : 0.5),
          radius: 7,
        });
      }
      if (selectedGroup) {
        const offset = groupTemplate === "org-chart" ? 48 / templateZoom : 27;
        obstacles.push({
          x: resizeBounds.x + resizeBounds.width / 2,
          y: resizeBounds.y - offset + 8,
          radius: 22 * templateZoom,
        });
      }
    }
    const point = expansionButtonPosition(
      bounds,
      side,
      templateZoom,
      obstacles,
    );
    const id = `${node.id}-${side}`;
    expansionButtons.set(id, {
      id,
      side,
      ...point,
      label,
      add: () => add(point),
      hover,
      preview,
      commitPreview,
    });
  }

  const timelineLayouts = new Map<string, WorkflowNode[]>();
  if (localTemplates && !placing && toolMode === "select") {
    for (const group of groups) {
      const members = nodes.filter((node) => group.nodeIds.includes(node.id));
      if (groupTemplateId(group, members) === "timeline")
        timelineLayouts.set(group.id, members);
    }
    for (const node of nodes) {
      const layout = node.data.templateLayout;
      if (layout?.kind !== "timeline" || node.data.templateGrouped) continue;
      const members = timelineLayouts.get(layout.id) ?? [];
      members.push(node);
      timelineLayouts.set(layout.id, members);
    }
  }
  const axisCaps = [...timelineLayouts.values()].flatMap((members) => {
    const markers = members
      .filter((node) => timelineRole(node) === "milestone")
      .sort((a, b) => a.position.x - b.position.x);
    return markers.length
      ? [
          { node: markers[0], side: "left" as const },
          { node: markers[markers.length - 1], side: "right" as const },
        ].map((cap) => {
          const { x, y, width, height } = templateGroupBounds([cap.node]);
          return {
            ...cap,
            x: x + (cap.side === "right" ? width : 0),
            y: y + height / 2,
            hover: { kind: "node", id: cap.node.id } as const,
          };
        })
      : [];
  });

  for (const cap of axisCaps) {
    if (
      sameExpansion(expansionHover, cap.hover) ||
      expansionNode?.id === cap.node.id
    ) {
      addExpansionButton(
        cap.node,
        cap.side,
        t(language, "editorAddTimelineStage"),
        () => addConnectedObject(cap.node.id, cap.side),
        cap.hover,
      );
    }
  }

  const hoverNode =
    expansionHover?.kind === "node"
      ? nodes.find((node) => node.id === expansionHover.id)
      : undefined;
  for (const node of new Set([expansionNode, hoverNode])) {
    if (node && isGeneralExpandableAnnotation(node)) {
      if (node === selectedGeneralAnnotation)
        for (const side of templateSides) {
          const kind =
            node.data.config?.kind === "shape"
              ? t(language, "editorShape")
              : node.data.config?.kind === "text"
                ? t(language, "text")
                : t(language, "editorNote");
          addExpansionButton(
            node,
            side,
            t(language, "editorAddMatchingKindSide", { side: t(language, templateSideLabels[side]), kind }),
            () => addConnectedObject(node.id, side),
          );
        }
      continue;
    }
    if (!node?.data.templateGeometry) continue;
    const layout = expansionLayout(node.id);
    if (layout?.journey) {
      const cell = layout.journey.find((item) => item.id === node.id)?.data
        .journeyCell;
      const options =
        cell?.row === -1
          ? (["left", "right"] as const)
          : cell?.column === -1
            ? (["top", "bottom"] as const)
            : [];
      for (const side of options) {
        addExpansionButton(
          node,
          side,
          cell?.row === -1 ? t(language, "editorAddColumnSide", { side: t(language, templateSideLabels[side]) }) : t(language, "editorAddRowSide", { side: t(language, templateSideLabels[side]) }),
          () => {
            const plan = journeyBandPlan(node.id, side);
            if (plan) appendTemplateObjects(...plan);
          },
          undefined,
          () => journeyBandPlan(node.id, side),
        );
      }
      continue;
    }
    if (layout?.kind === "timeline") {
      if (timelineRole(node) === "event") {
        const side = timelineEventSide(node, layout.links);
        addExpansionButton(node, side, t(language, "editorAddEventToThisStage"), () =>
          addConnectedObject(node.id, side),
        );
      }
      continue;
    }
    const repeatable = layout?.kind === "flowchart";
    const options =
      layout?.kind === "org-chart"
        ? organizationAddOptions(node.id, layout.links)
        : layout?.kind === "learning-map"
          ? learningAddOptions(node)
          : layout?.kind === "mind-map"
            ? mindMapAddOptions(layout.members, layout.links, node.id)
            : (node.data.journeyCell || repeatable
                ? templateSides
                : openTemplateSides(node, edges)
              ).map((side) => ({
                side,
                label:
                  layout?.kind === "flowchart"
                    ? t(language, "editorAddFlowchartObjectSide", { side: t(language, templateSideLabels[side]) })
                    : node.data.journeyCell ? t(language, "editorAddMatchingObjectSide", { side: t(language, templateSideLabels[side]) }) : t(language, "editorAddAndConnectMatchingObjectSide", { side: t(language, templateSideLabels[side]) }),
              }));
    for (const option of options) {
      const { side } = option;
      const label = "labelKey" in option ? t(language, option.labelKey) : option.label;
      addExpansionButton(
        node,
        side,
        label,
        (point) => {
          if (layout?.kind === "flowchart")
            openFlowMenu({ nodeId: node.id, side }, point);
          else addConnectedObject(node.id, side);
        },
        undefined,
        layout?.kind === "flowchart"
          ? () => flowObjectPlan("process", { nodeId: node.id, side })
          : () => connectedObjectPlan(node.id, side),
        layout?.kind !== "flowchart",
      );
    }
  }
  for (const target of [selectedExpansionEdge, expansionHover]) {
    if (target?.kind !== "edge") continue;
    const edge = edges.find((item) => item.id === target.id);
    const source = edge && nodes.find((node) => node.id === edge.source);
    const destination = edge && nodes.find((node) => node.id === edge.target);
    if (
      !edge ||
      !source?.data.templateGeometry ||
      !destination?.data.templateGeometry
    )
      continue;
    const layout = expansionLayout(source.id);
    if (!layout?.links.some((link) => link.id === edge.id)) continue;
    const timeline =
      layout.kind === "timeline" &&
      timelineRole(source) === "milestone" &&
      timelineRole(destination) === "milestone";
    if (!timeline && layout.kind !== "flowchart") continue;
    const a = templateGroupBounds([source]),
      b = templateGroupBounds([destination]);
    const leftNode = a.x <= b.x ? source : destination;
    const gapPoint = {
      x: (a.x + a.width / 2 + b.x + b.width / 2) / 2,
      y: (a.y + a.height / 2 + b.y + b.height / 2) / 2,
    };
    const point = timeline ? gapPoint : (target.point ?? gapPoint);
    const id = `edge-${edge.id}`;
    const side: Side = timeline
      ? "right"
      : b.x >= a.x + a.width
        ? "right"
        : b.x < a.x
          ? "left"
          : b.y >= a.y
            ? "bottom"
            : "top";
    expansionButtons.set(id, {
      id,
      side,
      ...point,
      hover: target,
      label: timeline ? t(language, "editorInsertAStageBetweenStages") : t(language, "editorInsertFlowchartObject"),
      preview: () =>
        timeline
          ? connectedObjectPlan(leftNode.id, "right")
          : flowObjectPlan("process", { edgeId: edge.id }),
      commitPreview: timeline,
      add: () => {
        if (timeline) addConnectedObject(leftNode.id, "right");
        else openFlowMenu({ edgeId: edge.id }, point);
      },
    });
  }

  // Plain zooming is handled by React Flow. Only the active overlay controls
  // need screen-sized handles and positions recalculated on each zoom step.
  const needsOverlayZoom = Boolean(
    measurement || resizeBounds || expansionButtons.size || axisCaps.length || expansionPreview || flowMenu,
  );
  function syncOverlayZoom(zoom: number) {
    setTemplateZoom(zoom);
    editorRef.current?.style.setProperty("--template-handle-scale", String(1 / zoom));
  }
  useLayoutEffect(() => {
    if (needsOverlayZoom && flowRef.current) syncOverlayZoom(flowRef.current.getZoom());
  }, [needsOverlayZoom]);

  function withinExpansionArea(target: ExpansionHover, point?: ExpansionPoint) {
    const flow = flowRef.current;
    if (!flow || !point) return false;
    const inBox = (a: ExpansionPoint, b: ExpansionPoint, pad = 0) =>
      point.x >= Math.min(a.x, b.x) - pad &&
      point.x <= Math.max(a.x, b.x) + pad &&
      point.y >= Math.min(a.y, b.y) - pad &&
      point.y <= Math.max(a.y, b.y) + pad;
    if (target.kind === "node") {
      const node = nodesRef.current.find((item) => item.id === target.id);
      const size = node && annotationNodeSize(node);
      if (
        node &&
        size &&
        inBox(
          flow.flowToScreenPosition(node.position),
          flow.flowToScreenPosition({
            x: node.position.x + size.width,
            y: node.position.y + size.height,
          }),
        )
      )
        return true;
    }
    return [...expansionButtons.values()].some((button) => {
      if (!sameExpansion(button.hover, target)) return false;
      const end = flow.flowToScreenPosition({ x: button.x, y: button.y });
      const start = button.anchor
        ? flow.flowToScreenPosition(button.anchor)
        : end;
      return inBox(start, end, expansionButtonRadius);
    });
  }

  function startTemplateGesture(
    event: ReactPointerEvent<HTMLButtonElement>,
    direction?: ResizeDirection,
  ) {
    if (!mayWrite()) return;
    if (
      !localTemplates ||
      multiSelectionId ||
      event.button !== 0 ||
      !flowRef.current ||
      !resizeTargetId ||
      !resizeBounds
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    editorRef.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    stopCapture();
    templateGesture.current = {
      targetId: resizeTargetId,
      isGroup: Boolean(selectedGroup),
      pointerId: event.pointerId,
      point: flowRef.current.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      }),
      nodes: resizeNode ? [resizeNode] : groupNodes,
      edges: groupEdges,
      direction,
      measurementPending: Boolean(
        direction && measurement?.target.id === resizeTargetId,
      ),
    };
  }

  function moveTemplateGesture(event: ReactPointerEvent<HTMLDivElement>) {
    if (!mayWrite()) return;
    const gesture = templateGesture.current;
    if (
      !localTemplates ||
      !gesture ||
      gesture.pointerId !== event.pointerId ||
      !flowRef.current
    )
      return;
    const point = flowRef.current.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });
    const delta = {
      x: point.x - gesture.point.x,
      y: point.y - gesture.point.y,
    };
    if (gesture.measurementPending && (delta.x !== 0 || delta.y !== 0)) {
      gesture.measurementPending = false;
      setMeasurementGestureId(gesture.targetId);
    }
    const groupResize = gesture.isGroup;
    const transformed = transformTemplateGroup(
      gesture.nodes,
      templateGroupBounds(gesture.nodes),
      delta,
      gesture.direction,
      groupResize || event.shiftKey,
      groupResize,
    );
    const byId = new Map(transformed.map((node) => [node.id, node]));
    const proportional = gesture.isGroup && gesture.direction?.length === 2;
    const scale =
      transformed[0].data.templateGeometry!.width /
      gesture.nodes[0].data.templateGeometry!.width;
    const labelStyles = new Map(
      proportional
        ? gesture.edges.map((edge) => {
            const originalSize = arrowFontSize(edge);
            return [
              edge.id,
              { ...edge.labelStyle, fontSize: originalSize * scale },
            ] as const;
          })
        : [],
    );
    updateGraph({
      nodes: nodesRef.current.map((node) => {
        const transformed = byId.get(node.id);
        if (
          !transformed ||
          Boolean(node.data.templateGrouped) !== gesture.isGroup
        )
          return node;
        if (!gesture.direction)
          return { ...node, position: transformed.position };
        const resized = resizeTemplateNode(
          node,
          transformed.data.templateGeometry!,
        );
        return {
          ...resized,
          position: transformed.position,
          ...(proportional && {
            data: {
              ...resized.data,
              config: {
                ...resized.data.config,
                fontSize: transformed.data.config?.fontSize,
              },
            },
          }),
        };
      }),
      edges: edgesRef.current.map((edge) => {
        const labelStyle = labelStyles.get(edge.id);
        return labelStyle
          ? {
              ...edge,
              labelStyle: { ...edge.labelStyle, fontSize: labelStyle.fontSize },
            }
          : edge;
      }),
    });
  }

  function finishTemplateGesture() {
    if (!templateGesture.current) return;
    templateGesture.current = null;
    setMeasurementGestureId(undefined);
    stopCapture();
  }

  async function toggleBoardLock() {
    if (unlocking.current) return;
    if (isBoardLocked && checkRole) {
      unlocking.current = true;
      const confirmed = await refreshRole();
      unlocking.current = false;
      if (!confirmed) {
        setCanvasError(t(language, "boardPermissionCheckFailedUnlock"));
        return;
      }
    }
    if (!isBoardLocked) {
      if (deletedDraft !== undefined) {
        window.alert(t(language, "copyOrCloseDeletedDraftFirst"));
        return;
      }
      if (importing.current) {
        window.alert(t(language, "waitForImportBeforeLocking"));
        return;
      }
      if (finishText.current && !finishText.current()) return;
      if (editingAnnotationId && !finishText.current) {
        window.alert(t(language, "finishTextEditingBeforeLocking"));
        return;
      }
      if (nodesRef.current.some((node) => node.dragging || node.resizing)) {
        window.alert(t(language, "finishDragResizeBeforeLocking"));
        return;
      }
      if (beforeGroupLock.current && !beforeGroupLock.current()) return;
      if (beforeStyleLock.current && !beforeStyleLock.current()) {
        window.alert(t(language, "applyLinkBeforeLocking"));
        return;
      }
      if (editingNode) {
        if (!liveNode || !mayWrite() || !beforeConfigLock.current?.()) {
          window.alert(t(language, "finishNodeExecutionBeforeLocking"));
          return;
        }
      }
      // Closing invalidates outstanding file reads. A submitted import must finish first.
      if (transferMode === "import") setTransferMode(null);
      previousTool.current = chosenTool;
      cancelConnection();
      finishTemplateGesture();
      rawDragPositions.current = null;
      setMeasurementGestureId(undefined);
      setPlacementTemplate(undefined);
      setPlacementPoint(undefined);
      placementPointer.current = null;
      setDraftKind(undefined);
      setTemplateEditRequest(undefined);
      clearTimeout(expansionTimer.current ?? undefined);
      expansionTimer.current = null;
      activeExpansion.current =
        pointerExpansion.current =
        focusedExpansion.current =
          undefined;
      setExpansionHover(undefined);
      setExpansionPreview(undefined);
      setSelectedExpansionEdge(undefined);
      setFlowMenu(undefined);
    } else {
      setToolMode(previousTool.current);
    }
    stopCapture();
    toggle();
  }
  const lockLabel = isBoardLocked ? t(language, "editorUnlockBoardEditing") : t(language, "editorLockBoardEditing");

  const lockButton = (
    <ControlButton
      type="button"
      data-board-lock=""
      title={lockLabel}
      onPointerDown={(event) => {
        if (finishText.current) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      aria-label={lockLabel}
      aria-pressed={isBoardLocked}
      onClick={toggleBoardLock}
    >
      {isBoardLocked ? <Lock /> : <LockOpen />}
    </ControlButton>
  );
  return (
    <CurrentCommentAvatar.Provider
      value={{
        authorId: commentAuthor.id,
        avatar: latestAvatar,
        boardId: mode === "server" ? workflowId : undefined,
        collaborators: collab.collaborators,
      }}
    >
      {demoConfirmation}
      <CommentDrafts.Provider value={commentConfirm.drafts}>
        <NodeExecutionStates.Provider value={canvasStates}>
          <StickyNoteActionsProvider actions={stickyActions}>
            <TemplateEditRequestContext.Provider value={templateEditRequest}>
              {pause && <AccessWarning issue={pause} retry={refreshRole} pending={hasTextDraft || collab.durability.dirty} />}
              <div
                className="workflow-editor-layout"
                inert={shield}
                style={shield ? { visibility: "hidden" } : undefined}
                onPointerDownCapture={(event) => {
                  if (
                    flowMenu &&
                    event.target instanceof Element &&
                    !event.target.closest(
                      ".template-flow-menu, .template-expand-button",
                    )
                  )
                    setFlowMenu(undefined);
                }}
                onKeyDownCapture={(event) => {
                  if (commentConfirm.confirmation) return;
                  if (expansionPreview && event.key === "Escape")
                    setExpansionPreview(undefined);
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
                  if (
                    placementTemplate &&
                    event.key === "Escape" &&
                    !isTypingTarget(event.target)
                  ) {
                    event.preventDefault();
                    event.stopPropagation();
                    setPlacementTemplate(undefined);
                    setPlacementPoint(undefined);
                    editorRef.current?.focus({ preventScroll: true });
                  }
                }}
              >
                {application && viewerProjection && <AccessDialog title="申請編輯權限" close={()=>setApplication(false)}>
                  <AccessApplication boardId={workflowId} viewer />
                </AccessDialog>}
                {change && <AccessDialog title={change.viewer?"你的權限已變更":"你已取得編輯權限"} close={()=>setChange(undefined)}>
                  <p>{change.viewer?"白板管理者已將你的權限從編輯者變更為檢視者。目前只能查看白板內容。":"請確認白板鎖定及連線狀態後再編輯。"}</p>
                  <p>{change.saved}</p>
                </AccessDialog>}
                {deletedDraft !== undefined && (
                  <aside className="editor-tool-panel" role="alert">
                    <p>{t(language, "deletedObjectDraftNotice")}</p>
                    <textarea
                      readOnly
                      aria-label={t(language, "deletedObjectDraft")}
                      value={deletedDraft}
                    />
                    <button
                      type="button"
                      onClick={() => setDeletedDraft(undefined)}
                    >
                      {t(language, "closeDraft")}
                    </button>
                  </aside>
                )}
                {!shield && workflowHeader &&
                  createPortal(
                    <>
                      {viewerProjection && checkRole && <button className="team-secondary" disabled={!!pause} onClick={()=>setApplication(true)}>唯讀 · 申請編輯權限</button>}
                      {demoRoom ? <button type="button" className="icon-control board-comment-overview-toggle"
                        aria-label={t(language, "demoRoomTools")} title={t(language, "demoRoomTools")}
                        disabled={!ready || !collab.connected} aria-expanded={roomTools} onClick={() => setRoomTools(open => !open)}>
                        <img src="/images/editor/comment.svg" width={24} height={24} alt="" />
                      </button> : (
                      <button
                        ref={commentOverviewButton}
                        type="button"
                        className="icon-control board-comment-overview-toggle"
                        aria-label={t(language, "boardComments")}
                        title={
                          isLocalDraft
                            ? t(language, "boardCommentsLocalTitle")
                            : t(language, "boardComments")
                        }
                        disabled={!canUseComments}
                        aria-expanded={Boolean(commentOverview)}
                        onClick={openOverview}
                      >
                        <img
                          src="/images/editor/comment.svg"
                          width={24}
                          height={24}
                          alt=""
                        />
                      </button>
                      )}
                      <EditorHeaderActions
                        connected={collab.connected}
                        ready={ready}
                        collaborators={collab.collaborators}
                        connectionStatus={collab.connectionStatus}
                        connectionError={collab.connectionError}
                        roomId={collab.roomId}
                        boardId={mode === "server" ? workflowId : undefined}
                        boardName={boardMetadata?.name ?? "白板"}
                        canManageSharing={
                          memberSession?.kind === "member" &&
                          canManageBoardSharing(authorizedMetadata?.accessRole)
                        }
                        localDraft={isLocalDraft && !demoRoom}
                        demoMode={demoMode}
                        demoRoom={demoRoom}
                      />
                      {automaticTrigger && useBoardSnapshotExecution && canExecute && memberSession?.kind === "member" &&
                        canManageBoardSharing(authorizedMetadata?.accessRole) && (
                        <TriggerControls key={workflowId + automaticTrigger.id} boardId={workflowId} apiBase={API_BASE}
                          node={automaticTrigger} getExecutionVersion={getExecutionVersion} />
                      )}
                      <RunHistoryMenu runs={sharedRuns} selected={sharedRun?.id}
                        nodeCount={executionGraph.nodes.length} onView={viewSharedRun} />
                      <button
                        type="button"
                        className="editor-invite editor-preview-button"
                        aria-haspopup="dialog"
                        disabled={!ready || !!editingAnnotationId}
                        onClick={openBoardPreview}
                      >
                        {t(language, "preview")}
                      </button>
                      {!executing && (run || previousRuns.length > 0) && !executionOpen && (
                        <button
                          type="button"
                          className="editor-run-history"
                          onClick={() => { setRoomTools(false); setSharedDetail(null); setFollowRunId(undefined); setExecutionOpen(true); }}
                        >
                          {t(language, sharedRuns.length ? "personalRunHistory" : "viewExecution")}
                        </button>
                      )}
                      {pollPaused && (
                        <button
                          type="button"
                          onClick={() => {
                            setPollPaused(false);
                            setPollAttempt((n) => n + 1);
                          }}
                        >
                          {t(language, "requeryExecution")}
                        </button>
                      )}
                      {runsPaused && !pause && (
                        <button type="button" className="team-secondary" onClick={retryRuns}>
                          {t(language, "boardCheckRuns")}
                        </button>
                      )}
                      <RunAction
                        runningHere={executing}
                        canStart={canExecute}
                        viewer={viewerProjection}
                        progress={inProgress}
                        latest={latestRun}
                        unavailable={executionDenied || runsPaused ? t(language, "runAccessLost")
                          : executionSuspended ? t(language, "runReconnecting")
                          : !useBoardSnapshotExecution ? undefined
                          : summaryStatus === "loading" ? t(language, "runLoading")
                          : summaryStatus === "retrying" ? t(language, "runRetrying")
                          : summaryStatus === "unavailable" ? t(language, "runExpired") : undefined}
                        onView={viewSharedRun}
                        onStart={() => void startWorkflow()}
                        onCancel={() => void cancelWorkflow()}
                      />
                    </>,
                    workflowHeader,
                  )}
                <div
                  className={`editor-wrap${placing ? " placing-template" : ""}${yellowConnecting ? " yellow-connecting" : ""}`}
                  ref={editorRef}
                  tabIndex={0}
                  onKeyDown={handleKeyDown}
                  onPointerDown={(event) => {
                    if (!isTypingTarget(event.target))
                      editorRef.current?.focus({ preventScroll: true });
                  }}
                  onClickCapture={placeTemplate}
                  onPointerMove={(event) => {
                    if (flowRef.current && collab.connected)
                      collab.publishCursor(
                        flowRef.current.screenToFlowPosition({
                          x: event.clientX,
                          y: event.clientY,
                        }),
                      );
                    if (!placing) {
                      if (activeExpansion.current) {
                        expansionPointer.current = {
                          x: event.clientX,
                          y: event.clientY,
                        };
                        reconcileExpansionHover();
                      }
                      return;
                    }
                    if (!flowRef.current) return;
                    placementPointer.current = isPlacementSurface(event.target)
                      ? { x: event.clientX, y: event.clientY }
                      : null;
                    setPlacementPoint(
                      placementPointer.current
                        ? flowRef.current.screenToFlowPosition(
                            placementPointer.current,
                          )
                        : undefined,
                    );
                  }}
                  onPointerLeave={() => {
                    setExpansionPreview(undefined);
                    collab.publishCursor(null);
                    pointerExpansion.current = undefined;
                    expansionPointer.current = undefined;
                    reconcileExpansionHover();
                    if (!placing) return;
                    placementPointer.current = null;
                    setPlacementPoint(undefined);
                  }}
                >
                  <ReactFlow<WorkflowNode, WorkflowEdge>
                    proOptions={{ hideAttribution: true }}
                    nodes={canvasNodes}
                    edges={run || sharedRun ? canvasEdges.map((edge) => {
                        if (
                          localTemplates &&
                          !executionGraph.edges.some(
                            (item) => item.id === edge.id,
                          )
                        )
                          return edge;
                        if (
                          !sharedRun && executionScope &&
                          (!executionScope.has(edge.source) ||
                            !executionScope.has(edge.target))
                        )
                          return edge;
                        const entries =
                          run?.nodeRuns.filter(
                            (n) =>
                              n.nodeId === edge.source &&
                              n.status === "success",
                          ) || [];
                        const sharedNode = sharedRun?.nodes.find(
                          (node) =>
                            node.nodeId === edge.source &&
                            node.status === "success",
                        );
                        const sharedEdge = sharedRun?.edges.some(
                          (saved) =>
                            saved.id === edge.id &&
                            saved.source === edge.source &&
                            saved.target === edge.target &&
                            saved.sourceHandle === edge.sourceHandle,
                        );
                        if (sharedRun && (!sharedNode || !sharedEdge))
                          return edge;
                        if (sharedNode && sharedEdge) {
                          const count =
                            sharedNode.outputCounts[
                              edge.sourceHandle || "main"
                            ] ?? 0;
                          return {
                            ...edge,
                            label: t(language, count === 1 ? "dataItemSingular" : "dataItemCount", { count }),
                            labelShowBg: true,
                            labelStyle: { fill: "#64748b", fontSize: 11 },
                            style: {
                              ...edge.style,
                              stroke: count ? "#16a34a" : "#9ca3af",
                            },
                          };
                        }
                        if (
                          !entries.length ||
                          staleNodeIds.has(edge.source) ||
                          staleNodeIds.has(edge.target) ||
                          !run?.snapshot?.edges.some(
                            (e) =>
                              e.id === edge.id &&
                              e.source === edge.source &&
                              e.target === edge.target &&
                              e.sourceHandle === edge.sourceHandle,
                          )
                        )
                          return edge;
                        const count = entries.reduce(
                          (sum, n) =>
                            sum +
                            (n.outputItemsByPort[edge.sourceHandle || "main"]
                              ?.length || 0),
                          0,
                        );
                        return {
                          ...edge,
                          label: t(language, entries.length > 1 ? count === 1 ? "dataItemTotalSingular" : "dataItemTotal" : count === 1 ? "dataItemSingular" : "dataItemCount", { count }),
                          labelShowBg: true,
                          labelStyle: { fill: "#64748b", fontSize: 11 },
                          style: {
                            ...edge.style,
                            stroke: count ? "#16a34a" : "#9ca3af",
                          },
                        };
                      }) : canvasEdges}
                    nodeTypes={nodeTypes}
                    edgeTypes={edgeTypes}
                    onInit={(instance) => {
                      flowRef.current = instance;
                      syncOverlayZoom(instance.getZoom());
                    }}
                    onNodesChange={onNodesChange}
                    onEdgesChange={onEdgesChange}
                    onConnect={onConnect}
                    isValidConnection={isValidConnection}
                    onConnectStart={() => {
                      connectionCancelled.current = false;
                    }}
                    connectionLineType={ConnectionLineType.SmoothStep}
                    onMove={(_, viewport) => {
                      if (needsOverlayZoom) syncOverlayZoom(viewport.zoom);
                      if (
                        placing &&
                        placementPointer.current &&
                        flowRef.current
                      ) {
                        setPlacementPoint(
                          flowRef.current.screenToFlowPosition(
                            placementPointer.current,
                          ),
                        );
                      }
                    }}
                    onPaneClick={(event) => {
                      if (readOnlyBoard) return;
                      const position = { x: event.clientX, y: event.clientY };
                      changeCommentTool(() => {
                        if (draftKind && flowRef.current)
                          addNode(
                            "stickyNote",
                            draftKind,
                            flowRef.current.screenToFlowPosition(position),
                          );
                        else {
                          clearSelection();
                          setAnnotationId(null);
                          setEdgePanelId(null);
                        }
                      });
                    }}
                    onNodeClick={(_, node) => {
                      if (node.type !== "stickyNote")
                        setRetainedAnnotation(undefined);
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
                      setAnnotationId(
                        node.type === "stickyNote" ? node.id : null,
                      );
                      if (node.type === "stickyNote") setToolPanel(null);
                    }}
                    onNodeMouseEnter={(event, node) => {
                      if (localTemplates && node.data.templateGeometry)
                        enterExpansion({ kind: "node", id: node.id }, event);
                    }}
                    onNodeMouseLeave={(event, node) => {
                      if (localTemplates && node.data.templateGeometry)
                        leaveExpansion({ kind: "node", id: node.id }, event);
                    }}
                    onEdgeMouseEnter={(event, edge) => {
                      if (!localTemplates) return;
                      const layout = expansionLayout(edge.source);
                      if (!layout?.links.some((link) => link.id === edge.id))
                        return;
                      const timeline =
                        layout.kind === "timeline" &&
                        layout.members.some(
                          (node) =>
                            node.id === edge.source &&
                            timelineRole(node) === "milestone",
                        ) &&
                        layout.members.some(
                          (node) =>
                            node.id === edge.target &&
                            timelineRole(node) === "milestone",
                        );
                      if (timeline || layout.kind === "flowchart")
                        enterExpansion(
                          edgeExpansionTarget(edge, event.currentTarget),
                          event,
                        );
                    }}
                    onEdgeMouseLeave={(event, edge) => {
                      if (localTemplates)
                        leaveExpansion({ kind: "edge", id: edge.id }, event);
                    }}
                    onEdgeClick={(event, edge) => {
                      setRetainedAnnotation(undefined);
                      const group = groups.find((item) =>
                        item.edgeIds.includes(edge.id),
                      );
                      if (group) {
                        selectGroup(group);
                        if (canEditBoard && localTemplates)
                          setSelectedExpansionEdge(
                            edgeExpansionTarget(edge, event.currentTarget),
                          );
                        return;
                      }
                      setSelectedGroupId(undefined);
                      setClosingStyle(undefined);
                      setDraftKind(undefined);
                      setEdgePanelId(edge.id);
                      setAnnotationId(null);
                      setToolPanel(null);
                      if (canEditBoard && localTemplates)
                        setSelectedExpansionEdge(
                          edgeExpansionTarget(edge, event.currentTarget),
                        );
                    }}
                    onNodeDoubleClick={(_, node) => {
                      if (viewerProjection && useBoardSnapshotExecution && node.type !== "stickyNote") {
                        if (executionSuspended || executionDenied) return;
                        // A selected batch can outlive the capped list of recent runs.
                        if (sharedDetail) setSharedDetail({ ...sharedDetail, nodeId: node.id });
                        else {
                          const target = inProgress ?? latestRun;
                          if (target) viewSharedRun(target, node.id);
                        }
                        return;
                      }
                      if (
                        ready &&
                        !readOnlyBoard &&
                        !templateTest &&
                        node.type !== "stickyNote"
                      ) {
                        openedNode.current = node;
                        setEditingNodeId(node.id);
                      }
                    }}
                    onNodeDragStart={onNodeDragStart}
                    onNodeDragStop={onNodeDragStop}
                    deleteKeyCode={null}
                    nodesDraggable={ready && !placing && canEditBoard}
                    nodesConnectable={ready && !placing && canEditBoard}
                    elementsSelectable={
                      (ready || localTemplates) && !placing && !readOnlyBoard
                    }
                    panOnDrag={toolMode === "pan" ? true : [1, 2]}
                    selectionOnDrag={
                      canEditBoard && toolMode === "select" && !placing
                    }
                    fitView
                    minZoom={0.05}
                    fitViewOptions={{
                      padding: {
                        top: "24px",
                        right:
                          typeof window !== "undefined" &&
                          window.matchMedia("(max-width: 1050px)").matches
                            ? (demoMode && toolbarPosition === "side" ? "94px" : "24px")
                            : "172px",
                        bottom: "24px",
                        left: "24px",
                      },
                    }}
                  >
                    <ConnectionKeyboardShortcuts
                      disabled={!canEditBoard}
                      onCancel={cancelConnection}
                    />
                    {collab.connected && ready && (
                      <ViewportPortal>
                        {collab.collaborators
                          .filter((person) => !person.isSelf && person.cursor)
                          .map((person) => (
                            <CollaboratorCursor
                              key={person.clientId}
                              x={person.cursor!.x}
                              y={person.cursor!.y}
                              name={person.name}
                              color={person.color || "#475569"}
                            />
                          ))}
                      </ViewportPortal>
                    )}
                    {canUseComments && (
                      <CommentMarkers
                        threads={threads}
                        selectedId={selectedCommentId}
                        draft={commentDraft}
                        onOpen={(thread) => openComment(thread)}
                      />
                    )}
                    {commentDraft && collab.commentStore && canUseComments && (
                      <CommentFloatingPanel
                        point={commentDraft.point}
                        canvas={editorRef}
                        overview={commentOverviewElement}
                        isOverviewVisible={Boolean(commentOverview)}
                        title={t(language, "addComment")}
                        actions={
                          <CommentIconButton
                            label={t(language, "closeAddComment")}
                            onClick={closeComment}
                          >
                            <X size={18} />
                          </CommentIconButton>
                        }
                      >
                        <div className="board-comment-composer-author">
                          <Avatar author={commentAuthor} />
                          <strong>{commentAuthor.name}</strong>
                        </div>
                        {isLocalDraft && (
                          <p role="status">
                            {t(language, "localCommentNotSaved")}
                          </p>
                        )}
                        <CommentComposer
                          label={t(language, "enterComment")}
                          submitLabel={t(language, "submitComment")}
                          onCancel={closeComment}
                          onSubmit={(body) => {
                            if (!collab.commentStore || !canUseComments)
                              return false;
                            const id = createComment(
                              collab.commentStore,
                              commentAuthor,
                              commentDraft.point,
                              body,
                            );
                            if (!id) return false;
                            setCommentPanel({ kind: "discussion", id });
                            return true;
                          }}
                        />
                      </CommentFloatingPanel>
                    )}
                    {visibleDiscussion &&
                      collab.commentStore &&
                      canUseComments && (
                        <CommentFloatingPanel
                          key={visibleDiscussion.id}
                          point={visibleDiscussion.point}
                          canvas={editorRef}
                          overview={commentOverviewElement}
                          isOverviewVisible={Boolean(commentOverview)}
                          title={t(language, "commentDiscussion")}
                          actions={
                            <>
                              {activeComment && commentRole !== "檢視者" && (
                                <CommentIconButton
                                  label={t(
                                    language,
                                    activeComment.resolved
                                      ? "reopenComment"
                                      : "markCommentResolved",
                                  )}
                                  onClick={() => {
                                    if (!collab.commentStore) return;
                                    resolveComment(
                                      collab.commentStore,
                                      activeComment.id,
                                      !activeComment.resolved,
                                    );
                                    setCommentPanel({
                                      kind: "discussion",
                                      id: activeComment.id,
                                    });
                                  }}
                                >
                                  {activeComment.resolved ? (
                                    <RotateCcw size={18} />
                                  ) : (
                                    <CheckCircle size={18} />
                                  )}
                                </CommentIconButton>
                              )}
                              <CommentIconButton
                                label={t(language, "closeCommentDiscussion")}
                                onClick={closeComment}
                              >
                                <X size={18} />
                              </CommentIconButton>
                            </>
                          }
                        >
                          {isLocalDraft && (
                            <p role="status">
                              {t(language, "localCommentNotSaved")}
                            </p>
                          )}
                          <CommentDiscussion
                            thread={visibleDiscussion}
                            unavailable={!activeComment}
                            store={collab.commentStore}
                            author={commentAuthor}
                            guard={commentConfirm.guard}
                            confirmDelete={commentConfirm.confirmDelete}
                          />
                        </CommentFloatingPanel>
                      )}
                    <Background gap={18} size={1} color="#dbdbe0" />
                    <Controls
                      className="editor-canvas-controls"
                      showInteractive={false}
                    >
                      {!editingNode && lockButton}
                    </Controls>
                    <MiniMap
                      zoomable
                      pannable
                      className="editor-canvas-minimap"
                    />
                    {measurement &&
                      (measurement.target.id === measurementGestureId ||
                        measurement.target.dragging ||
                        measurement.target.resizing) && (
                        <ViewportPortal>
                          <AlignmentGuideLines
                            targets={[measurement.target]}
                            neighbors={measurement.neighbors}
                            zoom={templateZoom}
                          />
                        </ViewportPortal>
                      )}
                    {placing && placementPoint && placementTemplate && (
                      <ViewportPortal>
                        <div
                          className="template-placement-preview"
                          style={{
                            left:
                              placementPoint.x - placementTemplate.width / 2,
                            top:
                              placementPoint.y - placementTemplate.height / 2,
                            width: placementTemplate.width,
                            height: placementTemplate.height,
                          }}
                        >
                          <TemplateThumbnail
                            template={templatePreview(placementTemplate, language)}
                            placement
                          />
                        </div>
                      </ViewportPortal>
                    )}
                    {resizeBounds && multiSelectionId && (
                      <ViewportPortal>
                        <SelectionResizeControls
                          nodes={multiResizeNodes}
                          edges={multiResizeEdges}
                          canvas={editorRef}
                          cancel={cancelSelectionResize}
                          enabled={
                            canEditBoard &&
                            toolMode === "select" &&
                            (ready || templateTest)
                          }
                          canStart={() => {
                            if (
                              !multiResizeNodes.every((node) =>
                                canEditAnnotation(node.id),
                              )
                            ) {
                              setCanvasError(
                                t(language, "selectionContainsUneditableItems"),
                              );
                              return false;
                            }
                            setCanvasError("");
                            return true;
                          }}
                          stopCapture={stopCapture}
                          onChange={resizeSelection}
                        />
                      </ViewportPortal>
                    )}
                    {selectedNodes.length > 1 &&
                      !multiSelectionId &&
                      !selectedGroup &&
                      canEditBoard && (
                        <p className="selection-resize-hint" role="status">
                          {t(language, "editorResizeSelectionError")}
                        </p>
                      )}
                    {resizeBounds && !multiSelectionId && (
                      <ViewportPortal>
                        <div
                          className="template-group-outline"
                          style={{
                            left: resizeBounds.x,
                            top: resizeBounds.y,
                            width: resizeBounds.width,
                            height: resizeBounds.height,
                          }}
                          onPointerMove={moveTemplateGesture}
                          onPointerUp={finishTemplateGesture}
                          onPointerCancel={finishTemplateGesture}
                          onLostPointerCapture={finishTemplateGesture}
                        >
                          {canEditBoard && selectedGroup && (
                            <button
                              className="template-group-move nodrag nopan"
                              type="button"
                              data-template={groupTemplate}
                              aria-label={t(language, "editorMoveGroup")}
                              title={t(language, "editorDragToMoveTheGroup")}
                              onPointerDown={(event) =>
                                startTemplateGesture(event)
                              }
                              onClick={(event) => event.stopPropagation()}
                            />
                          )}
                          {canEditBoard &&
                            groupResizeDirections
                              .filter(
                                (direction) =>
                                  selectedGroup ||
                                  multiSelectionId ||
                                  (resizeNode?.data.config?.kind !== "shape" &&
                                    direction.length === 2),
                              )
                              .map((direction) => (
                                <button
                                  className="template-group-handle nodrag nopan"
                                  type="button"
                                  key={direction}
                                  data-direction={direction}
                                  aria-label={t(language, "editorResizeKindDirection", { kind: selectedGroup ? t(language, "editorGroup") : multiSelectionId ? t(language, "editorSelection") : resizeNode?.data.config?.kind === "shape" ? t(language, "shape") : t(language, "editorNote"), direction: t(language, resizeDirectionLabels[direction]) })}
                                  onPointerDown={(event) =>
                                    startTemplateGesture(event, direction)
                                  }
                                  onClick={(event) => event.stopPropagation()}
                                />
                              ))}
                        </div>
                      </ViewportPortal>
                    )}
                    {canEditBoard &&
                      !placing &&
                      !editingAnnotationId &&
                      (selectedGroup || selectedNodes.length <= 1) &&
                      toolMode === "select" &&
                      (axisCaps.length > 0 ||
                        expansionButtons.size > 0 ||
                        flowMenu) && (
                        <ViewportPortal>
                          {!yellowConnecting &&
                            expansionPreview &&
                            cachedExpansionPlan(expansionPreview.id) && (
                              <TemplateExpansionPreview
                                added={expansionPreview.plan[0]}
                                edges={expansionPreview.plan[1]}
                                members={expansionPreview.plan[3]}
                                current={nodes}
                                zoom={templateZoom}
                              />
                            )}
                          {axisCaps.map((cap) => (
                            <span
                              key={`${cap.hover.id}-${cap.side}`}
                              className="template-axis-hover nopan"
                              data-side={cap.side}
                              style={{ left: cap.x, top: cap.y }}
                              onPointerEnter={(event) =>
                                enterExpansion(cap.hover, event)
                              }
                              onPointerLeave={(event) =>
                                leaveExpansion(cap.hover, event)
                              }
                            />
                          ))}
                          {[...expansionButtons.values()].map((button) => (
                            <ExpansionConnectButton
                              type="button"
                              key={button.id}
                              className="template-expand-button nodrag nopan nokey"
                              style={{ left: button.x, top: button.y }}
                              aria-label={button.label}
                              title={button.label}
                              onPointerDown={(event) => event.stopPropagation()}
                              onCancelConnection={cancelConnection}
                              onDraggingChange={(dragging) => {
                                setYellowConnecting(dragging);
                                if (dragging) {
                                  setExpansionPreview(undefined);
                                  setFlowMenu(undefined);
                                  if (expansionTimer.current !== null)
                                    clearTimeout(expansionTimer.current);
                                  expansionTimer.current = null;
                                }
                              }}
                              getSourceHandle={() => {
                                if (
                                  !mayWrite() ||
                                  editingAnnotationId ||
                                  button.hover.kind !== "node"
                                )
                                  return;
                                const source = nodesRef.current.find(
                                  (node) => node.id === button.hover.id,
                                );
                                if (
                                  !source ||
                                  !source.selected ||
                                  nodesRef.current.filter(
                                    (node) => node.selected,
                                  ).length !== 1 ||
                                  !annotationPortEnabled(
                                    source,
                                    "source",
                                    button.side,
                                  ) ||
                                  !canEditAnnotation(source.id)
                                )
                                  return;
                                const handleId = annotationHandleId(
                                  source,
                                  "source",
                                  button.side,
                                );
                                return (
                                  editorRef.current?.querySelector<HTMLElement>(
                                    `[data-id="${CSS.escape(source.id)}"] .source.connectablestart.connectable[data-handleid="${CSS.escape(handleId)}"]`,
                                  ) ?? undefined
                                );
                              }}
                              data-side={button.side}
                              data-node-id={
                                button.hover.kind === "node"
                                  ? button.hover.id
                                  : undefined
                              }
                              data-expanded={Boolean(
                                cachedExpansionPlan(button.id),
                              )}
                              onPointerEnter={(event) => {
                                enterExpansion(button.hover, event);
                                previewExpansion(button.id, button.preview);
                              }}
                              onPointerLeave={(event) => {
                                leaveExpansion(button.hover, event);
                                if (
                                  !event.currentTarget.matches(":focus-visible")
                                )
                                  setExpansionPreview(undefined);
                              }}
                              onFocus={() => {
                                focusExpansion(button.hover);
                                previewExpansion(button.id, button.preview);
                              }}
                              onBlur={(event) => {
                                focusExpansion();
                                if (!event.currentTarget.matches(":hover"))
                                  setExpansionPreview(undefined);
                              }}
                              onClick={(event) => {
                                event.stopPropagation();
                                if (!mayWrite()) return;
                                const source = nodesRef.current.find(
                                  (node) =>
                                    node.id ===
                                    (button.hover.kind === "node"
                                      ? button.hover.id
                                      : edgesRef.current.find(
                                          (edge) => edge.id === button.hover.id,
                                        )?.source),
                                );
                                const id = nodeTemplateId(
                                  source,
                                  groupsRef.current,
                                );
                                if (readOnlyBoard) return;
                                if (
                                  !templateTest &&
                                  paidTemplate(id) &&
                                  !templateAccess.unlocked.includes(id!)
                                ) {
                                  setExpansionPreview(undefined);
                                  setUnlockTemplateId(id);
                                  return;
                                }
                                const plan =
                                  button.commitPreview &&
                                  (cachedExpansionPlan(button.id) ??
                                    button.preview());
                                setExpansionPreview(undefined);
                                if (plan) appendTemplateObjects(...plan);
                                else button.add();
                              }}
                            >
                              <svg
                                viewBox="0 0 16 16"
                                width="14"
                                height="14"
                                aria-hidden="true"
                                style={{
                                  transform: `rotate(${{ right: 0, bottom: 90, left: 180, top: 270 }[button.side]}deg)`,
                                }}
                              >
                                <path
                                  d="M3 8H13M8 3L13 8L8 13"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            </ExpansionConnectButton>
                          ))}
                          {flowMenu && (
                            <div
                              className="template-flow-menu nodrag nopan"
                              ref={flowMenuRef}
                              role="group"
                              aria-label={t(language, "selectWorkflowObject")}
                              style={{
                                left: flowMenu.point.x,
                                top: flowMenu.point.y,
                              }}
                              onPointerDown={(event) => event.stopPropagation()}
                              onClick={(event) => event.stopPropagation()}
                            >
                              {flowObjectTypes.map((item) => (
                                <button
                                  type="button"
                                  key={item.id}
                                  data-flow-type={item.id}
                                  onClick={() => chooseFlowObject(item.id)}
                                  onPointerEnter={() =>
                                    previewExpansion(`flow-${item.id}`, () =>
                                      flowObjectPlan(
                                        item.id,
                                        flowMenu.location,
                                      ),
                                    )
                                  }
                                  onFocus={() =>
                                    previewExpansion(`flow-${item.id}`, () =>
                                      flowObjectPlan(
                                        item.id,
                                        flowMenu.location,
                                      ),
                                    )
                                  }
                                  onPointerLeave={(event) => {
                                    if (
                                      !event.currentTarget.matches(
                                        ":focus-visible",
                                      )
                                    )
                                      setExpansionPreview(undefined);
                                  }}
                                  onBlur={(event) => {
                                    if (!event.currentTarget.matches(":hover"))
                                      setExpansionPreview(undefined);
                                  }}
                                >
                                  <span aria-hidden="true" />
                                  {t(language, item.labelKey)}
                                </button>
                              ))}
                            </div>
                          )}
                        </ViewportPortal>
                      )}
                    {selectedGroupNode?.data.templateGeometry && (
                      <ViewportPortal>
                        <div
                          className="template-active-object"
                          style={{
                            left: selectedGroupNode.position.x,
                            top: selectedGroupNode.position.y,
                            ...selectedGroupNode.data.templateGeometry,
                          }}
                        />
                      </ViewportPortal>
                    )}
                    {demoRoom && ready && collab.connected && (
                      <DemoRoomTools room={demoRoom} nodes={nodes} open={roomTools} webhookRevision={webhookRevision}
                        onOpen={setRoomTools} canRun={canExecute && !executing}
                        onShareRun={() => { setRoomTools(false); void startWorkflow(undefined, false, true); }}
                        onView={(shared) => {
                          setRoomTools(false);
                          setExecutionOpen(false);
                          setRoomResult(shared);
                        }} />
                    )}
                  </ReactFlow>
                  {!templateTest && editingNode && (
                    <DemoInputContext.Provider value={demoMode
                      ? { inputs: demoInputs, id: editingNode.id, canRun: canExecute && !executing, room: demoRoom }
                      : null}>
                    <NodeConfigEditor
                      key={
                        isBoardLocked
                          ? JSON.stringify([
                              editingNode.id,
                              editingNode.data.config,
                            ])
                          : editingNode.id
                      }
                      readOnly={!canEditBoard || !liveNode || !ready}
                      discordBoardId={canConfigureDiscord && ready && liveNode ? workflowId : undefined}
                      apiBase={API_BASE}
                      beforeLock={beforeConfigLock}
                      node={editingNode}
                      nodeRuns={
                        defaultViewerGroup?.nodeRuns.filter((n) => n.nodeId === editingNode.id) || []
                      }
                      allNodeRuns={defaultViewerGroup?.nodeRuns || []}
                      previewStep={previewValid ? previewStep : undefined}
                      onPreviewStep={setPreviewStep}
                      viewerRunGroups={viewerRunGroups}
                      defaultViewerGroupId={defaultViewerGroup?.id}
                      staleNodeIds={defaultViewerGroup?.staleNodeIds}
                      edges={edges.filter(
                        (edge) => !legacyEdgeIds.has(edge.id),
                      )}
                      nodeLabels={Object.fromEntries(
                        nodes.map((n) => {
                          const index = nodes
                            .filter((other) => other.type === n.type)
                            .findIndex((other) => other.id === n.id);
                          return [
                            n.id,
                            `${getNodeDefinition(n.type) ? getNodeTypeLabel(n.type, language) : n.data.label}${index > 0 ? ` ${index + 1}` : ""}`,
                          ];
                        }),
                      )}
                      workflowId={workflowId}
                      onChange={(changes, defaults) =>
                        updateNodeConfig(editingNode.id, changes, defaults)
                      }
                      onNodeLabelChange={(label) =>
                        updateNodeLabel(editingNode.id, label)
                      }
                      onPinnedDataChange={
                        canEditBoard && liveNode
                          ? (pinnedData) =>
                              updateNodePinnedData(editingNode.id, pinnedData)
                          : undefined
                      }
                      onClose={() => {
                        openedNode.current = null;
                        setEditingNodeId(null);
                      }}
                      onExecuteToHere={() => startWorkflow(editingNode.id)}
                      onExecuteStep={executeNodeStep}
                      executionAllowed={
                        canExecute && canEditBoard && Boolean(liveNode)
                      }
                      onCancelExecution={() => void cancelWorkflow()}
                      executionBusy={executing}
                      targetStatus={run?.status}
                      executionError={
                        run?.targetNodeId === editingNode.id ? runError || runMessage(language, run.errorCode, run.error) || "" : ""
                      }
                    />
                    </DemoInputContext.Provider>
                  )}
                  {demoRoom && !roomTools && roomResult && collab.connected && !executionOpen &&
                    (demoRoom.role !== "viewer" || demoRoom.permissions.allowViewerResults) &&
                    <ExecutionPanel key={roomResult.id} demoBoard run={localizeDemoRun(roomResult, language)} followRunId={roomResult.id}
                      previousRuns={[]} error="" active={false} staleNodeIds={new Set()} onClose={() => setRoomResult(null)} />}
                  {sharedDetail && useBoardSnapshotExecution && !executionDenied && !executionOpen && (
                    <SharedExecutionPanel
                      key={`${workflowId}:${sharedDetail.id}`}
                      recoveryKey={recoveryKey}
                      onAccessLost={recoverAccess}
                      base={API_BASE}
                      boardId={workflowId}
                      runId={sharedDetail.id}
                      nodeId={sharedDetail.nodeId}
                      follow={sharedDetail.follow}
                      paused={executionSuspended}
                      canCancel={canExecute}
                      onClose={() => setSharedDetail(null)}
                    />
                  )}
                  {executionOpen && !roomTools && (
                    <ExecutionPanel
                      demoBoard={demoMode}
                      onSample={demoMode && canExecute && supportsSample(nodes)
                        ? () => void startWorkflow(undefined, true) : undefined}
                      followRunId={followRunId}
                      run={run}
                      previousRuns={previousRuns}
                      error={runError}
                      pendingMessage={demoMode && startingRun ? t(language, "runLoading")
                        : executionSuspended ? t(language, "runReconnecting")
                        : !runError && (resumeId.current || (activeRunId && !run)) ? t(language, "runLoading") : undefined}
                      onClose={() => { setExecutionOpen(false); setFollowRunId(undefined); }}
                      onCancel={canExecute ? () => void cancelWorkflow() : undefined}
                      active={executing}
                      onRetry={pollPaused ? () => {
                        setPollPaused(false);
                        setPollAttempt(n => n + 1);
                      } : resumeId.current && runError ? () => {
                        setRunError("");
                        setRetryHistory(n => n + 1);
                      } : undefined}
                      staleNodeIds={staleNodeIds}
                      staleByRun={
                        new Map(
                          viewerRunGroups.map((group) => [
                            group.id,
                            group.staleNodeIds,
                          ]),
                        )
                      }
                    />
                  )}
                  {templateTest && (
                    <div className="template-test-connection" role="status">
                      {!collab.connected
                        ? t(language, "editorTemplateDisconnected", { room: collab.roomId })
                        : !ready
                          ? t(language, "editorTemplateLoading")
                          : t(language, "editorTemplateOnline", { count: collab.collaborators.length })}
                    </div>
                  )}
                  {canUseComments && commentPanel?.kind === "placing" && (
                    <button
                      type="button"
                      className="board-comment-placement"
                      aria-label="在白板選擇留言位置"
                      autoFocus
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={placeComment}
                    />
                  )}
                  {canUseComments && commentOverview && (
                    <CommentOverview
                      threads={threads}
                      selectedId={activeComment?.id}
                      anchor={commentOverviewButton}
                      canvas={editorRef}
                      panel={commentOverviewElement}
                      hasFloating={Boolean(commentDraft || visibleDiscussion)}
                      collapsed={commentOverview === "collapsed"}
                      onCollapse={() =>
                        setCommentOverview((value) =>
                          value === "collapsed" ? "expanded" : "collapsed",
                        )
                      }
                      onClose={() => setCommentOverview(undefined)}
                      onLocate={(thread) => openComment(thread, true)}
                    />
                  )}
                  {commentConfirm.confirmation && (
                    <CommentConfirm
                      kind={commentConfirm.confirmation.kind}
                      onAccept={commentConfirm.accept}
                      onCancel={commentConfirm.cancel}
                    />
                  )}
                  <EditorToolbar
                    readOnly={!canEditBoard}
                    mode={toolMode}
                    onMode={(mode) =>
                      changeCommentTool(() => {
                        setRetainedAnnotation(undefined);
                        if (activeStyle) setClosingStyle(activeStyle);
                        setPlacementTemplate(undefined);
                        setPlacementPoint(undefined);
                        setSelectedGroupId(undefined);
                        setDraftKind(undefined);
                        setToolMode(mode);
                        setToolPanel(null);
                        setAnnotationId(null);
                        setEdgePanelId(null);
                      })
                    }
                    activeAnnotation={
                      activeStyle && (activeStyle.kind ?? "sticky")
                    }
                    onAnnotation={(kind) =>
                      mayWrite() &&
                      changeCommentTool(() => chooseAnnotation(kind))
                    }
                    commentMode={
                      commentPanel?.kind === "placing" ||
                      commentPanel?.kind === "draft"
                    }
                    onStartComment={demoRoom && collab.connected ? () => setRoomTools(true) : canUseComments ? startComment : undefined}
                    panelOpen={toolPanel === "nodes"}
                    onTogglePanel={() =>
                      changeCommentTool(() => toggleToolPanel("nodes"))
                    }
                    templatePanelOpen={toolPanel === "templates"}
                    onToggleTemplatePanel={
                      localTemplates
                        ? () =>
                            changeCommentTool(() =>
                              toggleToolPanel("templates"),
                            )
                        : undefined
                    }
                    onImport={
                      (boardAccess === "local" ||
                        boardAccess === "authorized") &&
                      canEditBoard
                        ? () =>
                            changeCommentTool(() => {
                              if (mayWrite()) setTransferMode("import");
                            })
                        : undefined
                    }
                    onExport={
                      (boardAccess === "local" && ready && !viewerProjection && canSaveDemo(demoRoom)) ||
                      serverExportAvailable
                        ? () =>
                            changeCommentTool(() => setTransferMode("export"))
                        : undefined
                    }
                  />
                </div>
                {transferMode &&
                  (transferMode === "export"
                    ? (boardAccess === "local" ? !viewerProjection && canSaveDemo(demoRoom) : serverExportAvailable)
                    : canEditBoard) &&
                  !templateTest &&
                  (boardAccess === "local" || boardAccess === "authorized") && (
                    <BoardTransferDialog
                      key={transferMode}
                      mode={transferMode}
                      mayImport={mayWrite}
                      submitting={importing}
                      boardName={boardMetadata?.name ?? "白板"}
                      settings={
                        boardMetadata
                          ? {
                              width: boardMetadata.width,
                              height: boardMetadata.height,
                              pixelRatio: boardMetadata.pixelRatio,
                            }
                          : undefined
                      }
                      graph={{ nodes, edges, groups }}
                      serverExportAvailable={serverExportAvailable}
                      serverImportAvailable={serverImportAvailable}
                      beforeDownload={demoRoom?.role === "editor"
                        ? () => requireDemoCopyPermission(demoRoom, manageDemo)
                        : undefined}
                      onExport={
                        serverExportAvailable
                          ? (includePinnedData) => {
                              if (!isDurablySaved()) {
                                requestConfirmation();
                                throw new BoardTransferError('transferSavePending');
                              }
                              return exportBoardJsonFromServer(
                                workflowId,
                                includePinnedData,
                              );
                            }
                          : undefined
                      }
                      onClose={() => setTransferMode(null)}
                      onImport={async (data: ParsedBoardImport) => {
                        if (!mayWrite()) throw new BoardTransferError('transferPermissionChanged');
                        if (serverImportAvailable) {
                          if (!isDurablySaved()) {
                            requestConfirmation();
                            throw new BoardTransferError('transferSavePending');
                          }
                          const document = exportBoardJson({
                            boardName: data.board.name,
                            settings: data.board.settings,
                            graph: data.graph,
                            includePinnedData: true,
                          });
                          const result = await importBoardJsonToServer(
                            targetProjectId ?? undefined,
                            document,
                          );
                          const id = result.boardId;
                          saveBoard({
                            id,
                            name: data.board.name,
                            owner: "self",
                            createdAt: Date.now(),
                            projectId: result.board?.project_id ?? undefined,
                            storage: "server",
                            isMine: true,
                            isDirectShare: false,
                            canMove: !result.board?.project_id,
                            ...data.board.settings,
                          });
                          try {
                            localStorage.setItem(
                              "overdrive:board-import-notice:" + id,
                              "transferImportServerComplete",
                            );
                          } catch {
                            /* confirmed server import is not undone by a failed notice */
                          }
                          setTransferMode(null);
                          navigate("/workflows/" + encodeURIComponent(id));
                          return;
                        }
                        if (
                          boardAccess !== "local" &&
                          authorizedMetadata?.accessRole !== "guest-editor"
                        )
                          throw new BoardTransferError('transferPermissionChanged');
                        if (
                          isLocalDraft && canSaveDemo(demoRoom) &&
                          !(await localPersistence.flush({
                            id: workflowId,
                            nodes: nodesRef.current,
                            edges: edgesRef.current,
                            groups: groupsRef.current,
                          }))
                        )
                          throw new BoardTransferError('transferSavePending');
                        if (!mayWrite()) throw new BoardTransferError('transferPermissionChanged');
                        const id =
                          (demoMode ? "demo-draft-" : "local-") +
                          crypto.randomUUID();
                        const importedGraph = remapImportedGraph(data.graph);
                        const imported = {
                          id,
                          nodes: importedGraph.nodes,
                          edges: importedGraph.edges,
                          groups: importedGraph.groups ?? [],
                        };
                        if (demoMode) {
                          await addLocalDocument(imported);
                          rememberDraft(id, data.board.name);
                          setTransferMode(null);
                          navigate(`/demo/drafts/${id}`);
                          return;
                        }
                        await createLocalBoard(
                          {
                            id,
                            name: data.board.name.slice(0, 116) + "（匯入）",
                            owner: "self",
                            storage: "local",
                            createdAt: Date.now(),
                            ...data.board.settings,
                          },
                          imported,
                          "transferImportLocalComplete",
                        );
                        setTransferMode(null);
                        navigate("/workflows/" + encodeURIComponent(id));
                      }}
                    />
                  )}
                {localImportNotice && (
                  <div className="board-import-local-notice" role="status">
                    {localImportNotice === 'transferImportServerComplete' || localImportNotice === '匯入完成：伺服器已建立新白板；新 Yjs 狀態已初始化。'
                      ? t(language, 'transferImportServerComplete')
                      : localImportNotice === 'transferImportLocalComplete' || localImportNotice === '匯入完成：目前為本機白板草稿；未寫入 MySQL，不與其他裝置同步。'
                        ? t(language, 'transferImportLocalComplete') : localImportNotice}
                    <button
                      type="button"
                      onClick={() => {
                        localStorage.removeItem(
                          "overdrive:board-import-notice:" + workflowId,
                        );
                        setLocalImportNotice("");
                      }}
                    >
                      {t(language, 'transferDismiss')}
                    </button>
                  </div>
                )}
                {legacyEdges.length > 0 && (
                  <div
                    className="editor-canvas-error editor-legacy-filter-warning"
                    role="alert"
                  >
                    <strong>
                      {t(language, "legacyWarning", { count: legacyEdges.length })}
                    </strong>
                    <div>
                      {t(language, "legacyHelp")}
                    </div>
                    <ul>
                      {legacyEdges.map((edge) => (
                        <li key={edge.id}>{t(language, "legacyEdge", { id: edge.id, source: edge.source, target: edge.target, handle: edge.sourceHandle ?? "" })}</li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      disabled={
                        !canEditBoard ||
                        !ready ||
                        boardAccess === "denied" ||
                        boardAccess === "loading" ||
                        templateTest ||
                        executing
                      }
                      onClick={removeLegacyFilterConnections}
                    >
                      {t(language, "legacyRemove")}
                    </button>
                  </div>
                )}
                {!templateTest && demoMode && isLocalDraft && (
                  <DemoBoardActions workflowId={workflowId} ready={ready && !hasTextDraft && (!demoRoom || collab.connected)}
                    canWrite={canEditBoard} busy={executing} textDraft={hasTextDraft} connected={collab.connected}
                    member={memberSession?.kind === "member" && memberSession.personal}
                    saved={localPersistence.status}
                    flush={async () => {
                      const source = {id: workflowId, nodes: nodesRef.current, edges: edgesRef.current, groups: groupsRef.current};
                      return canSaveDemo(demoRoom) && await localPersistence.flush(source) ? source : null;
                    }}
                    restore={() => {
                      if (!mayWrite()) return;
                      demoInputs.clear();
                      doAction(clone({ ...demoGraph, groups: [] }));
                    }}
                    onImport={() => setTransferMode("import")} onExport={() => setTransferMode("export")} />
                )}
                {!templateTest && isLocalDraft && ready && !demoMode && (
                  <div
                    className="editor-durability-status"
                    role="status"
                    data-saved={!hasTextDraft && localPersistence.status === "saved"}
                  >
                    {hasTextDraft
                      ? t(language, canEditBoard ? "editorTextDraft" : "editorReadOnlyDraft")
                      : localPersistence.status === "saved"
                        ? t(language, "editorLocalSaved")
                        : localPersistence.status === "error"
                          ? t(language, "editorLocalError")
                          : t(language, "editorLocalSaving")}
                    {!readOnlyBoard && (
                      <button type="button" onClick={save}>
                        {t(language, "editorSaveShortcut")}
                      </button>
                    )}
                    {memberSession?.kind === "member" &&
                      memberSession.personal && (
                        <button
                          type="button"
                          disabled={sharingBusy}
                          onClick={() => {
                            if (mayWrite()) void saveCopy("account");
                          }}
                        >
                          {t(language, "editorAccountCopy")}
                        </button>
                      )}
                  </div>
                )}
                {mode === "server" &&
                  !templateTest &&
                  boardAccess === "authorized" && (
                    <div
                      className="editor-durability-status"
                      role="status"
                      data-saved={!hasTextDraft && collab.durability.saved}
                    >
                      {hasTextDraft
                        ? t(language, canEditBoard ? "editorTextDraft" : "editorReadOnlyDraft")
                        : collab.durability.saved
                        ? t(language, "editorConfirmed", { revision: collab.durability.receipt?.moduleRevisions.workflow ?? 0 })
                        : !collab.connected
                          ? t(language, "editorDisconnected")
                          : !collab.durability.synced
                            ? t(language, "editorWaitingSync")
                            : t(language, "editorWaitingSave")}
                      {authorizedMetadata?.accessRole === "guest-editor" && (
                        <span>
                          {anonymousGuestEditor
                            ? t(language, "editorGuestLimited")
                            : t(language, "editorGuest")}
                        </span>
                      )}
                      {viewerProjection && <span>{t(language, "editorViewer")}</span>}
                      {!collab.durability.saved && (
                        <>
                          <button type="button" onClick={requestConfirmation}>
                            {t(language, "editorRecheck")}
                          </button>
                          {!viewerProjection && serverExportAvailable && (
                            <button type="button" onClick={downloadUnconfirmedBackup}>
                              {t(language, "editorBackup")}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                {demoRoom?.role === "owner" && boardAccess === "denied" && (
                  <button type="button" onClick={downloadUnconfirmedBackup}>
                    {t(language, "editorJsonBackup")}
                  </button>
                )}
                {ready && collab.connected && !previewOpen && !canvasError && !boardAccessError &&
                  !collab.snapshotError && boardAccess === "authorized" && memberSession?.kind === "member" &&
                  commentPrincipal && authorizedMetadata?.id === workflowId && (
                    <Onboarding key={commentPrincipal + workflowId} account={commentPrincipal} stage="editor"
                      editable={canEditBoard} n8n={authorizedMetadata.creationMode === "n8n"} />
                  )}
                {canvasError && (
                  <div className="editor-canvas-error" role="alert">
                    {canvasError}
                  </div>
                )}
                {boardAccessError && (
                  <div className="editor-canvas-error" role="alert">
                    {boardAccessError}
                  </div>
                )}
                {toolPanel === "nodes" && (
                  <EditorToolPanel
                    showDiscord={canConfigureDiscord || demoMode}
                    showDemoWebhook={demoMode}
                    showAutomaticTriggers={!demoMode && !templateTest &&
                      (mode === "local" || canManageBoardSharing(authorizedMetadata?.accessRole))}
                    ready={
                      ready &&
                      !templateTest &&
                      boardAccess !== "denied" &&
                      boardAccess !== "loading" &&
                      canEditBoard
                    }
                    onAdd={addNode}
                  />
                )}
                {localTemplates && toolPanel === "templates" && (
                  <aside
                    id="editor-template-catalog"
                    className="editor-tool-panel template-test-catalog"
                    aria-label={t(language, "template")}
                  >
                    <div className="editor-tool-heading">
                      <h2>{t(language, "template")}</h2>
                      <p>
                        {placementTemplate
                          ? t(language, "editorClickToPlaceOrPressEscToCancel")
                          : t(language, "editorTemplateChooseHint")}
                      </p>
                      <p>
                        {collab.connected && ready
                          ? t(language, "editorTemplateSyncHint")
                          : t(language, "editorTemplateOfflineHint")}
                      </p>
                    </div>
                    {!templateTest && templateAccess.status === "error" && (
                      <p className="template-access-status" role="alert">
                        {t(language, "editorCouldNotVerifyTemplateAccess")}
                        <button
                          type="button"
                          onClick={() => void templateAccess.refresh()}
                        >
                          {t(language, "editorRetry")}
                        </button>
                      </p>
                    )}
                    <TemplateCards
                      disabled={!canEditBoard}
                      selectedId={placementTemplate?.id}
                      onSelect={selectTemplate}
                      unlocked={
                        templateTest ? undefined : templateAccess.unlocked
                      }
                      checking={templateAccess.status === "loading"}
                    />
                  </aside>
                )}
                {selectedGroup && groupBounds && (
                  <TemplateGroupPanel
                    beforeLock={beforeGroupLock}
                    key={selectedGroup.id}
                    group={selectedGroup}
                    nodes={groupNodes}
                    edges={groupEdges}
                    readOnly={!canEditBoard}
                    onRename={(name, expected) => {
                      const current = groupsRef.current.find(
                        (group) => group.id === selectedGroup.id,
                      );
                      if (
                        !mayWrite() ||
                        !current ||
                        (current.name !== expected && current.name !== name)
                      )
                        return false;
                      if (current.name === name) return true;
                      doAction({
                        nodes: nodesRef.current,
                        edges: edgesRef.current,
                        groups: groupsRef.current.map((group) =>
                          group.id === selectedGroup.id
                            ? { ...group, name }
                            : group,
                        ),
                      });
                      return true;
                    }}
                    onUngroup={() => ungroup(selectedGroup)}
                  />
                )}
                {collab.snapshotError && (
                  <div className="editor-canvas-error" role="alert">
                    {t(language, "editorSnapshotError")}
                  </div>
                )}
                {(panelStyle || closingStyle) &&
                  !toolPanel &&
                  !selectedGroup && (
                    <div
                      className={`annotation-drawer${panelStyle ? "" : " closing"}`}
                      inert={!panelStyle}
                      onAnimationEnd={(event) => {
                        if (event.target === event.currentTarget && !panelStyle)
                          setClosingStyle(undefined);
                      }}
                    >
                      <AnnotationPanel
                        beforeLock={beforeStyleLock}
                        key={`${annotationId ?? "tool"}-${panelVersion}`}
                        style={(panelStyle ?? closingStyle)!}
                        readOnly={!canEditBoard}
                        disabled={!canEditBoard || !activeStyle}
                        stickyCreation={{
                          disabled: !canEditBoard || !ready,
                          getDropTarget: sidebarStickyDropTarget,
                          onCreate: createSidebarSticky,
                        }}
                        onChange={changeAnnotation}
                        onBack={closeStylePanel}
                      />
                      {!canEditBoard &&
                        sizeAnnotation &&
                        !sizeAnnotation.data.templateGeometry && (
                          <output aria-label={t(language, "editorObjectSize")}>
                            {Math.round(
                              sizeAnnotation.measured?.width ??
                                sizeAnnotation.width ??
                                0,
                            )}{" "}
                            ×{" "}
                            {Math.round(
                              sizeAnnotation.measured?.height ??
                                sizeAnnotation.height ??
                                0,
                            )}{" "}
                            px
                          </output>
                        )}
                      {panelStyle &&
                        !draftKind &&
                        sizeAnnotation?.data.templateGeometry && (
                          <fieldset
                            className="template-object-size"
                            key={sizeAnnotation.id}
                            disabled={!canEditBoard || !annotation}
                          >
                            <legend>{t(language, "editorObjectSizePx")}</legend>
                            {(["width", "height"] as const).map((axis) => {
                              const value = Number(
                                sizeAnnotation.data.templateGeometry![
                                  axis
                                ].toFixed(2),
                              );
                              return (
                                <label key={axis}>
                                  {axis === "width" ? t(language, "boardWidth") : t(language, "editorHeight")}
                                  <input
                                    type="number"
                                    min="24"
                                    step="any"
                                    key={value}
                                    defaultValue={value}
                                    onBlur={(event) => {
                                      if (
                                        event.currentTarget.validity.valid &&
                                        event.currentTarget.value
                                      ) {
                                        changeAnnotationSize(
                                          axis,
                                          event.currentTarget.valueAsNumber,
                                        );
                                      } else {
                                        event.currentTarget.value =
                                          String(value);
                                      }
                                    }}
                                    onKeyDown={(event) => {
                                      if (event.key === "Enter")
                                        event.currentTarget.blur();
                                    }}
                                  />
                                </label>
                              );
                            })}
                          </fieldset>
                        )}
                    </div>
                  )}
                {styledEdge && !toolPanel && !selectedGroup && (
                  <ArrowPanel
                    readOnly={!canEditBoard}
                    key={styledEdge.id + String(canEditBoard)}
                    edge={styledEdge}
                    onChange={changeEdge}
                    onBack={closeStylePanel}
                  />
                )}
              </div>
              {previewOpen && ready && (
                <TemplateEditRequestContext.Provider value={undefined}>
                  <BoardPreviewDialog
                    nodes={nodes}
                    edges={edges}
                    nodeTypes={nodeTypes}
                    edgeTypes={edgeTypes}
                    onClose={closeBoardPreview}
                  />
                </TemplateEditRequestContext.Provider>
              )}
            </TemplateEditRequestContext.Provider>
            {unlockTemplateId && (
              <TemplateUnlockDialog
                key={unlockTemplateId}
                templateId={unlockTemplateId}
                access={templateAccess}
                onClose={() => setUnlockTemplateId(undefined)}
              />
            )}
          </StickyNoteActionsProvider>
        </NodeExecutionStates.Provider>
      </CommentDrafts.Provider>
    </CurrentCommentAvatar.Provider>
  );
}
