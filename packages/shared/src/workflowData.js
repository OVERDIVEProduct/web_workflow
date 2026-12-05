export function isJsonObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const MAX_ITEM_LINK_ID_LENGTH = 128;
export const MAX_ITEM_LINEAGE_REFERENCES = 64;

function isLinkId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ITEM_LINK_ID_LENGTH;
}

export function validateItemLinkReference(value) {
  return isJsonObject(value) &&
    ['workflowId', 'runId', 'nodeRunId', 'nodeId', 'outputPort', 'itemId']
      .every((key) => Object.hasOwn(value, key) && isLinkId(value[key]));
}

export function validateWorkflowItem(value) {
  if (!isJsonObject(value) || !isJsonObject(value.json)) return false;

  const hasItemId = Object.hasOwn(value, 'itemId');
  if (hasItemId && !isLinkId(value.itemId)) return false;
  if (!Object.hasOwn(value, 'lineage')) return true;
  if (!hasItemId || !Array.isArray(value.lineage) ||
      value.lineage.length > MAX_ITEM_LINEAGE_REFERENCES) return false;
  return value.lineage.every(validateItemLinkReference);
}

export function normalizeItems(value) {
  const entries = Array.isArray(value) ? value : [value];
  return entries.map(entry => ({
    json: structuredClone(isJsonObject(entry) ? entry : { value: entry }),
  }));
}

export function validateWorkflowItems(value, maxItems = Infinity) {
  return Array.isArray(value) && value.length <= maxItems
    && value.every(validateWorkflowItem);
}

export function isInitialItems(value) {
  return isJsonObject(value) || (Array.isArray(value) && value.every(isJsonObject));
}
