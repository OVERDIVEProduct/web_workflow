export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;
export type JsonObject = { [key: string]: JsonValue };
export interface ItemLinkReference {
  workflowId: string;
  runId: string;
  nodeRunId: string;
  nodeId: string;
  outputPort: string;
  itemId: string;
}
export interface WorkflowItem {
  json: JsonObject;
  /** Stable identity for this item within its execution output. Absent on legacy items. */
  itemId?: string;
  /** Direct source items only; follow the referenced node run to traverse older lineage. */
  lineage?: ItemLinkReference[];
}
export const MAX_ITEM_LINEAGE_REFERENCES: 64;

export function isJsonObject(value: unknown): value is JsonObject;
export function validateItemLinkReference(value: unknown): value is ItemLinkReference;
export function validateWorkflowItem(value: unknown): value is WorkflowItem;
export function normalizeItems(value: JsonValue): WorkflowItem[];
export function validateWorkflowItems(value: unknown, maxItems?: number): value is WorkflowItem[];
export function isInitialItems(value: unknown): value is JsonObject | JsonObject[];
