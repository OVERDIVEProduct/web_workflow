import { randomUUID } from "node:crypto";
import { validateWorkflowItems } from "../../../packages/shared/src/workflowData.js";
import { nodeKinds } from "./nodes/registry.js";
import { createExecutionScope } from "./executionCancellation.js";
import { executeNode } from "./nodeExecution.js";
import { MAX_ITEMS, WORKFLOW_TIMEOUT_MS } from "./executionLimits.js";
import { publicHttpFetch } from "./publicHttp.js";

const clone = (value) => structuredClone(value);
const NODE_TYPES = new Set(nodeKinds);

// Execute one node without adding downstream work to the workflow scheduler.
export async function runNodeStep(node, inputItems = [], {
  signal,
  fetchImpl = publicHttpFetch,
  runId = randomUUID(),
  allowAnyHost = false,
  usePinnedData = false,
} = {}) {
  if (!node || !NODE_TYPES.has(node.type)) throw Error("Unsupported step node type");
  if (!validateWorkflowItems(inputItems, MAX_ITEMS)) throw Error("Invalid input items");
  const snapshot = clone(node);
  const nodeRunId = randomUUID();
  const execution = createExecutionScope(signal, WORKFLOW_TIMEOUT_MS);
  const start = Date.now();
  const httpResponses = [];
  try {
    const outputItemsByPort = await executeNode(snapshot, clone(inputItems), {
      runId,
      nodeRunId,
      itemLinking: false,
      usePinnedData,
      signal: execution.signal,
      fetchImpl,
      allowAnyHost,
      reportHttp: (response) => httpResponses.push(response),
    });
    if (execution.signal.aborted) throw Error("Step cancelled or timed out");
    return {
      id: nodeRunId,
      nodeId: node.id,
      status: "success",
      inputItems: clone(inputItems),
      outputItemsByPort,
      durationMs: Date.now() - start,
      sourceNodeRunId: null,
      sourceEdgeId: null,
      httpResponses,
    };
  } catch (error) {
    return {
      id: nodeRunId,
      nodeId: node.id,
      status: execution.signal.aborted ? "cancelled" : "failed",
      inputItems: clone(inputItems),
      outputItemsByPort: {},
      durationMs: Date.now() - start,
      sourceNodeRunId: null,
      sourceEdgeId: null,
      httpResponses,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    execution.dispose();
  }
}
