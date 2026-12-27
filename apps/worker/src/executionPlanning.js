import { changedExecutionNodes } from "../../../packages/shared/src/executionGraph.js";

export function planExecutionTarget(graph, triggerId, targetNodeId) {
  const ancestors = new Set([targetNodeId]);
  const incoming = new Map();
  for (const edge of graph.edges) {
    if (!incoming.has(edge.target)) incoming.set(edge.target, []);
    incoming.get(edge.target).push(edge.source);
  }
  for (const id of ancestors) {
    for (const source of incoming.get(id) ?? []) ancestors.add(source);
  }
  if (!ancestors.has(triggerId)) {
    const type = graph.nodes.find(node => node.id === triggerId)?.type;
    const label = type === "manualTrigger" ? "Manual Trigger" : "Trigger";
    throw Error(`目標節點沒有連到 ${label}，請檢查上游連線。`);
  }
  const reachable = new Set([triggerId]);
  const outgoing = new Map();
  for (const edge of graph.edges) {
    if (!ancestors.has(edge.target)) continue;
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, []);
    outgoing.get(edge.source).push(edge.target);
  }
  for (const id of reachable) {
    for (const target of outgoing.get(id) ?? []) reachable.add(target);
  }
  return reachable;
}

// Legacy caches with missing or duplicated item identifiers cannot supply reliable lineage.
function hasStableOutputIds(entry) {
  const output = entry.outputItemsByPort;
  if (!output || typeof output !== "object" || Array.isArray(output)) return false;
  const ids = new Set();
  for (const items of Object.values(output)) {
    if (!Array.isArray(items)) return false;
    for (const item of items) {
      if (typeof item?.itemId !== "string" || !item.itemId || ids.has(item.itemId)) return false;
      ids.add(item.itemId);
    }
  }
  return true;
}

export function reusableRuns(snapshot, previousRuns, targetNodeId, usePinnedData = false) {
  const cached = new Map();
  for (const run of previousRuns) {
    if (run.status !== "success" || run.workflowId !== snapshot.id || Boolean(run.usePinnedData) !== usePinnedData || !run.snapshot) continue;
    const changed = changedExecutionNodes(run.snapshot, snapshot);
    for (const entry of run.nodeRuns) {
      if (entry.status !== "success" || changed.has(entry.nodeId) || entry.nodeId === targetNodeId || !hasStableOutputIds(entry))
        continue;
      const key = JSON.stringify([entry.nodeId, entry.sourceNodeRunId, entry.sourceEdgeId]);
      cached.set(key, { ...entry, runId: entry.runId || run.id });
    }
  }
  return cached;
}
