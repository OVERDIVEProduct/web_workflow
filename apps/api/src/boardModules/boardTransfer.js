import { remapBoardGraphIds } from "../../../../packages/shared/src/boardGraphRemap.js";
import { hasDiscordWebhook, sanitizeTransferUrl, sensitiveHeader, sensitiveKey } from "../../../../packages/shared/src/boardTransferUrl.js";
import { randomUUID } from "node:crypto";
import { mergeReactFlowBoardGraph, splitReactFlowBoardGraph } from "./reactFlowBoardGraph.js";

export const BOARD_JSON_FORMAT = "overdrive.board";
export const BOARD_JSON_SCHEMA_VERSION = 1;
export const MAX_BOARD_JSON_BYTES = 8 * 1024 * 1024;

const bearerToken = /\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi;
const knownToken = /\b(?:sk|pk|ghp|gho|ghu|ghs|ghr|github_pat|xox[baprs])-[-A-Za-z0-9_]{12,}\b/g;

function fail(message, status = 400) { throw Object.assign(new Error(message), { status, code: "INVALID_BOARD_TRANSFER" }); }
function isRecord(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function headerName(value) {
  if (!isRecord(value)) return "";
  return String(value.name ?? value.key ?? "").trim();
}
function safeSettings(value) {
  if (value === undefined) return undefined;
  if (!isRecord(value) || Object.keys(value).some(key => !["width", "height", "pixelRatio"].includes(key))) fail("白板設定格式無效。");
  const settings = {};
  for (const key of ["width", "height", "pixelRatio"]) if (value[key] !== undefined) {
    if (!Number.isFinite(value[key]) || value[key] <= 0 || value[key] > 100000) fail("白板設定數值超出允許範圍。");
    settings[key] = value[key];
  }
  return Object.keys(settings).length ? settings : undefined;
}
function sanitize(value, includePins, key = "", fixed = false) {
  if (key && (sensitiveKey.test(key) || hasDiscordWebhook(key))) return undefined;
  if (key === "pinnedData" && !includePins) return undefined;
  if (typeof value === "string") {
    if (hasDiscordWebhook(value)) return "";
    let result = value.replace(bearerToken, "Bearer [REDACTED]").replace(knownToken, "[REDACTED]");
    if (/(?:url|uri|endpoint)/i.test(key)) result = sanitizeTransferUrl(result, fixed);
    return result;
  }
  if (Array.isArray(value)) {
    const list = ["headers", "query"].includes(key.toLowerCase()) ? value.filter(item => !sensitiveHeader.test(headerName(item)) && !sensitiveKey.test(headerName(item))) : value;
    return list.map(item => sanitize(item, includePins)).filter(item => item !== undefined);
  }
  if (!isRecord(value)) return value;
  if (key.toLowerCase() === "headers") return Object.fromEntries(Object.entries(value)
    .filter(([name]) => !sensitiveHeader.test(name))
    .map(([name, item]) => [name, sanitize(item, includePins, name, name === "url" && value.urlMode === "fixed")]).filter(([, item]) => item !== undefined));
  return Object.fromEntries(Object.entries(value)
    .filter(([name]) => !(name === "pinnedData" && !includePins) && !sensitiveKey.test(name))
    .map(([name, item]) => [name, sanitize(item, includePins, name, name === "url" && value.urlMode === "fixed")]).filter(([, item]) => item !== undefined));
}
function assertSafe(value, key = "", fixed = false) {
  if (key && (sensitiveKey.test(key) || hasDiscordWebhook(key))) fail("JSON 含有不允許匯入的敏感欄位。");
  if (typeof value === "string") {
    const found = bearerToken.test(value) || knownToken.test(value);
    bearerToken.lastIndex = 0; knownToken.lastIndex = 0;
    if (found || hasDiscordWebhook(value)) fail("JSON 含有看起來像憑證的文字。");
    if (/(?:url|uri|endpoint)/i.test(key)) {
      if (sanitizeTransferUrl(value, fixed) !== value) fail("JSON 網址含有認證或敏感查詢參數。");
    }
    return;
  }
  if (Array.isArray(value)) {
    if (["headers", "query"].includes(key.toLowerCase()) && value.some(item => sensitiveHeader.test(headerName(item)) || sensitiveKey.test(headerName(item)))) fail("JSON HTTP 參數含有不允許匯入的憑證欄位。");
    for (const item of value) assertSafe(item, key);
  } else if (isRecord(value)) {
    if (key.toLowerCase() === "headers" && Object.keys(value).some(name => sensitiveHeader.test(name))) fail("JSON HTTP Header 含有不允許匯入的憑證欄位。");
    for (const [name, item] of Object.entries(value)) assertSafe(item, name, name === "url" && value.urlMode === "fixed");
  }
}
function referenceList(graph) {
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  return graph.edges.flatMap(edge => {
    const sourceModule = byId.get(edge.source)?.type === "stickyNote" ? "canvas" : "workflow";
    const targetModule = byId.get(edge.target)?.type === "stickyNote" ? "canvas" : "workflow";
    return sourceModule === targetModule ? [] : [{ edgeId: edge.id, sourceModule, sourceId: edge.source, targetModule, targetId: edge.target }];
  });
}
function sameReferences(left, right) {
  const key = value => [value.edgeId, value.sourceModule, value.sourceId, value.targetModule, value.targetId].join("\0");
  const a = new Set(left.map(key)); const b = new Set(right.map(key));
  return left.length === a.size && right.length === b.size && a.size === b.size && [...a].every(item => b.has(item));
}
export function exportBoardTransfer({ board, graph, includePinnedData = false }) {
  const name = String(board?.name ?? "").trim();
  if (hasDiscordWebhook(name)) fail("白板名稱包含敏感資料。");
  if (!name || name.length > 120) fail("白板名稱必須為 1 至 120 個字元。");
  splitReactFlowBoardGraph(graph);
  const cleanGraph = sanitize(graph, includePinnedData);
  for (const node of cleanGraph.nodes) {
    if (node.type === 'discord' && node.data?.config) {
      delete node.data.config.connectionId;
      delete node.data.config.memberIds;
      delete node.data.config.mentionMode;
    }
  }
  const modules = splitReactFlowBoardGraph(cleanGraph);
  const document = {
    format: BOARD_JSON_FORMAT,
    schemaVersion: BOARD_JSON_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    board: { name, ...(safeSettings(board.settings) ? { settings: safeSettings(board.settings) } : {}) },
    modules: { canvas: { version: 1, data: modules.canvas }, workflow: { version: 1, data: modules.workflow } },
    assets: [],
    references: referenceList(cleanGraph),
  };
  if (Buffer.byteLength(JSON.stringify(document), "utf8") > MAX_BOARD_JSON_BYTES) fail("匯出檔超過 8 MB 上限.", 413);
  return document;
}
export async function parseBoardTransfer(document, registry) {
  if (!isRecord(document)) fail("JSON 最外層必須是物件。");
  if (Buffer.byteLength(JSON.stringify(document), "utf8") > MAX_BOARD_JSON_BYTES) fail("匯入檔超過 8 MB 上限。", 413);
  const allowed = new Set(["format", "schemaVersion", "exportedAt", "board", "modules", "assets", "references"]);
  if (Object.keys(document).some(key => !allowed.has(key))) fail("JSON 含有不支援的最外層欄位。");
  if (document.format !== BOARD_JSON_FORMAT || document.schemaVersion !== BOARD_JSON_SCHEMA_VERSION) fail("白板 JSON 格式或版本不支援。", 422);
  if (typeof document.exportedAt !== "string" || !Number.isFinite(Date.parse(document.exportedAt))) fail("匯出時間格式無效。");
  if (!isRecord(document.board) || Object.keys(document.board).some(key => !["name", "settings"].includes(key)) ||
      typeof document.board.name !== "string" || !document.board.name.trim() || document.board.name.length > 120) fail("白板基本資料格式無效。");
  if (!isRecord(document.modules) || Object.keys(document.modules).some(type => !["canvas", "workflow"].includes(type)) ||
      !document.modules.canvas || !document.modules.workflow) fail("JSON 含未知或缺少必要模組。");
  if (!Array.isArray(document.assets) || document.assets.length) fail("此版本不支援內嵌 assets。");
  if (!Array.isArray(document.references)) fail("references 必須是陣列。");
  assertSafe(document);
  const imported = {};
  for (const type of ["canvas", "workflow"]) {
    const envelope = document.modules[type];
    if (!isRecord(envelope) || envelope.version !== 1 || !("data" in envelope)) fail("模組版本或資料格式不支援。", 422);
    const adapter = registry.validateEnvelope({ type, schemaVersion: envelope.version, data: envelope.data });
    imported[type] = adapter.import ? await adapter.import(envelope.data) : { data: structuredClone(envelope.data) };
  }
  const graph = mergeReactFlowBoardGraph(imported.canvas.data, imported.workflow.data);
  for (const node of graph.nodes) {
    if (node.type !== 'discord' || !node.data?.config) continue;
    const { connectionId, memberIds, mentionMode } = node.data.config;
    if (connectionId || memberIds?.length || (mentionMode !== undefined && mentionMode !== 'none'))
      fail("JSON 含有不允許匯入的敏感欄位。");
  }
  const modules = splitReactFlowBoardGraph(graph);
  const canvas = imported.canvas.data, workflow = imported.workflow.data;
  const canvasEdgeIds = new Set(modules.canvas.connections.map(edge => edge.id));
  const workflowEdgeIds = new Set(modules.workflow.edges.map(edge => edge.id));
  if (canvas.objects.some(node => node.type !== "stickyNote") || workflow.nodes.some(node => node.type === "stickyNote") ||
      canvas.connections.some(edge => !canvasEdgeIds.has(edge.id)) || workflow.edges.some(edge => !workflowEdgeIds.has(edge.id))) fail("白板物件或連線的模組歸屬錯誤。");
  const expected = referenceList(graph);
  if (!document.references.every(ref => isRecord(ref) && ["edgeId","sourceModule","sourceId","targetModule","targetId"].every(key => typeof ref[key] === "string")) ||
      !sameReferences(document.references, expected)) fail("跨模組參照與實際連線不一致。");
  const settings = safeSettings(document.board.settings);
  return { board: { name: document.board.name.trim(), settings }, graph, modules };
}
export function remapBoardGraph(graph) {
  splitReactFlowBoardGraph(graph);
  const out = remapBoardGraphIds(graph, randomUUID);
  splitReactFlowBoardGraph(out);
  return out;
}
