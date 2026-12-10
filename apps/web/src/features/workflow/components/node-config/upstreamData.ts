import { connectableResultPorts } from "../../../../../../../packages/shared/src/filterPorts.js";
import type { SourceRun, StepEntry, ViewerRunGroup } from "./nodeConfigTypes.ts";

export type ViewerEdge = { id: string; source: string; target: string; sourceHandle?: string | null };

// Use the shortest path, not the order in which nodes happened to execute.
export function upstreamDistances(nodeId: string, edges: readonly ViewerEdge[]) {
  const incoming = new Map<string, ViewerEdge[]>();
  for (const edge of edges) {
    if (edge.sourceHandle === "discarded") continue;
    const list = incoming.get(edge.target) ?? [];
    list.push(edge);
    incoming.set(edge.target, list);
  }
  const distances = new Map([[nodeId, 0]]);
  const queue = [nodeId];
  for (const id of queue) for (const edge of incoming.get(id) ?? []) {
    if (distances.has(edge.source)) continue;
    distances.set(edge.source, distances.get(id)! + 1);
    queue.push(edge.source);
  }
  return { ancestors: queue.slice(1), distances };
}

/** A selected run/port is never silently substituted by another run/port. */
export function resolveUpstreamData({ sourceId, sourceRunId, sourcePort, runs, currentRun, edges, nodeId }: {
  sourceId: string; sourceRunId: string; sourcePort: string; runs: readonly SourceRun[];
  currentRun?: StepEntry; edges: readonly ViewerEdge[]; nodeId: string;
}) {
  const sourceRuns = runs.filter(r => r.nodeId === sourceId);
  const sourceRun = sourceRunId ? sourceRuns.find(r => r.id === sourceRunId)
    : sourceRuns.find(r => r.id === currentRun?.sourceNodeRunId) ?? (sourceRuns.length === 1 ? sourceRuns[0] : undefined);
  const ports = sourceRun?.status === "success" ? connectableResultPorts(sourceRun.outputItemsByPort) : [];
  const edge = edges.find(e => e.id === currentRun?.sourceEdgeId && e.source === sourceId && e.target === nodeId);
  const relatedPort = edge && sourceRun?.id === currentRun?.sourceNodeRunId ? edge.sourceHandle || "main" : undefined;
  const activePort = sourcePort ? (ports.includes(sourcePort) ? sourcePort : "")
    : relatedPort && ports.includes(relatedPort) ? relatedPort : ports.length === 1 ? ports[0] : "";
  const items = !sourceId ? currentRun?.inputItems ?? null
    : sourceRun && activePort ? sourceRun.outputItemsByPort[activePort] ?? null : null;
  return { sourceRuns, sourceRun, ports, activePort, items };
}

export function inputEmptyText(sourceId: string, data: ReturnType<typeof resolveUpstreamData>) {
  if (!sourceId) return "尚無實際 INPUT；請先執行到此節點，或選擇上游節點瀏覽資料。";
  if (!data.sourceRuns.length) return "此執行批次沒有該上游節點的紀錄。";
  if (!data.sourceRun) return "請選擇上游 Run；不會自動使用其他執行紀錄。";
  if (data.sourceRun.status !== "success") return `上游 Run 狀態：${data.sourceRun.status}，沒有有效輸出。`;
  if (!data.ports.length) return "此 Run 沒有可供下游使用的輸出端口。";
  return "請選擇上游輸出端口。";
}

export function portLabel(port: string) {
  switch (port) {
    case "main": return "Main";
    case "true": return "True";
    case "false": return "False";
    case "discarded": return "Discarded";
    default: return port;
  }
}

// Changing the target's own conditions makes its OUTPUT stale, not its original INPUT.
export function actualInputIsStale(currentRun: StepEntry | undefined, runs: readonly SourceRun[], staleNodeIds: ReadonlySet<string> | undefined, currentEdges: readonly ViewerEdge[], snapshotEdges: readonly ViewerEdge[]) {
  if (!currentRun?.sourceEdgeId && !currentRun?.sourceNodeRunId) return false;
  const source = runs.find(r => r.id === currentRun.sourceNodeRunId);
  if (!source || staleNodeIds?.has(source.nodeId)) return true;
  const oldEdge = snapshotEdges.find(e => e.id === currentRun.sourceEdgeId);
  const edge = currentEdges.find(e => e.id === currentRun.sourceEdgeId);
  return !oldEdge || !edge || oldEdge.source !== edge.source || oldEdge.target !== edge.target || (oldEdge.sourceHandle || "main") !== (edge.sourceHandle || "main");
}

// Keep workflow batches isolated, including an explicitly selected expired batch.
export function selectViewerRuns({ groups, historyId, defaultGroupId, allNodeRuns, nodeRuns, stepRuns, nodeId, selectedRunId, hide, targetStatus }: {
  groups: readonly ViewerRunGroup[]; historyId: string; defaultGroupId?: string;
  allNodeRuns: SourceRun[]; nodeRuns: StepEntry[]; stepRuns: StepEntry[]; nodeId: string;
  selectedRunId: string; hide: boolean; targetStatus?: string;
}) {
  const group = groups.find(g => g.id === (historyId || defaultGroupId));
  const groupRuns = historyId ? group?.nodeRuns ?? [] : allNodeRuns;
  const targetRuns = historyId ? groupRuns.filter(r => r.nodeId === nodeId) : nodeRuns;
  const runs = [...(historyId ? [] : stepRuns), ...targetRuns].filter(
    (entry, index, entries) => entries.findIndex(other => other.id === entry.id) === index,
  );
  const currentRun = hide ? undefined : selectedRunId ? runs.find(r => r.id === selectedRunId)
    : targetRuns.at(-1) ?? (!historyId && !defaultGroupId && !targetStatus ? stepRuns.at(-1) : undefined);
  return { group, groupRuns, runs, currentRun };
}
