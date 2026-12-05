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
  if (!ancestors.has(triggerId))
    throw Error("目標節點沒有連到 Manual Trigger，請檢查上游連線。");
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

export function reusableRuns(snapshot, previousRuns, targetNodeId) {
  const cached = new Map();
  for (const run of previousRuns) {
    const changed = changedExecutionNodes(run.snapshot, snapshot);
    for (const entry of run.nodeRuns) {
      if (entry.status !== "success" || changed.has(entry.nodeId) || entry.nodeId === targetNodeId)
        continue;
      const key = JSON.stringify([entry.nodeId, entry.sourceNodeRunId, entry.sourceEdgeId]);
      cached.set(key, { ...entry, runId: entry.runId || run.id });
    }
  }
  return cached;
}
