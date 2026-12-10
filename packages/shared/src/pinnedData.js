import { isJsonObject, validateWorkflowItems } from "./workflowData.js";

export const MAX_PINNED_DATA_BYTES = 262_144;
export const MAX_WORKFLOW_PINNED_DATA_BYTES = 524_288;

export function validatePinnedDataCollection(values) {
  let serialized;
  try { serialized = JSON.stringify(values.filter((value) => value !== undefined)); } catch {
    return "Workflow 釘選資料必須是有效的 JSON";
  }
  if (new TextEncoder().encode(serialized).byteLength > MAX_WORKFLOW_PINNED_DATA_BYTES) {
    return `Workflow 釘選資料總大小不可超過 ${Math.floor(MAX_WORKFLOW_PINNED_DATA_BYTES / 1024)} KB`;
  }
  return null;
}

export function validatePinnedData(value, outputHandles, maxItems = 10_000) {
  if (!isJsonObject(value) || value.version !== 1 || !isJsonObject(value.outputItemsByPort)) {
    return "釘選資料格式無效";
  }
  const ports = Object.keys(value.outputItemsByPort);
  if (ports.some((port) => !outputHandles.includes(port))) return "釘選資料包含不支援的輸出端口";
  if (outputHandles.includes("discarded") && !ports.includes("main")) return "Filter 釘選資料必須包含 Main；Discarded 僅供檢視";
  let totalItems = 0;
  for (const items of Object.values(value.outputItemsByPort)) {
    if (!Array.isArray(items)) return "釘選資料的輸出必須是資料項目陣列";
    totalItems += items.length;
    if (!validateWorkflowItems(items, maxItems)) return "釘選資料包含無效或過多的資料項目";
  }
  if (!ports.length && outputHandles.length) return "釘選資料沒有輸出端口";
  if (totalItems > maxItems) return `釘選資料不可超過 ${maxItems} 筆`;
  let serialized;
  try { serialized = JSON.stringify(value); } catch { return "釘選資料必須是有效的 JSON"; }
  if (typeof serialized !== "string" || new TextEncoder().encode(serialized).byteLength > MAX_PINNED_DATA_BYTES) {
    return `釘選資料大小不可超過 ${Math.floor(MAX_PINNED_DATA_BYTES / 1024)} KB`;
  }
  return null;
}

export function createPinnedData(outputItemsByPort, sourceRunId) {
  return {
    version: 1,
    outputItemsByPort: structuredClone(outputItemsByPort),
    sourceRunId,
    pinnedAt: new Date().toISOString(),
  };
}
