import { accountAvatarVersionKey, accountNameKey, getRegisteredAccountId } from "../../profile/api/registrationApi";
import { apiBaseUrl } from "../../profile/api/apiBase";
import { useCallback, useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { getCommentStore, type CommentStore } from "../comments/commentStore";
import { WebsocketProvider } from "y-websocket";
import type { TemplateGroup, WorkflowEdge, WorkflowNode } from "../types/workflow";

export type Graph = { nodes: WorkflowNode[]; edges: WorkflowEdge[]; groups?: TemplateGroup[] };
type NodeEntry = Y.Map<unknown>;

function workspaceScope() {
  const accountId = getRegisteredAccountId();
  return accountId ? `overdrive:account:${accountId}` : "overdrive";
}

const initializationKey = (workflowId: string, templateTest: boolean) =>
  `${templateTest ? "overdrive:template-test" : workspaceScope()}:workflow-initialized:${workflowId}`;

export function readWorkflowInitialization(workflowId: string, templateTest = false) {
  try {
    return localStorage.getItem(initializationKey(workflowId, templateTest));
  } catch {
    return null;
  }
}

function rememberWorkflowInitialization(workflowId: string, graph: Graph, templateTest: boolean) {
  try {
    const value =
      graph.nodes.length || graph.edges.length ? "initialized" : "empty";
    const key = initializationKey(workflowId, templateTest);
    if (localStorage.getItem(key) !== value) localStorage.setItem(key, value);
  } catch {
    // The collaboration document still tracks initialization if browser storage is unavailable.
  }
}

function resolveCollaborationUrl(configuredUrl: string) {
  const url = new URL(configuredUrl, window.location.origin);
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol === "https:") url.protocol = "wss:";
  return url.href.replace(/\/$/, "");
}

type Session = {
  doc: Y.Doc;
  provider: WebsocketProvider;
  nodes: Y.Map<NodeEntry>;
  edges: Y.Map<string>;
  groups?: Y.Map<string>;
  undoManager: Y.UndoManager;
  localOrigin: object;
  synced: boolean;
  persistSnapshot?: () => boolean;
  completeSync?: () => void;
};

// selected / dragging 等互動狀態只存在各自瀏覽器，不寫進共用文件。
function stripNode(node: WorkflowNode, omitMeasurements = false) {
  const {
    selected: _selected,
    dragging: _dragging,
    resizing: _resizing,
    position,
    data,
    ...base
  } = node;
  const { label, ...restData } = data;
  void _selected;
  void _dragging;
  void _resizing;
  if (omitMeasurements) {
    delete base.measured;
  }
  return {
    base: JSON.stringify({ ...base, data: restData }),
    x: position.x,
    y: position.y,
    label,
  };
}
function stripEdge(edge: WorkflowEdge) {
  const { selected: _selected, ...shared } = edge;
  void _selected;
  return JSON.stringify(shared);
}
function writeNode(record: NodeEntry, node: WorkflowNode, before?: WorkflowNode, omitMeasurements = false) {
  const next = stripNode(node, omitMeasurements);
  const previous = before && stripNode(before, omitMeasurements);
  for (const key of ["base", "x", "y", "label"] as const) {
    if (previous?.[key] !== next[key] && record.get(key) !== next[key]) record.set(key, next[key]);
  }
}
function readGraph(session: Session): Graph {
  const nodes: WorkflowNode[] = [];
  session.nodes.forEach((record, id) => {
    const base = JSON.parse(String(record.get("base") ?? "{}")) as WorkflowNode;
    nodes.push({
      ...base,
      id,
      position: {
        x: Number(record.get("x") ?? 0),
        y: Number(record.get("y") ?? 0),
      },
      data: { ...base.data, label: String(record.get("label") ?? "") },
    });
  });
  const edges: WorkflowEdge[] = [];
  session.edges.forEach(value => {
    const edge = JSON.parse(value) as WorkflowEdge;
    if (!session.groups || (session.nodes.has(edge.source) && session.nodes.has(edge.target))) edges.push(edge);
  });
  if (!session.groups) return { nodes, edges };

  const groups: TemplateGroup[] = [];
  const addedMembers = new Map<string, string[]>();
  const addedEdges = new Map<string, string[]>();
  for (const node of nodes) {
    const id = node.data.templateAddedToGroup;
    if (id) addedMembers.set(id, [...addedMembers.get(id) ?? [], node.id]);
  }
  for (const edge of edges) {
    const id = edge.data?.templateAddedToGroup;
    if (typeof id === "string") addedEdges.set(id, [...addedEdges.get(id) ?? [], edge.id]);
  }
  const visibleEdges = new Set(edges.map(edge => edge.id));
  session.groups.forEach(value => {
    const group = JSON.parse(value) as TemplateGroup;
    const nodeIds = [...new Set([...group.nodeIds, ...addedMembers.get(group.id) ?? []])]
      .filter(id => session.nodes.has(id));
    if (!nodeIds.length) return;
    const edgeIds = [...new Set([...group.edgeIds, ...addedEdges.get(group.id) ?? []])]
      .filter(id => visibleEdges.has(id));
    groups.push({ ...group, nodeIds, edgeIds });
  });
  const groupedIds = new Set(groups.flatMap(group => group.nodeIds));
  return {
    nodes: nodes.map(node => {
      if (!node.data.templateGeometry) return node;
      if (groupedIds.has(node.id)) {
        return { ...node, draggable: false, data: { ...node.data, templateGrouped: true } };
      }
      if (!node.data.templateGrouped) return node;
      const data = { ...node.data };
      delete data.templateGrouped;
      return { ...node, draggable: true, connectable: true, data };
    }),
    edges,
    groups,
  };
}

function patchRecords<T extends { id: string }>(
  previous: T[], next: T[], remove: (id: string) => void, put: (value: T, before?: T) => void,
) {
  const beforeById = new Map(previous.map(item => [item.id, item]));
  const nextIds = new Set(next.map(item => item.id));
  for (const { id } of previous) if (!nextIds.has(id)) remove(id);
  for (const item of next) {
    const before = beforeById.get(item.id);
    if (item !== before) put(item, before);
  }
}

function patchGraph(session: Pick<Session, "nodes" | "edges" | "groups">, previous: Graph, next: Graph) {
  const { nodes, edges, groups } = session;
  const removedNodes = new Set<string>();
  patchRecords(previous.nodes, next.nodes, id => { nodes.delete(id); removedNodes.add(id); }, (node, before) => {
    let record = nodes.get(node.id);
    if (!record) {
      if (before) return;
      record = new Y.Map<unknown>();
      nodes.set(node.id, record);
    }
    writeNode(record, node, before, true);
  });
  patchRecords(previous.edges, next.edges, id => edges.delete(id), (edge, before) => {
    if ((before && !edges.has(edge.id)) || !nodes.has(edge.source) || !nodes.has(edge.target)) return;
    const value = stripEdge(edge);
    if ((!before || stripEdge(before) !== value) && edges.get(edge.id) !== value) edges.set(edge.id, value);
  });
  if (removedNodes.size) {
    edges.forEach((value, id) => {
      const edge = JSON.parse(value) as WorkflowEdge;
      if (removedNodes.has(edge.source) || removedNodes.has(edge.target)) edges.delete(id);
    });
  }
  if (groups && next.groups) {
    patchRecords(previous.groups ?? [], next.groups, id => groups.delete(id), (group, before) => {
      if (before && !groups.has(group.id)) return;
      const value = JSON.stringify(group);
      if ((!before || JSON.stringify(before) !== value) && groups.get(group.id) !== value) groups.set(group.id, value);
    });
  }
}

function decodeSnapshot(encoded: string) {
  return Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
}

function encodeSnapshot(doc: Y.Doc, concurrent?: Uint8Array) {
  const ownUpdate = Y.encodeStateAsUpdate(doc);
  const update = concurrent ? Y.mergeUpdates([ownUpdate, concurrent]) : ownUpdate;
  let binary = "";
  for (let offset = 0; offset < update.length; offset += 8192) {
    binary += String.fromCharCode(...update.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

const snapshotStorageKey = (workflowId: string, templateTest: boolean) =>
  `${templateTest ? "overdrive:template-test" : workspaceScope()}:yjs:${workflowId}`;

type TemplateBoardSettings = {
  templateId: string;
  width?: number;
  height?: number;
  pixelRatio?: number;
  fitBounds?: { x: number; y: number; width: number; height: number };
};

export function createTemplateBoardSnapshot(id: string, graph: Graph, settings: TemplateBoardSettings) {
  const key = snapshotStorageKey(id, false);
  if (localStorage.getItem(key) !== null) throw Error("這張白板已經有初始資料。");
  const doc = new Y.Doc();
  let snapshot: string;
  try {
    const nodes = doc.getMap<NodeEntry>("nodes");
    const edges = doc.getMap<string>("edges");
    const groups = doc.getMap<string>("templateGroups");
    doc.transact(() => {
      patchGraph({ nodes, edges, groups }, { nodes: [], edges: [], groups: [] }, graph);
      doc.getMap<boolean>("workflowMetadata").set("initialized", true);
      // Keep creation dimensions available for the future frame without adding a frame to the graph.
      doc.getMap<string>("templateBoardSettings").set("creation", JSON.stringify(settings));
    });
    snapshot = encodeSnapshot(doc);
    localStorage.setItem(key, snapshot);
  } finally {
    doc.destroy();
  }
  return () => {
    if (localStorage.getItem(key) === snapshot) localStorage.removeItem(key);
  };
}

function collaborationUrl(templateTest: boolean, templatesEnabled: boolean) {
  if (templateTest) return "ws://127.0.0.1:1234";
  const configured = import.meta.env.VITE_COLLAB_WS_URL;
  if (!templatesEnabled) return resolveCollaborationUrl(configured || "ws://localhost:1234");
  if (configured) {
    try {
      const url = new URL(configured);
      if (["ws:", "wss:"].includes(url.protocol) &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return configured;
    } catch {
      // Use the local collaboration service when the configured URL is invalid.
    }
  }
  return "ws://localhost:1234";
}

export type Collaborator = { clientId: number; name: string; isSelf: boolean; avatarUrl?: string };

export function useCollaborativeWorkflow(
  workflowId: string,
  initial: Graph,
  onRemoteGraph: (graph: Graph) => void,
  enabled = true,
  templateTest = false,
  templatesEnabled = false,
) {
  const active = enabled || templatesEnabled;
  const sessionRef = useRef<Session | null>(null);
  const initialRef = useRef(initial);
  const canInitializeRef = useRef(enabled);
  const callbackRef = useRef(onRemoteGraph);
  callbackRef.current = onRemoteGraph;
  initialRef.current = initial;
  canInitializeRef.current = enabled;
  const [commentStore, setCommentStore] = useState<CommentStore>();
  const [ready, setReady] = useState(false);
  const [connected, setConnected] = useState(false);
  const [createdFromTemplate, setCreatedFromTemplate] = useState<boolean>();
  const [snapshotError, setSnapshotError] = useState(false);
  const [collaborators, setCollaborators] = useState<Collaborator[]>([]);

  useEffect(() => {
    if (!active) {
      sessionRef.current = null;
      setCommentStore(undefined);
      setReady(false);
      setConnected(false);
      setCollaborators([]);
      return;
    }
    const doc = new Y.Doc();
    const nodes = doc.getMap<NodeEntry>("nodes");
    const edges = doc.getMap<string>("edges");
    const groups = templatesEnabled ? doc.getMap<string>("templateGroups") : undefined;
    const templateSettings = templatesEnabled ? doc.getMap<string>("templateBoardSettings") : undefined;
    const metadata = doc.getMap<boolean>("workflowMetadata");
    const snapshotKey = snapshotStorageKey(workflowId, templateTest);
    let restored = false;
    let cachedClients = new Set<number>();
    let lastStoredSnapshot: string | null = null;
    let concurrentSnapshot: Uint8Array | undefined;
    setSnapshotError(false);
    if (templatesEnabled) {
      try {
        lastStoredSnapshot = localStorage.getItem(snapshotKey);
        if (lastStoredSnapshot) {
          Y.applyUpdate(doc, decodeSnapshot(lastStoredSnapshot));
          restored = true;
          cachedClients = new Set(Y.decodeStateVector(Y.encodeStateVector(doc)).keys());
        }
      } catch {
        setSnapshotError(true);
      }
    }
    const updateTemplateOrigin = () => setCreatedFromTemplate(templateSettings?.has("creation") ?? false);
    updateTemplateOrigin();
    templateSettings?.observe(updateTemplateOrigin);
    const localOrigin = {};
    const undoManager = new Y.UndoManager(groups ? [nodes, edges, groups] : [nodes, edges], {
      trackedOrigins: new Set([localOrigin]),
      // 所有一次性操作會在前後 stopCapturing，拖曳則合併為一筆。
      captureTimeout: 1_000_000,
    });
    const serverUrl = collaborationUrl(templateTest, templatesEnabled);
    const accountId = getRegisteredAccountId();
    const room = templateTest
      ? `overdrive-template-test:${workflowId}`
      : accountId ? `overdrive-account:${accountId}:${workflowId}` : `overdrive-${workflowId}`;
    const comments = getCommentStore(doc);
    const provider = new WebsocketProvider(
      serverUrl,
      room,
      doc,
      { disableBc: templateTest, connect: !templatesEnabled },
    );
    const session: Session = {
      doc,
      nodes,
      edges,
      groups,
      provider,
      undoManager,
      localOrigin,
      synced: false,
    };
    sessionRef.current = session;
    setCommentStore(comments);
    setReady(false);
    setConnected(false);
    setCollaborators([]);
    if (restored) callbackRef.current(readGraph(session));

    const persistSnapshot = () => {
      if (!templatesEnabled) return false;
      try {
        const stored = localStorage.getItem(snapshotKey);
        if (stored && stored !== lastStoredSnapshot) concurrentSnapshot = decodeSnapshot(stored);
        const snapshot = encodeSnapshot(doc, concurrentSnapshot);
        if (snapshot !== stored) localStorage.setItem(snapshotKey, snapshot);
        lastStoredSnapshot = snapshot;
        setSnapshotError(false);
        return true;
      } catch {
        setSnapshotError(true);
        return false;
      }
    };
    if (templatesEnabled) {
      session.persistSnapshot = persistSnapshot;
      doc.on("update", persistSnapshot);
    }

    const guestName = (clientId: number) => `訪客-${String(clientId).slice(-4)}`;
    const updatePresence = () => {
      const participants = Array.from(provider.awareness.getStates(), ([clientId, state]) => ({
        clientId,
        name: (typeof state.user?.name === "string" ? state.user.name.trim().slice(0, 40) : "") || guestName(clientId),
        isSelf: clientId === doc.clientID,
        avatarUrl: clientId === doc.clientID && typeof state.user?.avatarUrl === "string" ? state.user.avatarUrl : undefined,
      }));
      participants.sort((a, b) => Number(b.isSelf) - Number(a.isSelf) || a.clientId - b.clientId);
      setCollaborators(participants);
    };
    const publishDisplayName = () => {
      const avatarVersion = !templateTest ? localStorage.getItem(accountAvatarVersionKey) : null;
      provider.awareness.setLocalStateField("user", {
        name: (!templateTest && localStorage.getItem(accountNameKey)?.trim()) || guestName(doc.clientID),
        avatarUrl: avatarVersion ? `${apiBaseUrl}/api/account/avatar?v=${encodeURIComponent(avatarVersion)}` : undefined,
      });
    };
    const snapshotOrigin = {};
    const onStorageChange = (event: StorageEvent) => {
      if (event.key === accountNameKey || event.key === accountAvatarVersionKey || event.key === null) publishDisplayName();
      if (!templatesEnabled || event.key !== snapshotKey || !event.newValue) return;
      try {
        Y.applyUpdate(doc, decodeSnapshot(event.newValue), snapshotOrigin);
      } catch {
        setSnapshotError(true);
      }
    };
    publishDisplayName();
    window.addEventListener("storage", onStorageChange);
    provider.awareness.on("change", updatePresence);
    updatePresence();
    provider.on("status", ({ status }: { status: string }) => {
      console.log("[Yjs] WebSocket 狀態:", status);
      setConnected(status === "connected");
      if (templateTest && status !== "connected") setReady(false);
    });

    const onDocUpdate = (_: Uint8Array, origin: unknown, _doc: Y.Doc, transaction: Y.Transaction) => {
      const changes: ReadonlyMap<unknown, unknown> = transaction.changedParentTypes;
      if (changes.has(comments) && !changes.has(nodes) && !changes.has(edges) &&
        !(groups && changes.has(groups)) && !changes.has(metadata)) return;
      if (origin === localOrigin || origin === "bootstrap") return;
      if (!templatesEnabled && !session.synced) return;
      if (!session.synced && provider.synced) {
        completeSync();
        if (session.synced) return;
      }
      const graph = readGraph(session);
      if (session.synced) rememberWorkflowInitialization(workflowId, graph, templateTest);
      callbackRef.current(graph);
    };
    doc.on("update", onDocUpdate);

    const completeSync = () => {
      if (!provider.synced) return;
      if (session.synced) {
        if (templateTest || templatesEnabled) setReady(true);
        return;
      }
      const initialized = metadata.get("initialized");
      const history = initialized ? undefined : Y.decodeStateVector(Y.encodeStateVector(doc));
      const hasHistory = templatesEnabled
        ? Boolean(history && Array.from(history.keys()).some(client => client !== doc.clientID && !cachedClients.has(client)))
        : Boolean(history?.size);
      // A populated room is authoritative even while the board API is still loading.
      if (templatesEnabled && !canInitializeRef.current && !initialized && !hasHistory) return;
      session.synced = true;
      if (!initialized) {
        // An empty legacy document can still contain the history of deleted nodes.
        doc.transact(() => {
          if (!hasHistory && (templatesEnabled || (nodes.size === 0 && edges.size === 0))) {
            for (const node of initialRef.current.nodes) {
              if (nodes.has(node.id)) continue;
              const record = new Y.Map<unknown>();
              nodes.set(node.id, record);
              writeNode(record, node, undefined, templatesEnabled);
            }
            for (const edge of initialRef.current.edges)
              edges.set(edge.id, stripEdge(edge));
          }
          metadata.set("initialized", true);
        }, "bootstrap");
      }
      const graph = readGraph(session);
      rememberWorkflowInitialization(workflowId, graph, templateTest);
      callbackRef.current(graph);
      if (!templatesEnabled) undoManager.clear();
      persistSnapshot();
      setReady(true);
      updatePresence();
    };
    session.completeSync = completeSync;
    const onSync = (isSynced: boolean) => { if (isSynced) completeSync(); };
    provider.on('sync', onSync);
    if (templatesEnabled) provider.connect();
    completeSync();

    return () => {
      sessionRef.current = null;
      window.removeEventListener("storage", onStorageChange);
      provider.awareness.off("change", updatePresence);
      provider.off("sync", onSync);
      doc.off("update", onDocUpdate);
      provider.destroy();
      undoManager.destroy();
      doc.off("update", persistSnapshot);
      templateSettings?.unobserve(updateTemplateOrigin);
      doc.destroy();
    };
  }, [active, templateTest, templatesEnabled, workflowId]);

  useEffect(() => {
    if (templatesEnabled && enabled) sessionRef.current?.completeSync?.();
  }, [enabled, templateTest, templatesEnabled, workflowId]);

  const publish = useCallback(
    (next: Graph, previous?: Graph) => {
      const session = sessionRef.current;
      if (session && templatesEnabled && previous) {
        session.doc.transact(() => patchGraph(session, previous, next), session.localOrigin);
        return;
      }
      if (!session?.synced) {
        console.warn("[Yjs] 尚未同步，無法發布");
        return;
      }
      console.log("[Yjs] 發布節點:", next.nodes.length);
      console.log("[Yjs] 發布連線:", next.edges.length);
      const { doc, nodes, edges, localOrigin } = session;
      doc.transact(() => {
        const currentNodeIds = new Set(next.nodes.map((node) => node.id));
        const currentEdgeIds = new Set(next.edges.map((edge) => edge.id));
        for (const id of Array.from(nodes.keys()))
          if (!currentNodeIds.has(id)) nodes.delete(id);
        for (const id of Array.from(edges.keys()))
          if (!currentEdgeIds.has(id)) edges.delete(id);
        for (const node of next.nodes) {
          let record = nodes.get(node.id);
          if (!record) {
            record = new Y.Map<unknown>();
            nodes.set(node.id, record);
          }
          writeNode(record, node);
        }
        for (const edge of next.edges) {
          const serialized = stripEdge(edge);
          if (edges.get(edge.id) !== serialized) edges.set(edge.id, serialized);
        }
      }, localOrigin);
      rememberWorkflowInitialization(workflowId, next, templateTest);
    },
    [templateTest, templatesEnabled, workflowId],
  );

  const stopCapture = useCallback(
    () => sessionRef.current?.undoManager.stopCapturing(),
    [],
  );
  const undo = useCallback(() => {
    const manager = sessionRef.current?.undoManager;
    if (!manager) return;
    manager.stopCapturing();
    manager.undo();
    manager.stopCapturing();
  }, []);
  const redo = useCallback(() => {
    const manager = sessionRef.current?.undoManager;
    if (!manager) return;
    manager.stopCapturing();
    manager.redo();
    manager.stopCapturing();
  }, []);
  const saveSnapshot = useCallback(() => sessionRef.current?.persistSnapshot?.() ?? false, []);

  return {
    ready,
    commentStore,
    connected,
    createdFromTemplate,
    snapshotError,
    saveSnapshot,
    collaborators,
    publish,
    stopCapture,
    undo,
    redo,
  };
}
