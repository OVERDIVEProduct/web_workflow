import { randomUUID } from "node:crypto";

const sourceItemId = Symbol("workflow.sourceItemId");

export function ensureWorkflowItemIds(items) {
  return items.map((item) => item.itemId
    ? item
    : { ...item, itemId: randomUUID() });
}

export function markItemOutputSource(item, inputItemId) {
  if (typeof inputItemId === "string" && inputItemId) {
    Object.defineProperty(item, sourceItemId, { value: inputItemId });
  }
  return item;
}

export function linkNodeOutputs(outputs, inputItems, context) {
  const inputIds = new Set(inputItems.map((item) => item.itemId).filter(Boolean));
  const source = context.sourceContext;
  const hasSource = source && typeof source.workflowId === "string" && source.workflowId &&
    typeof source.runId === "string" && source.runId &&
    typeof source.nodeRunId === "string" && source.nodeRunId &&
    typeof source.nodeId === "string" && source.nodeId &&
    typeof source.outputPort === "string" && source.outputPort;

  return Object.fromEntries(Object.entries(outputs).map(([port, items]) => [
    port,
    items.map((item) => {
      const markedSourceId = item[sourceItemId];
      const candidateId = markedSourceId || item.itemId;
      const parentId = inputIds.has(candidateId) ? candidateId : null;
      const linked = { ...item, itemId: randomUUID() };
      delete linked.lineage;
      if (parentId && hasSource) {
        linked.lineage = [{ ...source, itemId: parentId }];
      } else if (context.isTrigger) {
        linked.lineage = [];
      }
      return linked;
    }),
  ]));
}
