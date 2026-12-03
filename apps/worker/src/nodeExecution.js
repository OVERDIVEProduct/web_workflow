import { nodeRegistry } from "./nodes/registry.js";
import { MAX_ITEMS } from "./executionLimits.js";

export async function executeNode(node, inputItems, {
  runId,
  signal,
  fetchImpl,
  reportHttp,
  allowAnyHost = false,
} = {}) {
  const definition = nodeRegistry[node.type];
  if (!definition) throw Error(`Unsupported node: ${node.type}`);
  return definition.invoke({
    node,
    config: node.data?.config || {},
    inputItems,
    runId,
    signal,
    fetchImpl,
    reportHttp,
    allowAnyHost,
    maxItems: MAX_ITEMS,
  });
}
