import { nodeRegistry } from "./nodes/registry.js";
import { MAX_ITEMS } from "./executionLimits.js";
import { linkNodeOutputs } from "./itemLineage.js";
import { randomUUID } from "node:crypto";
import { validatePinnedData } from "../../../packages/shared/src/pinnedData.js";

export function getPinnedData(node, usePinnedData) {
  if (node.type === "webhookTrigger" || node.type === "scheduleTrigger" || node.type === "discord") return undefined;
  return usePinnedData ? node.data?.pinnedData : undefined;
}

export async function executeNode(node, inputItems, {
  workflowId,
  runId,
  nodeRunId,
  sourceContext = null,
  nodeRuns = [],
  itemLinking = true,
  usePinnedData = false,
  triggerData,
  signal,
  fetchImpl,
  discordDelivery,
  reportHttp,
  allowAnyHost = false,
} = {}) {
  const definition = nodeRegistry[node.type];
  if (!definition) throw Error(`Unsupported node: ${node.type}`);
  const pinnedData = getPinnedData(node, usePinnedData);
  if (pinnedData !== undefined) {
    const error = validatePinnedData(pinnedData, definition.resultPorts, MAX_ITEMS);
    if (error) throw Error(`Pinned Data 無效：${error}`);
    return Object.fromEntries(Object.entries(pinnedData.outputItemsByPort).map(([port, items]) => [
      port,
      items.map((item) => ({ json: structuredClone(item.json), itemId: randomUUID() })),
    ]));
  }
  const outputs = await definition.invoke({
    node,
    config: node.data?.config || {},
    triggerData,
    inputItems,
    runId,
    expressionContext: { workflowId, itemLookupCache: new Map(), nodeRunMap: new Map(nodeRuns.map((entry) => [entry.id, entry])), sourceContext },
    signal,
    fetchImpl,
    discordDelivery,
    reportHttp,
    allowAnyHost,
    maxItems: MAX_ITEMS,
  });
  if (!itemLinking) return outputs;
  return linkNodeOutputs(outputs, inputItems, {
    workflowId,
    runId,
    nodeRunId,
    nodeId: node.id,
    sourceContext,
    isTrigger: definition.inputHandles.length === 0,
  });
}
