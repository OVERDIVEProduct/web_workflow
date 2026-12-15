import { remapBoardGraphIds } from "../../../../../../packages/shared/src/boardGraphRemap.js";
import { markTemplateGraph } from '../../../../../../packages/shared/src/templateAccess.js';
import type { WorkflowEdge, WorkflowNode, TemplateGroup } from "../types/workflow";

export const BOARD_JSON_FORMAT = "overdrive.board";
export const BOARD_JSON_SCHEMA_VERSION = 1;
export const MAX_BOARD_JSON_BYTES = 8 * 1024 * 1024;
const WORKFLOW_NODE_TYPES = new Set(["manualTrigger", "httpRequest", "filter", "set", "sort", "limit", "if", "output", "splitOut"]);
const sensitiveKey = /(?:password|passwd|secret|credential|authorization|cookie|private[_-]?key|api[_-]?(?:key|token)|access[_-]?token|refresh[_-]?token|(?:^|[_-])token(?:$|[_-]))/i;
const sensitiveHeader = /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-key|x-auth-token|x-access-token|.*(?:token|secret|api[-_]?key))$/i;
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
function fail(message: string): never { throw new Error(message); }
function moduleOfNode(node: WorkflowNode): "canvas" | "workflow" {
  if (node.type === "stickyNote") return "canvas";
  if (typeof node.type === "string" && WORKFLOW_NODE_TYPES.has(node.type)) return "workflow";
  return fail("白板含有不支援的物件類型：" + String(node.type));
}
function validateNode(value: unknown, ids: Set<string>) {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id || ids.has(value.id) ||
      typeof value.type !== "string" || !isRecord(value.position) ||
      !Number.isFinite(value.position.x) || !Number.isFinite(value.position.y) || !isRecord(value.data)) {
    fail("白板包含格式錯誤或重複的物件 ID。");
  }
  ids.add(value.id);
  moduleOfNode(value as unknown as WorkflowNode);
}
function validateEdge(value: unknown, edgeIds: Set<string>, nodeIds: Set<string>) {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id || edgeIds.has(value.id) ||
      typeof value.source !== "string" || typeof value.target !== "string" ||
      !nodeIds.has(value.source) || !nodeIds.has(value.target)) {
    fail("白板包含格式錯誤、重複 ID 或未連接至有效物件的連線。");
  }
  edgeIds.add(value.id);
}
function validateGraph(graph: TransferGraph) {
  if (!isRecord(graph) || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges) ||
      (graph.groups !== undefined && !Array.isArray(graph.groups))) fail("白板必須包含 nodes 和 edges 陣列。");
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
      fail("白板群組含有無效或不存在的物件參照。");
    }
    groupIds.add(group.id);
  }
}
function headerName(value: unknown): string {
  if (!isRecord(value)) return "";
  const candidate = typeof value.name === "string" ? value.name : typeof value.key === "string" ? value.key : "";
  return candidate.trim();
}
function hasUnsafeUrl(value: string): boolean {
  try { const url = new URL(value); if (url.username || url.password) return true;
    for (const key of url.searchParams.keys()) if (sensitiveKey.test(key) || sensitiveHeader.test(key)) return true;
    return false; } catch { return false; }
}
function sanitizeUrl(value: string): string {
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    for (const key of Array.from(url.searchParams.keys())) {
      if (sensitiveKey.test(key) || sensitiveHeader.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch { return value; }
}
function sanitize(value: unknown, includePinnedData: boolean, key = ""): unknown {
  if (key && sensitiveKey.test(key)) return undefined;
  if (key === "pinnedData" && !includePinnedData) return undefined;
  if (typeof value === "string") {
    let result = value.replace(bearerToken, "Bearer [REDACTED]").replace(knownToken, "[REDACTED]");
    if (/(?:url|uri|endpoint)/i.test(key)) result = sanitizeUrl(result);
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
      .map(([name, item]) => [name, sanitize(item, includePinnedData, name)])
      .filter(([, item]) => item !== undefined));
  }
  return Object.fromEntries(Object.entries(value)
    .filter(([name]) => !(name === "pinnedData" && !includePinnedData) && !sensitiveKey.test(name))
    .map(([name, item]) => [name, sanitize(item, includePinnedData, name)])
    .filter(([, item]) => item !== undefined));
}
function assertNoSensitiveData(value: unknown, key = "") {
  if (key && sensitiveKey.test(key)) fail("JSON 含有不允許匯入的敏感欄位：" + key);
  if (typeof value === "string") {
    const containsToken = bearerToken.test(value) || knownToken.test(value);
    bearerToken.lastIndex = 0;
    knownToken.lastIndex = 0;
    if (containsToken) fail("JSON 含有看起來像憑證的文字，請先移除再匯入。");
    if (/(?:url|uri|endpoint)/i.test(key) && hasUnsafeUrl(value)) {
      fail("JSON 網址含有帳密或敏感查詢參數，請先移除再匯入。");
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (["headers", "query"].includes(key.toLowerCase()) && (sensitiveHeader.test(headerName(item)) || sensitiveKey.test(headerName(item)))) {
        fail("JSON HTTP 參數含有不允許匯入的授權或憑證欄位。");
      }
      assertNoSensitiveData(item, key);
    }
    return;
  }
  if (isRecord(value)) {
    if (key.toLowerCase() === "headers") {
      for (const name of Object.keys(value)) if (sensitiveHeader.test(name)) fail("JSON HTTP 參數含有不允許匯入的授權或憑證欄位。");
    }
    for (const [name, item] of Object.entries(value)) assertNoSensitiveData(item, name);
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
    fail("Canvas 模組資料格式無效。");
  }
}
function validateWorkflow(data: unknown) {
  if (!isRecord(data) || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) fail("Workflow 模組資料格式無效。");
}
type ModuleCodec = { version: number; validate(data: unknown): void; migrate(data: unknown, version: number): unknown };
const moduleRegistry = new Map<string, ModuleCodec>([
  ["canvas", { version: 1, validate: validateCanvas, migrate(data, version) { if (version !== 1) fail("不支援的 Canvas 模組版本：" + version); return data; } }],
  ["workflow", { version: 1, validate: validateWorkflow, migrate(data, version) { if (version !== 1) fail("不支援的 Workflow 模組版本：" + version); return data; } }],
]);
function safeSettings(settings?: BoardSettings): BoardSettings | undefined {
  if (!settings) return undefined;
  const result: BoardSettings = {};
  for (const key of ["width", "height", "pixelRatio"] as const) {
    const value = settings[key];
    if (value !== undefined) {
      if (!Number.isFinite(value) || value <= 0 || value > 100000) fail("白板設定數值超出允許範圍。");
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
  if (!boardName || boardName.length > 120) fail("白板名稱必須為 1 至 120 個字元。");
  validateGraph(options.graph);
  const parts = splitGraph(options.graph);
  const includePins = options.includePinnedData === true;
  const canvas = sanitize(parts.canvas, includePins);
  const workflow = sanitize(parts.workflow, includePins);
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
    references: parts.references,
  };
  if (new TextEncoder().encode(JSON.stringify(document)).byteLength > MAX_BOARD_JSON_BYTES) fail("匯出檔超過 8 MB 上限。");
  return document;
}
function requireEnvelope(value: unknown, moduleType: string): { version: number; data: unknown } {
  if (!isRecord(value) || !Number.isInteger(value.version) || !("data" in value)) {
    fail(moduleType + " 模組缺少 version 或 data。");
  }
  return { version: Number(value.version), data: value.data };
}
function referencesFor(graph: TransferGraph) { return splitGraph(graph).references; }
export function parseBoardJson(text: string): ParsedBoardImport {
  if (typeof text !== "string" || new TextEncoder().encode(text).byteLength > MAX_BOARD_JSON_BYTES) fail("匯入檔超過 8 MB 上限。");
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { fail("檔案不是有效的 JSON。"); }
  if (!isRecord(raw)) fail("JSON 最外層必須是物件。");
  const allowedKeys = new Set(["format", "schemaVersion", "exportedAt", "board", "modules", "assets", "references"]);
  if (Object.keys(raw).some(key => !allowedKeys.has(key))) fail("JSON 含有不支援的最外層欄位。");
  if (raw.format !== BOARD_JSON_FORMAT) fail("檔案格式不是 OVERDRIVE 白板 JSON。");
  if (raw.schemaVersion !== BOARD_JSON_SCHEMA_VERSION) fail("不支援的白板 JSON 版本：" + String(raw.schemaVersion));
  if (typeof raw.exportedAt !== "string" || !Number.isFinite(Date.parse(raw.exportedAt))) fail("匯出時間格式無效。");
  if (!isRecord(raw.board) || Object.keys(raw.board).some(key => !["name", "settings"].includes(key)) ||
      typeof raw.board.name !== "string" || !raw.board.name.trim() || raw.board.name.length > 120) {
    fail("白板基本資料格式無效；匯入檔不得攜帶 Board ID 或權限資料。");
  }
  const settings = raw.board.settings;
  if (settings !== undefined && !isRecord(settings)) fail("白板設定格式無效。");
  if (settings && Object.keys(settings).some(key => !["width", "height", "pixelRatio"].includes(key))) fail("白板設定格式無效。");
  const cleanSettings = settings ? safeSettings(settings as BoardSettings) : undefined;
  if (!isRecord(raw.modules)) fail("modules 必須是模組物件。");
  for (const type of ["canvas", "workflow"]) if (!(type in raw.modules)) fail("缺少必要模組：" + type);
  for (const type of Object.keys(raw.modules)) if (!moduleRegistry.has(type)) fail("無法安全匯入未知模組：" + type);
  const modules: Record<string, BoardExportModule> = {};
  for (const type of Object.keys(raw.modules)) {
    const envelope = requireEnvelope(raw.modules[type], type);
    const codec = moduleRegistry.get(type)!;
    const data = codec.migrate(envelope.data, envelope.version);
    codec.validate(data);
    modules[type] = { version: codec.version, data };
  }
  if (!Array.isArray(raw.assets) || raw.assets.length !== 0) fail("此版本不支援內嵌 assets；檔案中的附件未匯入。");
  if (!Array.isArray(raw.references)) fail("references 必須是陣列。");
  assertNoSensitiveData(raw);
  const canvas = modules.canvas.data as { objects: WorkflowNode[]; connections: WorkflowEdge[]; groups: TemplateGroup[] };
  const workflow = modules.workflow.data as { nodes: WorkflowNode[]; edges: WorkflowEdge[] };
  const graph: TransferGraph = {
    nodes: [...canvas.objects, ...workflow.nodes],
    edges: [...canvas.connections, ...workflow.edges],
    groups: canvas.groups,
  };
  validateGraph(graph);
  const split = splitGraph(graph);
  const canvasEdgeIds = new Set(split.canvas.connections.map(edge => edge.id));
  const workflowEdgeIds = new Set(split.workflow.edges.map(edge => edge.id));
  if (canvas.objects.some(node => moduleOfNode(node) !== "canvas") || workflow.nodes.some(node => moduleOfNode(node) !== "workflow") ||
      canvas.connections.some(edge => !canvasEdgeIds.has(edge.id)) ||
      workflow.edges.some(edge => !workflowEdgeIds.has(edge.id))) fail("白板物件或連線的模組歸屬錯誤。");
  const references = referencesFor(graph);
  const referenceKey = (item: BoardExportDocument["references"][number]) =>
    [item.edgeId, item.sourceModule, item.sourceId, item.targetModule, item.targetId].join("\u0000");
  const supplied = raw.references as BoardExportDocument["references"];
  if (supplied.some(item => !isRecord(item) ||
      (["edgeId", "sourceModule", "sourceId", "targetModule", "targetId"] as const).some(key => typeof (item as Record<string, unknown>)[key] !== "string"))) {
    fail("跨模組參照格式無效。");
  }
  const expectedSet = new Set(references.map(referenceKey));
  const suppliedSet = new Set(supplied.map(item => referenceKey(item as BoardExportDocument["references"][number])));
  if (supplied.length !== suppliedSet.size || expectedSet.size !== suppliedSet.size || [...expectedSet].some(item => !suppliedSet.has(item))) {
    fail("跨模組參照與實際連線不一致。");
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
  if (new TextEncoder().encode(compact).byteLength > MAX_BOARD_JSON_BYTES) fail("匯出檔超過 8 MB 上限。");
  const pretty = JSON.stringify(document, null, 2);
  return new TextEncoder().encode(pretty).byteLength <= MAX_BOARD_JSON_BYTES ? pretty : compact;
}

export function remapImportedGraph(graph: TransferGraph): TransferGraph {
  validateGraph(graph);
  const out = markTemplateGraph(remapBoardGraphIds(graph), 'imported');
  validateGraph(out); return out;
}
