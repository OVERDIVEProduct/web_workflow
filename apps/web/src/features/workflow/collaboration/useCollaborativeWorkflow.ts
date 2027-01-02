import type {DemoConfirmation} from '../demo/useDemoConfirmation';
import {createConfirmedNavigation} from '../confirmLinkNavigation';
import { metadataChanged } from "../api/metadataEvents";
import { usePreferences } from '../../preferences/preferences';
import { t } from '../../preferences/translations';
import { createCollaborationRetry } from './collaborationRetry';
import { awaitExecutionVersion } from "../api/executionSnapshot";
import { boardAvatarSource } from "../api/workflowApi";
import {getDemoRoom} from '../api/demoRooms';
import { DEMO_PERMISSIONS_CHANGED, DEMO_WEBHOOK_REVOKED } from '../../../../../../packages/shared/src/demoRoomProtocol.js';
import { currentAnonymousIdentity, invalidateBoardSession } from "../api/anonymousSession";
import { accountAvatarVersionKey, accountChanged, accountNameKey, getRegisteredAccountId } from "../../profile/api/registrationApi";
import { defaultAvatar, isDefaultAvatar } from '../../profile/defaultAvatar';
import { currentAvatarIdentity } from '../../profile/useCurrentAvatar';
import { apiBaseUrl } from "../../profile/api/apiBase";
import { reportClientDiagnostic } from '../api/clientDiagnostics';
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { previewHistory } from './previewHistory';
import * as Y from "yjs";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { DurabilityTracker, YJS_DURABILITY_MESSAGE, YJS_DURABILITY_TIMEOUT_MS, projectYjsGraph, type DurabilityReceipt } from "../../../../../../packages/shared/src/yjsDurability.js";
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
  awaitingAccess?: boolean;
  persistSnapshot?: () => boolean;
  completeSync?: () => void;
  tracker?: DurabilityTracker;
  requestConfirmation?: () => void;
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
  return projectYjsGraph(session.doc, Boolean(session.groups)) as Graph;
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

// Legacy template snapshots were written to localStorage before S4.1. Only
// read them for migration when no Graph exists; never merge them with IndexedDB.
export function recoverLegacyLocalSnapshot(workflowId: string) {
  const encoded = localStorage.getItem(snapshotStorageKey(workflowId, false));
  if (encoded === null) return undefined;
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, decodeSnapshot(encoded));
    if (doc.store.pendingStructs || doc.store.pendingDs || !doc.getMap("workflowMetadata").get("initialized")) throw Error("舊版 Yjs 本機備份不完整，未覆蓋原始資料。");
    return {id:workflowId, ...projectYjsGraph(doc, true) as Graph};
  } finally {doc.destroy();}
}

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

function collaborationUrl() {
  const configured = import.meta.env.VITE_COLLAB_WS_URL;
  if (configured) {
    try {
      const url = new URL(configured, window.location.origin);
      const sameHost = url.hostname === window.location.hostname;
      const validProtocol = ["ws:", "wss:", "http:", "https:"].includes(url.protocol);
      const sameCollaborationPath = url.pathname.replace(/\/$/, "").endsWith("/collab");
      const insecureForPage = window.location.protocol === "https:" && ["http:", "ws:"].includes(url.protocol);
      if (sameHost && sameCollaborationPath && validProtocol && !insecureForPage) return resolveCollaborationUrl(url.href);
    } catch { /* Use the same-origin route for invalid configuration. */ }
  }
  return resolveCollaborationUrl("/collab");
}

export type Collaborator = { clientId: number; name: string; isSelf: boolean; accountId?: string; avatarUrl?: string; defaultAvatarUrl?: string; color?: string; cursor?: { x: number; y: number } };
type CollaborationConnectionStatus = "connecting" | "connected" | "disconnected" | "error" | "disabled";

export function useCollaborativeWorkflow(
  workflowId: string,
  initial: Graph,
  confirmNavigation: DemoConfirmation,
  onRemoteGraph: (graph: Graph) => void,
  enabled = true,
  templateTest = false,
  templatesEnabled = false,
  localOnly = false,
  historyGuard?: RefObject<(before: Graph, after: Graph) => boolean>,
  mayWrite?: () => boolean,
  demoRoom?: {id:string;token:string;role:'owner'|'editor'|'viewer';nickname:string},
  viewerProjection = false,
  recoveryKey = 0,
  onAccessLost?: () => void,
  onDemoChange?: (change: 'permissions' | 'webhookRevoked') => void,
) {
  const { language } = usePreferences();
  const languageRef = useRef(language);
  languageRef.current = language;
  const serverBoard = !localOnly && !templateTest && !demoRoom;
  const active = templateTest ? enabled || templatesEnabled : enabled;
  const roomId = demoRoom ? demoRoom.id : localOnly ? "" : templateTest ? "overdrive-template-test:" + workflowId : "overdrive-" + workflowId;
  const sessionRef = useRef<Session | null>(null);
  const accessLost = useRef(onAccessLost);
  accessLost.current = onAccessLost;
  const demoChange = useRef(onDemoChange);
  demoChange.current = onDemoChange;
  const initialRef = useRef(initial);
  const canInitializeRef = useRef(enabled);
  const callbackRef = useRef(onRemoteGraph);
  callbackRef.current = onRemoteGraph;
  initialRef.current = initial;
  canInitializeRef.current = enabled;
  const [commentStore, setCommentStore] = useState<CommentStore>();
  const [ready, setReady] = useState(false);
  const [connected, setConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<CollaborationConnectionStatus>("connecting");
  const [connectionError, setConnectionError] = useState("");
  const [createdFromTemplate, setCreatedFromTemplate] = useState<boolean>();
  const [snapshotError, setSnapshotError] = useState(false);
  const [boardDeleted, setBoardDeleted] = useState(false);
  const [collaborators, setCollaborators] = useState<Collaborator[]>([]);
  const [durability, setDurability] = useState<{ synced: boolean; saved: boolean; dirty: boolean; receipt: DurabilityReceipt | null }>({ synced: false, saved: false, dirty: false, receipt: null });

  useEffect(() => {
    if (!active) {
      sessionRef.current = null;
      setCommentStore(undefined);
      setReady(false);
      setConnected(false);
      setConnectionStatus("disabled");
      setConnectionError("");
      setCollaborators([]);
      setDurability({ synced: false, saved: false, dirty: false, receipt: null });
      return;
    }
    const doc = new Y.Doc();
    const nodes = doc.getMap<NodeEntry>("nodes");
    const edges = doc.getMap<string>("edges");
    const groups = templatesEnabled || localOnly || serverBoard || demoRoom
      ? doc.getMap<string>("templateGroups") : undefined;
    const templateSettings = templatesEnabled ? doc.getMap<string>("templateBoardSettings") : undefined;
    const metadata = doc.getMap<boolean>("workflowMetadata");
    const snapshotKey = snapshotStorageKey(workflowId, templateTest);
    let restored = false;
    let cachedClients = new Set<number>();
    let lastStoredSnapshot: string | null = null;
    let concurrentSnapshot: Uint8Array | undefined;
    setSnapshotError(false);
    setBoardDeleted(false);
    if (templatesEnabled && templateTest) {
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
    const serverUrl = demoRoom ? resolveCollaborationUrl('/demo-collab') : collaborationUrl();
    const room = roomId;
    const comments = getCommentStore(doc);
    const provider = new WebsocketProvider(
      serverUrl,
      room,
      doc,
      { disableBc: true, connect: false,
        ...(serverBoard ? { maxBackoffTime: 15_000, shouldReconnect: () => false } : {}),
        ...(demoRoom ? {params:{token:demoRoom.token}} : {}) },
    );
    const diagnosticId = crypto.randomUUID?.() ?? String(Math.random());
    const report = (event: string, data: {status?: string; code?: number} = {}) => {
      if (!serverBoard) return;
      void reportClientDiagnostic(event, { connectionId: diagnosticId, boardId: workflowId, ...data });
    };
    report('provider.created');
    const network = () => report('browser.network',{status:navigator.onLine?'online':'offline'});
    const visibility = () => report('browser.visibility',{status:document.visibilityState});
    window.addEventListener('online',network); window.addEventListener('offline',network);
    document.addEventListener('visibilitychange',visibility);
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
    const tracker = serverBoard ? new DurabilityTracker() : undefined;
    session.tracker = tracker;
    let confirmTimer: ReturnType<typeof setTimeout> | undefined;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    const retry = createCollaborationRetry(provider);
    let quotaRetrying = false;
    let disposed = false;
    const refreshDurability = () => {
      if (tracker && !disposed) setDurability({ synced: tracker.online, saved: tracker.saved, dirty: tracker.dirty, receipt: tracker.receipt });
    };
    const clearConfirmationTimers = () => { clearTimeout(confirmTimer); clearTimeout(timeoutTimer); };
    const requestConfirmation = () => {
      if (!tracker || disposed || !provider.synced || !provider.wsconnected || provider.ws?.readyState !== WebSocket.OPEN) return;
      clearTimeout(confirmTimer);
      const request = tracker.begin();
      if (!request) return;
      refreshDurability();
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, YJS_DURABILITY_MESSAGE);
      encoding.writeVarUint(encoder, request.id);
      try { provider.ws.send(encoding.toUint8Array(encoder)); }
      catch { tracker.reconnect(); refreshDurability(); provider.ws?.close(); return; }
      timeoutTimer = setTimeout(() => {
        if (!disposed && tracker.inflight?.id === request.id) provider.ws?.close(4000, "Persistence confirmation timeout");
      }, YJS_DURABILITY_TIMEOUT_MS);
    };
    session.requestConfirmation = requestConfirmation;
    if (demoRoom) {
      provider.messageHandlers[DEMO_PERMISSIONS_CHANGED] = (_encoder, _decoder, _provider, emitSynced) => {
        if (emitSynced && !disposed) demoChange.current?.('permissions');
      };
      provider.messageHandlers[DEMO_WEBHOOK_REVOKED] = (_encoder, _decoder, _provider, emitSynced) => {
        if (emitSynced && !disposed) demoChange.current?.('webhookRevoked');
      };
    }
    if (tracker) {
      refreshDurability();
      provider.messageHandlers[YJS_DURABILITY_MESSAGE] = (_encoder, decoder, _provider, emitSynced) => {
        if (!emitSynced || disposed) return;
        try {
          if (!tracker.acknowledge(JSON.parse(decoding.readVarString(decoder)))) return;
          retry.confirmed();
          clearTimeout(timeoutTimer);
          refreshDurability();
          if (tracker.dirty) requestConfirmation();
        } catch { /* malformed receipts are never treated as a durable write */ }
      };
    }
    const resetConfirmation = () => {
      clearConfirmationTimers(); tracker?.reconnect(); refreshDurability();
    };
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (tracker?.dirty) { event.preventDefault(); event.returnValue = ""; }
    };
    const navigation = new AbortController();
    const confirmLink = createConfirmedNavigation(signal => confirmNavigation(t(languageRef.current, 'collaborativeBoardLeaveConfirm'), signal), navigation.signal);
    const guardNavigation = (event: MouseEvent) => {
      if (!tracker?.dirty || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!anchor || anchor.target && anchor.target !== "_self" || anchor.hasAttribute("download")) return;
      const target = new URL(anchor.href, window.location.href);
      if (target.origin === window.location.origin && target.pathname !== window.location.pathname) confirmLink(event, anchor);
    };
    if (tracker) {
      window.addEventListener("beforeunload", warnBeforeUnload);
      document.addEventListener("click", guardNavigation, true);
    }
    setCommentStore(comments);
    setReady(false);
    setConnected(false);
    setConnectionStatus("connecting");
    setConnectionError("");
    setCollaborators([]);
    if (restored) callbackRef.current(readGraph(session));

    const persistSnapshot = () => {
      if (!templatesEnabled || !templateTest) return false;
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
    if (templatesEnabled && templateTest) {
      session.persistSnapshot = persistSnapshot;
      doc.on("update", persistSnapshot);
    }

    const anonymous = !demoRoom && !templateTest && !localOnly ? currentAnonymousIdentity() : null;
    const guestName = (clientId: number) => `訪客-${String(clientId).slice(-4)}`;
    const updatePresence = () => {
      const participants = Array.from(provider.awareness.getStates(), ([clientId, state]) => {
        const isSelf = clientId === doc.clientID;
        const memberId = serverBoard && !anonymous
          ? isSelf ? getRegisteredAccountId() : state.user?.accountId
          : undefined;
        const memberAvatar = boardAvatarSource(workflowId, memberId, state.user?.avatarVersion);
        const localAvatar = isSelf && !demoRoom && !templateTest && !serverBoard && state.user?.avatarVersion
          ? `${apiBaseUrl}/api/account/avatar?v=${state.user.avatarVersion}` : undefined;
        return {
          clientId,
          name: (isSelf && anonymous ? anonymous.displayName : undefined) || (typeof state.user?.name === "string" ? state.user.name.trim().slice(0, 40) : "") || guestName(clientId),
          isSelf,
          color: isSelf && anonymous ? anonymous.color : typeof state.user?.color === "string" && /^#[0-9a-f]{6}$/i.test(state.user.color) ? state.user.color : undefined,
          cursor: state.cursor && Number.isFinite(state.cursor.x) && Number.isFinite(state.cursor.y)
            && Math.abs(state.cursor.x) < 1e7 && Math.abs(state.cursor.y) < 1e7 ? { x: Number(state.cursor.x), y: Number(state.cursor.y) } : undefined,
          accountId: memberAvatar ? memberId : undefined,
          // Our local awareness is not echoed back with the server's hasAvatar flag.
          avatarUrl: (isSelf ? !!state.user?.avatarVersion : state.user?.hasAvatar === true) ? memberAvatar ?? localAvatar : undefined,
          defaultAvatarUrl: memberAvatar ? defaultAvatar('member', memberId)
            : isDefaultAvatar(state.user?.defaultAvatarUrl) ? state.user.defaultAvatarUrl : undefined,
        };
      });
      participants.sort((a, b) => Number(b.isSelf) - Number(a.isSelf) || a.clientId - b.clientId);
      setCollaborators(participants);
    };
    const publishDisplayName = () => {
      const user = currentAvatarIdentity();
      const fallback = defaultAvatar(demoRoom || templateTest || anonymous ? 'guest' : user.kind, anonymous?.id || user.identity);
      const avatarVersion = !demoRoom && !templateTest && !anonymous ? Number(localStorage.getItem(accountAvatarVersionKey)) : 0;
      provider.awareness.setLocalStateField("user", {
        name: demoRoom?.nickname || anonymous?.displayName || (!demoRoom && !templateTest && localStorage.getItem(accountNameKey)?.trim()) || guestName(doc.clientID),
        color: anonymous?.color,
        avatarVersion: Number.isSafeInteger(avatarVersion) && avatarVersion > 0 ? avatarVersion : undefined,
        defaultAvatarUrl: fallback,
      });
    };
    const snapshotOrigin = {};
    const onStorageChange = (event: StorageEvent) => {
      if (event.key === accountNameKey || event.key === accountAvatarVersionKey || event.key === null) publishDisplayName();
      if (!templatesEnabled || !templateTest || event.key !== snapshotKey || !event.newValue) return;
      try {
        Y.applyUpdate(doc, decodeSnapshot(event.newValue), snapshotOrigin);
      } catch {
        setSnapshotError(true);
      }
    };
    publishDisplayName();
    window.addEventListener("storage", onStorageChange);
    window.addEventListener(accountChanged, publishDisplayName);
    provider.awareness.on("change", updatePresence);
    updatePresence();
    const connectionErrorMessage = "網路連線中斷，正在重新連線。";
    let offlineBootstrapStarted = false;
    const bootstrapOfflineDocument = () => {
      if (offlineBootstrapStarted || session.synced || !localOnly) return;
      offlineBootstrapStarted = true;
      provider.disconnect();
      doc.transact(() => {
        if (!metadata.get("initialized")) {
          for (const node of initialRef.current.nodes) {
            if (nodes.has(node.id)) continue;
            const record = new Y.Map<unknown>();
            nodes.set(node.id, record);
            writeNode(record, node, undefined, templatesEnabled);
          }
          for (const edge of initialRef.current.edges) {
            if (!edges.has(edge.id)) edges.set(edge.id, stripEdge(edge));
          }
          if (groups && initialRef.current.groups) {
            for (const group of initialRef.current.groups) groups.set(group.id, JSON.stringify(group));
          }
          metadata.set("initialized", true);
        }
      }, "bootstrap");
      session.synced = true;
      const graph = readGraph(session);
      if (!localOnly || templateTest) rememberWorkflowInitialization(workflowId, graph, templateTest);
      callbackRef.current(graph);
      setReady(true);
      updatePresence();
    };
    const onConnectionError = () => {
      if (disposed) return;
      report("provider.error");
      resetConfirmation();
      setConnectionStatus("error");
      setConnectionError(connectionErrorMessage);
      bootstrapOfflineDocument();
    };
    let terminalClose = false;
    const onConnectionClose = (event: CloseEvent | null) => {
      if (disposed) return;
      report("provider.close", {code:event?.code});
      if (!event && terminalClose) return;
      terminalClose = Boolean(event && event.code >= 4400 && event.code < 4500);
      resetConfirmation();
      if (serverBoard) retry.schedule(event?.code);
      if (serverBoard && event?.code === 1013) {
        quotaRetrying = true; session.synced = false;
        setConnected(false); setReady(false); setConnectionStatus('error');
        setConnectionError(t(languageRef.current, 'editorCollaborationLimited'));
        return;
      }
      if (serverBoard && !demoRoom && event && [4401,4403,4410].includes(event.code)) {
        session.synced=false;
        setConnected(false);setReady(false);setConnectionStatus("error");
        if (accessLost.current) {
          session.awaitingAccess = true;
          setConnectionError("");
          accessLost.current();
        } else {
          setConnectionError(event.code === 4401 ? "登入已過期，請重新登入。" : "正在重新確認白板權限。");
          window.dispatchEvent(new Event(metadataChanged));
        }
        return;
      }
      if (event?.code === 4409) {
        session.synced = false;
        setConnected(false); setReady(false); setConnectionStatus("error");
        setConnectionError("白板資料需要管理者檢查，已暫停載入及寫入。");
        return;
      }
      if (event?.code === 4403 || event?.code === 4422 || (demoRoom && (event?.code === 4400 || event?.code === 4413))) {
        if (demoRoom) provider.shouldConnect = false;
        session.synced = false;
        setConnected(false); setReady(false); setConnectionStatus("error");
        setConnectionError("伺服器拒絕更新或權限已失效；未確認編輯仍在目前頁面。請先匯出備份，再重新載入。");
        return;
      }
      if (event?.code === 4401) {
        if (serverBoard) { provider.disconnect(); invalidateBoardSession(); }
        session.synced = false;
        offlineBootstrapStarted = true;
        setConnected(false);
        setReady(false);
        setConnectionStatus("error");
        setConnectionError("登入或訪客工作階段已失效，請重新載入網頁。");
        return;
      }
      if (event?.code === 4404) {
        if (demoRoom) provider.shouldConnect = false;
        setConnected(false);
        session.synced = false;
        setBoardDeleted(true);
        setReady(false);
        setConnectionStatus("error");
        setConnectionError(demoRoom ? "範例房間已過期或伺服器已重啟。可返回範例白板，從本機備份繼續。" : "此共用白板已被刪除；目前已停止協作與儲存。請返回白板清單。");
        return;
      }
      const wasClean = event?.wasClean ?? false;
      setConnectionStatus(wasClean ? "disconnected" : "error");
      if (serverBoard && event?.code === 1011) {
        setConnectionError("暫時無法確認白板權限，請稍後重試。");
        window.dispatchEvent(new Event(metadataChanged));
      } else if (!wasClean) setConnectionError(connectionErrorMessage);
      if (demoRoom) void getDemoRoom(demoRoom.id,demoRoom.token).catch(error=>{
        if ((error as {status?:number}).status !== 404 || disposed) return;
        terminalClose=true;provider.disconnect();session.synced=false;setConnected(false);setReady(false);setBoardDeleted(true);setConnectionStatus('error');
        setConnectionError('範例房間已不存在或過期。請重新開啟分享網址，從本機備份恢復。');
      });
      bootstrapOfflineDocument();
    };
    let previouslyConnected = false;
    const onStatus = ({ status }: { status: string }) => {
      if (disposed) return;
      report("provider.status", {status});
      if(status==="connected"){if(previouslyConnected)report("provider.reconnected");previouslyConnected=true;}
      // y-websocket emits disconnected after connection-close. Do not erase
      // the terminal access/recovery error shown by that earlier event.
      if (terminalClose && status !== "connected") return;
      if (quotaRetrying && status !== 'connected') { setConnected(false); return; }
      if (status === 'connected') quotaRetrying = false;
      if (status === "connected") terminalClose = false;
      console.log("[Yjs] WebSocket status:", status, "Room:", roomId);
      setConnected(status === "connected");
      setConnectionStatus(status as CollaborationConnectionStatus);
      if (status === "connected") setConnectionError("");
      else if (serverBoard) resetConfirmation();
      if (templateTest && status !== "connected") setReady(false);
      if (status === "error" || status === "disconnected") bootstrapOfflineDocument();
    };
    provider.on("status", onStatus);
    provider.on("connection-error", onConnectionError);
    provider.on("connection-close", onConnectionClose);

    const onDocUpdate = (_: Uint8Array, origin: unknown, _doc: Y.Doc, transaction: Y.Transaction) => {
      if (tracker && origin !== "bootstrap" && (origin !== provider || session.synced)) {
        tracker.change(); refreshDurability();
        clearTimeout(confirmTimer);
        confirmTimer = setTimeout(requestConfirmation, 120);
      }
      const changes: ReadonlyMap<unknown, unknown> = transaction.changedParentTypes;
      if (changes.has(comments) && !changes.has(nodes) && !changes.has(edges) &&
        !(groups && changes.has(groups)) && !changes.has(metadata)) return;
      if (origin === localOrigin || origin === "bootstrap") return;
      if (serverBoard && !session.synced) return;
      if (!templatesEnabled && !session.synced) return;
      if (!session.synced && provider.synced) {
        completeSync();
        if (session.synced) return;
      }
      const graph = readGraph(session);
      if (session.synced && (!localOnly || templateTest)) rememberWorkflowInitialization(workflowId, graph, templateTest);
      callbackRef.current(graph);
    };
    doc.on("update", onDocUpdate);

    const completeSync = () => {
      if (!provider.synced) return;
      if (demoRoom) {
        if (!metadata.get('initialized')) {setConnectionError('範例房間資料不完整，已停止編輯。');setReady(false);return;}
        session.synced = true;
        callbackRef.current(readGraph(session));
        setReady(true);updatePresence();return;
      }
      if (serverBoard) {
        if (!metadata.get("initialized")) {
          setConnectionError("伺服器協作文件尚未初始化；為保護資料，已停止編輯。");
          setReady(false); return;
        }
        session.synced = true;
        tracker?.synced(); refreshDurability();
        callbackRef.current(readGraph(session));
        setReady(true); updatePresence();
        queueMicrotask(requestConfirmation);
        return;
      }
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
      if (!localOnly || templateTest) rememberWorkflowInitialization(workflowId, graph, templateTest);
      callbackRef.current(graph);
      if (!templatesEnabled) undoManager.clear();
      persistSnapshot();
      setReady(true);
      updatePresence();
    };
    session.completeSync = completeSync;
    const onSync = (isSynced: boolean) => { if (isSynced) { report("provider.sync"); completeSync(); } };
    provider.on('sync', onSync);
    if (!localOnly) provider.connect();
    if (localOnly) {
      setConnectionStatus("disabled");
      setConnectionError("");
      bootstrapOfflineDocument();
    }
    completeSync();

    return () => {
      report("provider.destroyed");
      window.removeEventListener("online",network); window.removeEventListener("offline",network);
      document.removeEventListener("visibilitychange",visibility);
      navigation.abort();
      disposed = true; clearConfirmationTimers(); retry.dispose();
      window.removeEventListener("beforeunload", warnBeforeUnload);
      document.removeEventListener("click", guardNavigation, true);
      sessionRef.current = null;
      window.removeEventListener("storage", onStorageChange);
      window.removeEventListener(accountChanged, publishDisplayName);
      provider.awareness.off("change", updatePresence);
      provider.off("sync", onSync);
      provider.off("connection-error", onConnectionError);
      provider.off("connection-close", onConnectionClose);
      provider.off("status", onStatus);
      doc.off("update", onDocUpdate);
      provider.destroy();
      undoManager.destroy();
      doc.off("update", persistSnapshot);
      templateSettings?.unobserve(updateTemplateOrigin);
      doc.destroy();
    };
  }, [active, templateTest, templatesEnabled, workflowId, localOnly, serverBoard, demoRoom?.id, demoRoom?.token, viewerProjection, confirmNavigation]);

  useEffect(() => {
    if (!demoRoom?.nickname) return;
    const awareness = sessionRef.current?.provider.awareness;
    const user = awareness?.getLocalState()?.user;
    if (user && user.name !== demoRoom.nickname)
      awareness?.setLocalStateField("user", { ...user, name: demoRoom.nickname });
  }, [demoRoom?.nickname]);

  useEffect(() => {
    // 44xx closes disable y-websocket's auto-reconnect. Reuse this document
    // (including unconfirmed edits) only after membership and role verification.
    // A role change has already replaced the projection in the effect above.
    const session = sessionRef.current;
    if (!session?.awaitingAccess) return;
    session.awaitingAccess = false;
    session.provider.connect();
  }, [recoveryKey]);

  useEffect(() => {
    if (templatesEnabled && enabled) sessionRef.current?.completeSync?.();
  }, [enabled, templateTest, templatesEnabled, workflowId]);

  const publish = useCallback(
    (next: Graph, previous?: Graph) => {
      if (mayWrite && !mayWrite()) return;
      const session = sessionRef.current;
      if (demoRoom?.role === 'viewer') return;
      if (session && (serverBoard || templatesEnabled || localOnly || demoRoom) && previous) {
        if ((serverBoard || demoRoom) && !session.synced) return;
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
      if (!localOnly || templateTest) rememberWorkflowInitialization(workflowId, next, templateTest);
    },
    [mayWrite, templateTest, templatesEnabled, workflowId, localOnly, serverBoard, demoRoom?.id, demoRoom?.role],
  );

  const stopCapture = useCallback(
    () => sessionRef.current?.undoManager.stopCapturing(),
    [],
  );
  const undo = useCallback(() => {
    if (mayWrite && !mayWrite()) return;
    const session = sessionRef.current;
    if (!session?.synced) return;
    const manager = session.undoManager;
    if (historyGuard && !historyGuard.current(readGraph(session), previewHistory(session.doc, manager, 'undo', Boolean(session.groups)) as Graph)) return;
    manager.stopCapturing();
    manager.undo();
    manager.stopCapturing();
  }, [historyGuard, mayWrite]);
  const redo = useCallback(() => {
    if (mayWrite && !mayWrite()) return;
    const session = sessionRef.current;
    if (!session?.synced) return;
    const manager = session.undoManager;
    if (historyGuard && !historyGuard.current(readGraph(session), previewHistory(session.doc, manager, 'redo', Boolean(session.groups)) as Graph)) return;
    manager.stopCapturing();
    manager.redo();
    manager.stopCapturing();
  }, [historyGuard, mayWrite]);
  const lastCursor = useRef(0);
  const publishCursor = useCallback((cursor: { x: number; y: number } | null) => {
    const session = sessionRef.current;
    if (!session?.provider.wsconnected || localOnly || templateTest) return;
    if (cursor && Date.now() - lastCursor.current < 70) return;
    lastCursor.current = Date.now();
    session.provider.awareness.setLocalStateField("cursor", cursor);
  }, [localOnly, templateTest]);
  const saveSnapshot = useCallback(() => sessionRef.current?.persistSnapshot?.() ?? false, []);

  const requestConfirmation = useCallback(() => sessionRef.current?.requestConfirmation?.(), []);
  const isDurablySaved = useCallback(() => sessionRef.current?.tracker?.saved ?? false, []);
  const getExecutionVersion = useCallback(async (signal?: AbortSignal) => {
    const session = sessionRef.current;
    if (!session?.tracker || !session.synced) throw Error("協作文件尚未完成同步，未啟動執行。");
    return awaitExecutionVersion({ tracker: session.tracker, requestConfirmation: () => session.requestConfirmation?.(), isCurrent: () => sessionRef.current === session, signal });
  }, []);
  return {
    durability,
    getExecutionVersion,
    requestConfirmation,
    isDurablySaved,
    ready,
    boardDeleted,
    commentStore,
    connected,
    connectionStatus,
    connectionError,
    roomId,
    createdFromTemplate,
    snapshotError,
    saveSnapshot,
    collaborators,
    publishCursor,
    publish,
    stopCapture,
    undo,
    redo,
  };
}
