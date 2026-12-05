import { fetchExecution, readExecutionJson } from "../api/executionApi";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { useOutletContext } from "react-router";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  type Connection,
  type NodeChangeset,
  type EdgeChangeset,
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
import "./editorChrome.css";
import "./httpRequestEditor.css";
import StickyNoteNode from "../nodes/StickyNoteNode";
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
} from "../types/workflow";
import { fetchWorkflowDocument, saveWorkflowDocument } from "../api/workflowApi";
import type { PinnedData } from "../../../../../../packages/shared/src/pinnedData.js";
import { validatePinnedData, validatePinnedDataCollection } from "../../../../../../packages/shared/src/pinnedData.js";

const edgeTypes = { overdrive: ArrowEdge };
const nodeTypes: NodeTypes = {
  ...Object.fromEntries(executableNodeKinds.map((kind) => [kind, WorkflowNodeCard])) as NodeTypes,
  stickyNote: StickyNoteNode,
};
const clone = <T,>(value: T): T => structuredClone(value);

function loadDocument(id: string): WorkflowDocument | undefined {
  try {
    const saved = localStorage.getItem(`overdrive:workflow:${id}`);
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

export default function WorkflowEditor({ workflowId }: { workflowId: string }) {
  const { workflowHeader } = useOutletContext<{
    workflowHeader: HTMLDivElement | null;
  }>();
  const [toolMode, setToolMode] = useState<"select" | "pan">("select");
  const [panelOpen, setPanelOpen] = useState(true);
  const [annotationId, setAnnotationId] = useState<string | null>(null);
  const [edgePanelId, setEdgePanelId] = useState<string | null>(null);
  const [draftKind, setDraftKind] = useState<AnnotationKind>();
  const [draftStyles, setDraftStyles] = useState<Partial<Record<AnnotationKind, AnnotationStyle>>>({});
  const [panelVersion, setPanelVersion] = useState(0);
  const [closingStyle, setClosingStyle] = useState<AnnotationStyle>();
  const localSaved = useMemo(() => loadDocument(workflowId), [workflowId]);
  const [remoteSaved, setRemoteSaved] = useState<WorkflowDocument | null>(null);
  const [persistenceReady, setPersistenceReady] = useState(false);
  useEffect(() => {
    setRemoteSaved(null);
    setPersistenceReady(false);
  }, [workflowId]);
  useEffect(() => {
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
  }, [workflowId]);
  const initialization = readWorkflowInitialization(workflowId);
  const saved = initialization === "empty" ? emptyGraph : remoteSaved ?? localSaved;
  const defaultGraph = workflowId === "demo" && !initialization ? demoGraph : emptyGraph;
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

  const applyRemote = useCallback(
    (graph: Graph) => {
      // 保留本機選取狀態，避免 A 選取節點會干擾 B 的選取。
      const selectedNodes = new Set(
        nodesRef.current.filter((n) => n.selected).map((n) => n.id),
      );
      const selectedEdges = new Set(
        edgesRef.current.filter((e) => e.selected).map((e) => e.id),
      );
      const nextNodes = graph.nodes.map((n) => ({
        ...n,
        selected: selectedNodes.has(n.id),
      }));
      const nextEdges = graph.edges.map((e) => ({
        ...e,
        selected: selectedEdges.has(e.id),
      }));
      nodesRef.current = nextNodes;
      edgesRef.current = nextEdges;
      setNodes(nextNodes);
      setEdges(nextEdges);
    },
    [setNodes, setEdges],
  );

  const collab = useCollaborativeWorkflow(
    workflowId,
    saved ?? defaultGraph,
    applyRemote,
    persistenceReady,
  );
  const { publish, stopCapture, undo, redo, ready } = collab;
  const clipboard = useRef<Graph | null>(null);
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
        ? changedExecutionNodes(run.snapshot, { nodes, edges })
        : new Set<string>(),
    [run?.snapshot, nodes, edges],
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
      const changed = changedExecutionNodes(entry.snapshot, { nodes, edges });
      for (const item of entry.nodeRuns.slice().reverse()) {
        if (states.has(item.nodeId)) continue;
        states.set(item.nodeId, { status: item.status, stale: changed.has(item.nodeId), count: entry.nodeRuns.filter(n => n.nodeId === item.nodeId).length });
      }
    }
    return states;
  }, [run, previousRuns, nodes, edges]);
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
    changedExecutionNodes(editingRun.snapshot, { nodes, edges }).has(
      editingNodeId,
    ),
  );

  const updateGraph = useCallback(
    (next: Graph) => {
      nodesRef.current = next.nodes;
      edgesRef.current = next.edges;
      setNodes(next.nodes);
      setEdges(next.edges);
      publish(next);
    },
    [setNodes, setEdges, publish],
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
      nodesRef.current = next;
      setNodes(next);
      stopCapture();
      publish({ nodes: next, edges: edgesRef.current });
      stopCapture();
      return config;
    },
    [ready, setNodes, publish, stopCapture],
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
      nodesRef.current = next;
      setNodes(next);
      stopCapture();
      publish({ nodes: next, edges: edgesRef.current });
      stopCapture();
    },
    [ready, setNodes, publish, stopCapture],
  );

  const startWorkflow = useCallback(
    async (targetNodeId?: string) => {
      if (executing) return;
      setStartingRun(true);
      setRunError("");
      try {
        const triggerDefinition = getTriggerDefinition();
        const triggers = nodesRef.current.filter((node) => isTriggerNode(node.type));
        if (!triggers.length) throw Error(triggerDefinition?.missingTriggerError ?? "請先新增觸發節點");
        if (triggers.length > 1)
          throw Error(triggerDefinition?.maxInstancesError ?? "請先修正重複的觸發節點。");
        const graph = {
          id: workflowId,
          nodes: nodesRef.current,
          edges: edgesRef.current,
        };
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
    [workflowId, executionSession, executing],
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
      if (!ready) return;

      const nextNodes = changes.applyTo(nodesRef.current);

      nodesRef.current = nextNodes;
      setNodes(nextNodes);

      publish({
        nodes: nextNodes,
        edges: edgesRef.current,
      });
    },
    [ready, setNodes, publish],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<WorkflowEdge>) => {
      if (!ready) return;

      const nextEdges = changes.applyTo(edgesRef.current);

      edgesRef.current = nextEdges;
      setEdges(nextEdges);

      publish({
        nodes: nodesRef.current,
        edges: nextEdges,
      });
    },
    [ready, setEdges, publish],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (
        !ready ||
        !connection.source ||
        !connection.target ||
        connection.source === connection.target
      )
        return;
      const source = nodesRef.current.find((n) => n.id === connection.source);
      const target = nodesRef.current.find((n) => n.id === connection.target);
      const sourceDefinition = getNodeDefinition(source?.type);
      const targetDefinition = getNodeDefinition(target?.type);
      if (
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
    [ready, doAction],
  );

  const addNode = useCallback(
    (type: WorkflowNodeKind, annotationKind: AnnotationKind = "sticky", at?: { x: number; y: number }) => {
      const canvas = editorRef.current;
      const flow = flowRef.current;
      if (!ready || !canvas || !flow) return;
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
            data: {
              config: { ...draftStyles[annotationKind], kind: annotationKind },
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
        setPanelOpen(false);
      }
    },
    [ready, doAction, draftStyles],
  );

  const annotation = nodes.find(node => node.id === annotationId && node.type === "stickyNote");
  const styledEdge = edges.find(edge => edge.id === edgePanelId);
  const activeStyle: AnnotationStyle | undefined = draftKind
    ? { ...draftStyles[draftKind], kind: draftKind } : annotation ? annotation.data.config ?? { kind: "sticky" } : undefined;
  function chooseAnnotation(kind: AnnotationKind) {
    setClosingStyle(undefined);
    setPanelVersion(v => v + 1);
    setAnnotationId(null);
    setEdgePanelId(null);
    setPanelOpen(false);
    setToolMode("select");
    setDraftKind(kind);
  }
  function changeEdge(change: Partial<WorkflowEdge>) {
    if (!ready || !styledEdge) return;
    doAction({ nodes: nodesRef.current, edges: edgesRef.current.map(edge =>
      edge.id === styledEdge.id ? { ...edge, ...change } : edge) });
  }
  function changeAnnotation(change: AnnotationStyle) {
    if (draftKind) {
      setDraftStyles(styles => ({ ...styles, [draftKind]: { ...styles[draftKind], ...change } }));
      return;
    }
    if (!ready || !annotation) return;
    const next = nodesRef.current.map(node => node.id === annotation.id
      ? { ...node, data: { ...node.data, config: { ...node.data.config, ...change } } } : node);
    doAction({ nodes: next, edges: edgesRef.current });
  }

  const commitStickyNote = useCallback(
    (id: string, text: string) => {
      if (!ready) return;
      const current = nodesRef.current;
      const target = current.find(
        (n) => n.id === id && n.type === "stickyNote",
      );
      if (!target || target.data.label === text) return;
      const next = current.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, label: text } } : n,
      );
      doAction({ nodes: next, edges: edgesRef.current });
    },
    [ready, doAction],
  );
  const stickyActions = useMemo(
    () => ({ commitText: commitStickyNote, canResize: ready && toolMode === "select", stopCapture }),
    [commitStickyNote, ready, toolMode, stopCapture],
  );

  const save = useCallback(() => {
    const document: WorkflowDocument = {
      id: workflowId,
      nodes: nodesRef.current,
      edges: edgesRef.current,
    };
    localStorage.setItem(`overdrive:workflow:${workflowId}`, JSON.stringify(document));
    localStorage.setItem(`overdrive:board-updated:${workflowId}`, String(Date.now()));
    void saveWorkflowDocument(document)
      .catch(() => {
        // Keep localStorage as a fallback when the API is not exposed yet.
      });
  }, [workflowId]);

  const selectAll = useCallback(() => {
    const next = nodesRef.current.map((n) => ({ ...n, selected: true }));
    nodesRef.current = next;
    setNodes(next);
  }, [setNodes]);
  const clearSelection = useCallback(() => {
    const nextNodes = nodesRef.current.map((n) => ({ ...n, selected: false }));
    const nextEdges = edgesRef.current.map((e) => ({ ...e, selected: false }));
    nodesRef.current = nextNodes;
    edgesRef.current = nextEdges;
    setNodes(nextNodes);
    setEdges(nextEdges);
  }, [setNodes, setEdges]);
  const deleteSelected = useCallback(() => {
    if (!ready) return;
    const nodeIds = new Set(
      nodesRef.current.filter((n) => n.selected).map((n) => n.id),
    );
    if (!nodeIds.size && !edgesRef.current.some((e) => e.selected)) return;
    setCanvasError("");
    doAction({
      nodes: nodesRef.current.filter((n) => !nodeIds.has(n.id)),
      edges: edgesRef.current.filter(
        (e) => !e.selected && !nodeIds.has(e.source) && !nodeIds.has(e.target),
      ),
    });
  }, [ready, doAction]);

  const copySelected = useCallback(() => {
    const selectedNodes = nodesRef.current.filter((n) => n.selected);
    if (!selectedNodes.length) return;
    const ids = new Set(selectedNodes.map((n) => n.id));
    clipboard.current = {
      nodes: clone(selectedNodes),
      edges: clone(
        edgesRef.current.filter((e) => ids.has(e.source) && ids.has(e.target)),
      ),
    };
    pasteCount.current = 0;
  }, []);
  const paste = useCallback(() => {
    if (!ready || !clipboard.current?.nodes.length) return;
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
    const pastedNodes: WorkflowNode[] = clipboard.current.nodes.map((node) => {
      const id = `${node.type ?? "node"}-${crypto.randomUUID()}`;
      idMap.set(node.id, id);
      return {
        ...clone(node),
        id,
        selected: true,
        position: { x: node.position.x + offset, y: node.position.y + offset },
      };
    });
    const pastedEdges = clipboard.current.edges.map((edge) => ({
      ...clone(edge),
      id: `edge-${crypto.randomUUID()}`,
      source: idMap.get(edge.source)!,
      target: idMap.get(edge.target)!,
      selected: false,
    }));
    doAction({
      nodes: [
        ...nodesRef.current.map((n) => ({ ...n, selected: false })),
        ...pastedNodes,
      ],
      edges: [
        ...edgesRef.current.map((e) => ({ ...e, selected: false })),
        ...pastedEdges,
      ],
    });
  }, [ready, doAction]);

  const onNodeDragStart = useCallback(() => stopCapture(), [stopCapture]);
  const onNodeDragStop = useCallback(() => stopCapture(), [stopCapture]);

  // 使用 React Flow 畫布根元素範圍，避免攔截其他頁面/表單快捷鍵。
  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!ready || isTypingTarget(event.target)) return;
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

  return (
    <NodeExecutionStates.Provider value={canvasStates}>
      <StickyNoteActionsProvider actions={stickyActions}>
        <div className="workflow-editor-layout">
          {workflowHeader &&
            createPortal(
              <>
                <EditorHeaderActions
                  connected={collab.connected}
                  ready={ready}
                  collaborators={collab.collaborators}
                />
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
            className="editor-wrap"
            ref={editorRef}
            tabIndex={0}
            onKeyDown={handleKeyDown}
            onPointerDown={() =>
              editorRef.current?.focus({ preventScroll: true })
            }
          >
            <ReactFlow<WorkflowNode, WorkflowEdge>
              nodes={nodes}
              edges={edges.map(edge => {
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
              }}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onPaneClick={event => {
                if (draftKind && flowRef.current) addNode("stickyNote", draftKind,
                  flowRef.current.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
              }}
              onNodeClick={(_, node) => {
                setClosingStyle(undefined);
                setDraftKind(undefined);
                setEdgePanelId(null);
                setAnnotationId(node.type === "stickyNote" ? node.id : null);
                if (node.type === "stickyNote") setPanelOpen(false);
              }}
              onEdgeClick={(_, edge) => { setClosingStyle(undefined); setDraftKind(undefined); setEdgePanelId(edge.id); setAnnotationId(null); setPanelOpen(false); }}
              onNodeDoubleClick={(_, node) => {
                if (node.type !== "stickyNote") setEditingNodeId(node.id);
              }}
              onNodeDragStart={onNodeDragStart}
              onNodeDragStop={onNodeDragStop}
              deleteKeyCode={null}
              nodesDraggable={ready}
              nodesConnectable={ready}
              elementsSelectable={ready}
              panOnDrag={toolMode === "pan" ? true : [1, 2]}
              selectionOnDrag={toolMode === "select"}
              fitView
            >
              <Background gap={18} size={1} color="#dbdbe0" />
              <Controls className="editor-canvas-controls" />
              <MiniMap zoomable pannable className="editor-canvas-minimap" />
            </ReactFlow>
            {editingNode && (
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
                      n.status === "success" && !(editingRun?.snapshot ? changedExecutionNodes(editingRun.snapshot, { nodes, edges }).has(n.nodeId) : staleNodeIds.has(n.nodeId)),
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
            <EditorToolbar
              mode={toolMode}
              onMode={mode => { if (activeStyle) setClosingStyle(activeStyle); setDraftKind(undefined); setToolMode(mode); setPanelOpen(false); setAnnotationId(null); setEdgePanelId(null); }}
              activeAnnotation={activeStyle && (activeStyle.kind ?? "sticky")}
              onAnnotation={chooseAnnotation}
              panelOpen={panelOpen}
              onTogglePanel={() => { setClosingStyle(undefined); setDraftKind(undefined); setAnnotationId(null); setEdgePanelId(null); setPanelOpen(open => !open); }}
            />
          </div>
          {canvasError && (
            <div className="editor-canvas-error" role="alert">
              {canvasError}
            </div>
          )}
          {panelOpen && <EditorToolPanel ready={ready} onAdd={addNode} />}
          {(activeStyle || closingStyle) && !panelOpen && <div className={`annotation-drawer${activeStyle ? "" : " closing"}`}
            inert={!activeStyle} onAnimationEnd={event => { if (event.target === event.currentTarget && !activeStyle) setClosingStyle(undefined); }}>
            <AnnotationPanel key={`${annotationId ?? "tool"}-${panelVersion}`} style={(activeStyle ?? closingStyle)!} onChange={changeAnnotation} />
          </div>}
          {styledEdge && !panelOpen && <ArrowPanel key={styledEdge.id} edge={styledEdge} onChange={changeEdge} />}
        </div>
      </StickyNoteActionsProvider>
    </NodeExecutionStates.Provider>
  );
}
