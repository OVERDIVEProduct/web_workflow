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
  onEvent = () => {},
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
  const cached = scope ? reusableRuns(snapshot, previousRuns, targetNodeId) : new Map();
  const queued = [{ nodeId: triggerId, inputItems: [], sourceNodeRunId: null, sourceEdgeId: null }];
  const run = {
    id: runId,
    workflowId: snapshot.id,
    targetNodeId,
    status: "running",
    startedAt: new Date().toISOString(),
    snapshot,
    nodeRuns: [],
    error: null,
  };
  const notify = () => onEvent(clone({ ...run, nodeRuns: run.nodeRuns }));
  notify();
  const execution = createExecutionScope(signal, WORKFLOW_TIMEOUT_MS);
  try {
    await scheduleWorkflow({
      run,
      nodes,
      edges,
      queued,
      cached,
      signal: execution.signal,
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
    execution.dispose();
    run.finishedAt = new Date().toISOString();
    notify();
  }
  return run;
}
