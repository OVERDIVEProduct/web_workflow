import { connectableResultPorts } from "../../../../../../../packages/shared/src/filterPorts.js";
import { validViewerItems } from "../data-viewer/dataViewerUtils.ts";
import type { SourceRun, StepEntry, ViewerRunGroup } from "./nodeConfigTypes.ts";
import { t, workflowStatus } from "../../../preferences/translations.ts";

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

// A preview is never copied into inputItems. Ambiguous routes and invocations
// require a choice, even when only one of them produced non-empty data.
export function directPreview(nodeId: string, edges: readonly ViewerEdge[], runs: readonly SourceRun[],
  stale?: ReadonlySet<string>, recordedEdges?: readonly ViewerEdge[]) {
  const incoming = edges.filter(edge => edge.target === nodeId && edge.sourceHandle !== "discarded");
  if (incoming.length !== 1) return;
  const edge = incoming[0];
  const port = edge.sourceHandle || "main";
  if (stale?.has(edge.source) || edge.source === nodeId) return;
  if (recordedEdges && !recordedEdges.some(old => old.id === edge.id && old.source === edge.source &&
    old.target === nodeId && (old.sourceHandle || "main") === port)) return;
  const matches = runs.filter(r => r.nodeId === edge.source);
  if (matches.length !== 1 || matches[0].status !== "success") return;
  const outputs = matches[0].outputItemsByPort;
  if (!connectableResultPorts(outputs).includes(port) || !validViewerItems(outputs[port])) return;
  return { sourceId: edge.source, sourceRunId: matches[0].id, port };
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

export function inputEmptyText(sourceId: string, data: ReturnType<typeof resolveUpstreamData>, language: "zh-TW" | "en" = "zh-TW") {
  if (!sourceId) return t(language, "workflowInputEmpty");
  if (!data.sourceRuns.length) return t(language, "workflowNoUpstreamRun");
  if (!data.sourceRun) return t(language, "workflowChooseUpstreamRun");
  if (data.sourceRun.status !== "success") return t(language, "workflowUpstreamRunStatus", { status: workflowStatus(language, data.sourceRun.status) });
  if (!data.ports.length) return t(language, "workflowNoAvailablePorts");
  return t(language, "workflowChooseUpstreamPort");
}

export function portLabel(port: string, language: "zh-TW" | "en" = "zh-TW") {
  switch (port) {
    case "main": return t(language, "branchMain");
    case "true": return t(language, "branchTrue");
    case "false": return t(language, "branchFalse");
    case "discarded": return t(language, "branchDiscarded");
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
