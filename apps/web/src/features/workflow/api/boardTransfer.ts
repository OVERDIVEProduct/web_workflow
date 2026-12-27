import { BoardTransferError, type TransferMessage } from "./boardTransferFeedback.ts";
import { remapBoardGraphIds } from "../../../../../../packages/shared/src/boardGraphRemap.js";
import { hasDiscordWebhook, sanitizeTransferUrl, sensitiveHeader, sensitiveKey } from "../../../../../../packages/shared/src/boardTransferUrl.js";
import { markTemplateGraph } from '../../../../../../packages/shared/src/templateAccess.js';
import type { WorkflowEdge, WorkflowNode, TemplateGroup } from "../types/workflow";

export const BOARD_JSON_FORMAT = "overdrive.board";
export const BOARD_JSON_SCHEMA_VERSION = 1;
export const MAX_BOARD_JSON_BYTES = 8 * 1024 * 1024;
const WORKFLOW_NODE_TYPES = new Set(["manualTrigger", "webhookTrigger", "scheduleTrigger", "httpRequest", "discord", "filter", "set", "sort", "limit", "if", "output", "splitOut"]);
const bearerToken = /\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi;
const knownToken = /\b(?:sk|pk|ghp|gho|ghu|ghs|ghr|github_pat|xox[baprs])-[-A-Za-z0-9_]{12,}\b/g;

type RecordValue = Record<string, unknown>;
export type TransferGraph = { nodes: WorkflowNode[]; edges: WorkflowEdge[]; groups?: TemplateGroup[] };
export type BoardSettings = { width?: number; height?: number; pixelRatio?: number };
export type BoardExportModule = { version: number; data: unknown };
export type BoardExportDocument = {
  format: string;
  schemaVersion: number;
  exportedAt: string;
  board: { name: string; settings?: BoardSettings };
  modules: Record<string, BoardExportModule>;
  assets: unknown[];
  references: Array<{ edgeId: string; sourceModule: string; sourceId: string; targetModule: string; targetId: string }>;
};
export type ParsedBoardImport = {
  board: { name: string; settings?: BoardSettings };
  graph: TransferGraph;
  references: BoardExportDocument["references"];
  counts: { canvasObjects: number; workflowNodes: number; edges: number; groups: number };
};

const isRecord = (value: unknown): value is RecordValue =>
  value !== null && typeof value === "object" && !Array.isArray(value);
function fail(key: TransferMessage): never { throw new BoardTransferError(key); }
function moduleOfNode(node: WorkflowNode): "canvas" | "workflow" {
  if (node.type === "stickyNote") return "canvas";
  if (typeof node.type === "string" && WORKFLOW_NODE_TYPES.has(node.type)) return "workflow";
  return fail("transferUnsupportedNode");
}
function validateNode(value: unknown, ids: Set<string>) {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id || ids.has(value.id) ||
      typeof value.type !== "string" || !isRecord(value.position) ||
      !Number.isFinite(value.position.x) || !Number.isFinite(value.position.y) || !isRecord(value.data)) {
    fail("transferInvalidNode");
  }
  ids.add(value.id);
  moduleOfNode(value as unknown as WorkflowNode);
}
function validateEdge(value: unknown, edgeIds: Set<string>, nodeIds: Set<string>) {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id || edgeIds.has(value.id) ||
      typeof value.source !== "string" || typeof value.target !== "string" ||
      !nodeIds.has(value.source) || !nodeIds.has(value.target)) {
    fail("transferInvalidEdge");
  }
  edgeIds.add(value.id);
}
function validateGraph(graph: TransferGraph) {
  if (!isRecord(graph) || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges) ||
      (graph.groups !== undefined && !Array.isArray(graph.groups))) fail("transferInvalidGraph");
  const nodeIds = new Set<string>();
  for (const node of graph.nodes) validateNode(node, nodeIds);
  const edgeIds = new Set<string>();
  for (const edge of graph.edges) validateEdge(edge, edgeIds, nodeIds);
  const groupIds = new Set<string>();
  for (const group of graph.groups ?? []) {
    if (!isRecord(group) || typeof group.id !== "string" || !group.id || groupIds.has(group.id) ||
        typeof group.name !== "string" || !Array.isArray(group.nodeIds) || !Array.isArray(group.edgeIds) ||
        !group.nodeIds.every(id => typeof id === "string" && nodeIds.has(id)) ||
        !group.edgeIds.every(id => typeof id === "string" && edgeIds.has(id))) {
      fail("transferInvalidGroup");
    }
    groupIds.add(group.id);
  }
}
function headerName(value: unknown): string {
  if (!isRecord(value)) return "";
  const candidate = typeof value.name === "string" ? value.name : typeof value.key === "string" ? value.key : "";
  return candidate.trim();
}
function sanitize(value: unknown, includePinnedData: boolean, key = "", fixed = false): unknown {
  if (key && (sensitiveKey.test(key) || hasDiscordWebhook(key))) return undefined;
  if (key === "pinnedData" && !includePinnedData) return undefined;
  if (typeof value === "string") {
    if (hasDiscordWebhook(value)) return "";
    let result = value.replace(bearerToken, "Bearer [REDACTED]").replace(knownToken, "[REDACTED]");
    if (/(?:url|uri|endpoint)/i.test(key)) result = sanitizeTransferUrl(result, fixed);
    return result;
  }
  if (Array.isArray(value)) {
    const parameter = ["headers", "query"].includes(key.toLowerCase());
    return (parameter ? value.filter(item => !sensitiveHeader.test(headerName(item)) && !sensitiveKey.test(headerName(item))) : value)
      .map(item => sanitize(item, includePinnedData, parameter ? "" : key)).filter(item => item !== undefined);
  }
  if (!isRecord(value)) return value;
  if (key.toLowerCase() === "headers") {
    if (Array.isArray(value)) {
      return value.filter(item => !sensitiveHeader.test(headerName(item))).map(item => sanitize(item, includePinnedData));
    }
    return Object.fromEntries(Object.entries(value)
      .filter(([name]) => !sensitiveHeader.test(name))
      .map(([name, item]) => [name, sanitize(item, includePinnedData, name, name === "url" && value.urlMode === "fixed")])
      .filter(([, item]) => item !== undefined));
  }
  return Object.fromEntries(Object.entries(value)
    .filter(([name]) => !(name === "pinnedData" && !includePinnedData) && !sensitiveKey.test(name))
    .map(([name, item]) => [name, sanitize(item, includePinnedData, name, name === "url" && value.urlMode === "fixed")])
    .filter(([, item]) => item !== undefined));
}
function assertNoSensitiveData(value: unknown, key = "", fixed = false) {
  if (key && (sensitiveKey.test(key) || hasDiscordWebhook(key))) fail("transferSensitiveData");
  if (typeof value === "string") {
    const containsToken = bearerToken.test(value) || knownToken.test(value);
    bearerToken.lastIndex = 0;
    knownToken.lastIndex = 0;
    if (containsToken || hasDiscordWebhook(value)) fail("transferSensitiveData");
    if (/(?:url|uri|endpoint)/i.test(key) && sanitizeTransferUrl(value, fixed) !== value) {
      fail("transferSensitiveData");
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (["headers", "query"].includes(key.toLowerCase()) && (sensitiveHeader.test(headerName(item)) || sensitiveKey.test(headerName(item)))) {
        fail("transferSensitiveData");
      }
      assertNoSensitiveData(item, key);
    }
    return;
  }
  if (isRecord(value)) {
    if (key.toLowerCase() === "headers") {
      for (const name of Object.keys(value)) if (sensitiveHeader.test(name)) fail("transferSensitiveData");
    }
    for (const [name, item] of Object.entries(value)) assertNoSensitiveData(item, name, name === "url" && value.urlMode === "fixed");
  }
}
function splitGraph(graph: TransferGraph) {
  const canvasNodes = graph.nodes.filter(node => moduleOfNode(node) === "canvas");
  const workflowNodes = graph.nodes.filter(node => moduleOfNode(node) === "workflow");
  const canvasIds = new Set(canvasNodes.map(node => node.id));
  const canvasConnections = graph.edges.filter(edge => canvasIds.has(edge.source) || canvasIds.has(edge.target));
  const workflowEdges = graph.edges.filter(edge => !canvasIds.has(edge.source) && !canvasIds.has(edge.target));
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const references = graph.edges.flatMap(edge => {
    const sourceModule = moduleOfNode(byId.get(edge.source)!);
    const targetModule = moduleOfNode(byId.get(edge.target)!);
    return sourceModule === targetModule ? [] : [{
      edgeId: edge.id, sourceModule, sourceId: edge.source, targetModule, targetId: edge.target,
    }];
  });
  return {
    canvas: { objects: canvasNodes, connections: canvasConnections, groups: graph.groups ?? [] },
    workflow: { nodes: workflowNodes, edges: workflowEdges },
    references,
  };
}
function validateCanvas(data: unknown) {
  if (!isRecord(data) || !Array.isArray(data.objects) || !Array.isArray(data.connections) || !Array.isArray(data.groups)) {
    fail("transferInvalidModule");
  }
}
function validateWorkflow(data: unknown) {
  if (!isRecord(data) || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) fail("transferInvalidModule");
}
type ModuleCodec = { version: number; validate(data: unknown): void; migrate(data: unknown, version: number): unknown };
const moduleRegistry = new Map<string, ModuleCodec>([
  ["canvas", { version: 1, validate: validateCanvas, migrate(data, version) { if (version !== 1) fail("transferUnsupportedModuleVersion"); return data; } }],
  ["workflow", { version: 1, validate: validateWorkflow, migrate(data, version) { if (version !== 1) fail("transferUnsupportedModuleVersion"); return data; } }],
]);
function safeSettings(settings?: BoardSettings): BoardSettings | undefined {
  if (!settings) return undefined;
  const result: BoardSettings = {};
  for (const key of ["width", "height", "pixelRatio"] as const) {
    const value = settings[key];
    if (value !== undefined) {
      if (!Number.isFinite(value) || value <= 0 || value > 100000) fail("transferInvalidBoard");
      result[key] = value;
    }
  }
  return Object.keys(result).length ? result : undefined;
}
export function exportBoardJson(options: {
  boardName: string;
  graph: TransferGraph;
  settings?: BoardSettings;
  includePinnedData?: boolean;
}): BoardExportDocument {
  const boardName = options.boardName.trim();
  if (!boardName || boardName.length > 120) fail("transferInvalidBoard");
  if (hasDiscordWebhook(boardName)) fail("transferSensitiveData");
  validateGraph(options.graph);
  const parts = splitGraph(options.graph);
  const includePins = options.includePinnedData === true;
  const canvas = sanitize(parts.canvas, includePins);
  const workflow = sanitize(parts.workflow, includePins) as typeof parts.workflow;
  // A backup keeps the message settings, never a binding to the sender's account.
  for (const node of workflow.nodes) {
    if (node.type === "discord" && node.data.config) {
      delete node.data.config.connectionId;
      delete node.data.config.memberIds;
      delete node.data.config.mentionMode;
    }
  }
  const safeBoardSettings = safeSettings(options.settings);
  const document: BoardExportDocument = {
    format: BOARD_JSON_FORMAT,
    schemaVersion: BOARD_JSON_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    board: { name: boardName, ...(safeBoardSettings ? { settings: safeBoardSettings } : {}) },
    modules: {
      canvas: { version: moduleRegistry.get("canvas")!.version, data: canvas },
      workflow: { version: moduleRegistry.get("workflow")!.version, data: workflow },
    },
    assets: [],
    references: sanitize(parts.references, false) as typeof parts.references,
  };
  if (new TextEncoder().encode(JSON.stringify(document)).byteLength > MAX_BOARD_JSON_BYTES) fail("transferExportTooLarge");
  return document;
}
function requireEnvelope(value: unknown): { version: number; data: unknown } {
  if (!isRecord(value) || !Number.isInteger(value.version) || !("data" in value)) {
    fail("transferInvalidModule");
  }
  return { version: Number(value.version), data: value.data };
}
function referencesFor(graph: TransferGraph) { return splitGraph(graph).references; }
export function parseBoardJson(text: string): ParsedBoardImport {
  if (typeof text !== "string" || new TextEncoder().encode(text).byteLength > MAX_BOARD_JSON_BYTES) fail("transferImportTooLarge");
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { fail("transferInvalidJson"); }
  if (!isRecord(raw)) fail("transferInvalidDocument");
  const allowedKeys = new Set(["format", "schemaVersion", "exportedAt", "board", "modules", "assets", "references"]);
  if (Object.keys(raw).some(key => !allowedKeys.has(key))) fail("transferInvalidDocument");
  if (raw.format !== BOARD_JSON_FORMAT) fail("transferInvalidFormat");
  if (raw.schemaVersion !== BOARD_JSON_SCHEMA_VERSION) fail("transferUnsupportedVersion");
  if (typeof raw.exportedAt !== "string" || !Number.isFinite(Date.parse(raw.exportedAt))) fail("transferInvalidDocument");
  if (!isRecord(raw.board) || Object.keys(raw.board).some(key => !["name", "settings"].includes(key)) ||
      typeof raw.board.name !== "string" || !raw.board.name.trim() || raw.board.name.length > 120) {
    fail("transferInvalidBoard");
  }
  const settings = raw.board.settings;
  if (settings !== undefined && !isRecord(settings)) fail("transferInvalidBoard");
  if (settings && Object.keys(settings).some(key => !["width", "height", "pixelRatio"].includes(key))) fail("transferInvalidBoard");
  const cleanSettings = settings ? safeSettings(settings as BoardSettings) : undefined;
  if (!isRecord(raw.modules)) fail("transferInvalidModule");
  for (const type of ["canvas", "workflow"]) if (!(type in raw.modules)) fail("transferInvalidModule");
  for (const type of Object.keys(raw.modules)) if (!moduleRegistry.has(type)) fail("transferUnsupportedModule");
  const modules: Record<string, BoardExportModule> = {};
  for (const type of Object.keys(raw.modules)) {
    const envelope = requireEnvelope(raw.modules[type]);
    const codec = moduleRegistry.get(type)!;
    const data = codec.migrate(envelope.data, envelope.version);
    codec.validate(data);
    modules[type] = { version: codec.version, data };
  }
  if (!Array.isArray(raw.assets) || raw.assets.length !== 0) fail("transferUnsupportedAssets");
  if (!Array.isArray(raw.references)) fail("transferInvalidReferences");
  assertNoSensitiveData(raw);
  const canvas = modules.canvas.data as { objects: WorkflowNode[]; connections: WorkflowEdge[]; groups: TemplateGroup[] };
  const workflow = modules.workflow.data as { nodes: WorkflowNode[]; edges: WorkflowEdge[] };
  const graph: TransferGraph = {
    nodes: [...canvas.objects, ...workflow.nodes],
    edges: [...canvas.connections, ...workflow.edges],
    groups: canvas.groups,
  };
  validateGraph(graph);
  for (const node of graph.nodes) {
    if (node.type !== "discord") continue;
    const { connectionId, memberIds, mentionMode } = node.data.config ?? {};
    if (connectionId || (mentionMode !== undefined && mentionMode !== "none") ||
        (memberIds !== undefined && (!Array.isArray(memberIds) || memberIds.length)))
      fail("transferSensitiveData");
  }
  const split = splitGraph(graph);
  const canvasEdgeIds = new Set(split.canvas.connections.map(edge => edge.id));
  const workflowEdgeIds = new Set(split.workflow.edges.map(edge => edge.id));
  if (canvas.objects.some(node => moduleOfNode(node) !== "canvas") || workflow.nodes.some(node => moduleOfNode(node) !== "workflow") ||
      canvas.connections.some(edge => !canvasEdgeIds.has(edge.id)) ||
      workflow.edges.some(edge => !workflowEdgeIds.has(edge.id))) fail("transferInvalidModule");
  const references = referencesFor(graph);
  const referenceKey = (item: BoardExportDocument["references"][number]) =>
    [item.edgeId, item.sourceModule, item.sourceId, item.targetModule, item.targetId].join("\u0000");
  const supplied = raw.references as BoardExportDocument["references"];
  if (supplied.some(item => !isRecord(item) ||
      (["edgeId", "sourceModule", "sourceId", "targetModule", "targetId"] as const).some(key => typeof (item as Record<string, unknown>)[key] !== "string"))) {
    fail("transferInvalidReferences");
  }
  const expectedSet = new Set(references.map(referenceKey));
  const suppliedSet = new Set(supplied.map(item => referenceKey(item as BoardExportDocument["references"][number])));
  if (supplied.length !== suppliedSet.size || expectedSet.size !== suppliedSet.size || [...expectedSet].some(item => !suppliedSet.has(item))) {
    fail("transferInvalidReferences");
  }
  return {
    board: { name: raw.board.name.trim(), ...(cleanSettings ? { settings: cleanSettings } : {}) },
    graph,
    references,
    counts: {
      canvasObjects: canvas.objects.length, workflowNodes: workflow.nodes.length,
      edges: graph.edges.length, groups: (graph.groups ?? []).length,
    },
  };
}

/** The actual downloaded bytes must also fit the import limit. */
export function serializeBoardDownload(document: BoardExportDocument): string {
  const compact = JSON.stringify(document);
  if (new TextEncoder().encode(compact).byteLength > MAX_BOARD_JSON_BYTES) fail("transferExportTooLarge");
  const pretty = JSON.stringify(document, null, 2);
  return new TextEncoder().encode(pretty).byteLength <= MAX_BOARD_JSON_BYTES ? pretty : compact;
}

export function remapImportedGraph(graph: TransferGraph): TransferGraph {
  validateGraph(graph);
  const out = markTemplateGraph(remapBoardGraphIds(graph), 'imported');
  validateGraph(out); return out;
}
