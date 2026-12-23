import { randomUUID } from "node:crypto";
import { publicHttpFetch } from "./publicHttp.js";
import { validateGraph } from "./graphValidation.js";
import { planExecutionTarget, reusableRuns } from "./executionPlanning.js";
import { createExecutionScope } from "./executionCancellation.js";
import { scheduleWorkflow } from "./scheduler.js";
import { executeNode } from "./nodeExecution.js";
import { WORKFLOW_TIMEOUT_MS } from "./executionLimits.js";
import { validatePinnedDataCollection } from "../../../packages/shared/src/pinnedData.js";

const clone = (value) => structuredClone(value);

export async function runWorkflow(graph, {
  triggerId = "trigger-1",
  targetNodeId,
  previousRuns = [],
  signal,
  fetchImpl = publicHttpFetch,
  allowAnyHost = false,
  usePinnedData = false,
  timeoutMs = WORKFLOW_TIMEOUT_MS,
  onEvent,
  immutableEventNodes = false,
  beforeTask,
  runId = randomUUID(),
} = {}) {
  const snapshot = clone(graph);
  if (usePinnedData) {
    const pinError = validatePinnedDataCollection(snapshot.nodes.map((node) => node.data?.pinnedData));
    if (pinError) throw Error(pinError);
  }
  const validation = validateGraph(snapshot, triggerId);
  if (validation.length) throw Error(validation.join("; "));
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const scope = targetNodeId ? planExecutionTarget(snapshot, triggerId, targetNodeId) : null;
  const edges = snapshot.edges
    .filter((edge) => !scope || (scope.has(edge.source) && scope.has(edge.target)))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const cached = scope ? reusableRuns(snapshot, previousRuns, targetNodeId, usePinnedData) : new Map();
  const queued = [{ nodeId: triggerId, inputItems: [], sourceNodeRunId: null, sourceEdgeId: null }];
  const run = {
    id: runId,
    workflowId: snapshot.id,
    usePinnedData,
    targetNodeId,
    status: "running",
    startedAt: new Date().toISOString(),
    snapshot,
    nodeRuns: [],
    error: null,
  };
  // Scheduler can mark a terminal status before final timestamps/error codes are set.
  // Only the internal RunStore consumer opts into sharing snapshots between events.
  const completedSnapshots = immutableEventNodes && onEvent ? new WeakMap() : null;
  const eventGraph = completedSnapshots ? clone(snapshot) : undefined;
  const notify = (final = false) => {
    if (!onEvent || (!final && run.status !== "running")) return;
    if (!completedSnapshots) { onEvent(clone(run)); return; }
    const { nodeRuns, snapshot: _snapshot, ...metadata } = run;
    onEvent({ ...clone(metadata), snapshot: eventGraph, nodeRuns: nodeRuns.map(node => {
      if (node.status === "running") return clone(node);
      let snapshot = completedSnapshots.get(node);
      if (!snapshot) {
        snapshot = clone(node);
        completedSnapshots.set(node, snapshot);
      }
      return snapshot;
    }) });
  };
  notify();
  const execution = createExecutionScope(signal, timeoutMs);
  try {
    await scheduleWorkflow({
      run,
      nodes,
      edges,
      queued,
      cached,
      signal: execution.signal,
      beforeTask,
      notify,
      execute: (node, inputItems, reportHttp, nodeContext) => executeNode(node, inputItems, {
        workflowId: run.workflowId,
        runId,
        ...nodeContext,
        nodeRuns: run.nodeRuns,
        usePinnedData,
        signal: execution.signal,
        fetchImpl,
        reportHttp,
        allowAnyHost,
      }),
    });
    if (run.status === "running") run.status = "success";
  } catch (error) {
    run.status = execution.signal.aborted ? "cancelled" : "failed";
    run.error = error instanceof Error ? error.message : String(error);
  } finally {
    if (execution.timedOut) {
      run.status = "failed";
      run.errorCode = "RUN_TIMEOUT";
      run.error = "工作流程執行逾時。";
    } else if (run.status === "cancelled") {
      run.errorCode = "RUN_CANCELLED";
      run.error ??= "工作流程已取消。";
    } else if (run.status === "failed") run.errorCode = "RUN_FAILED";
    execution.dispose();
    run.finishedAt = new Date().toISOString();
    notify(true);
  }
  return run;
}
