import { randomUUID } from "node:crypto";
import { validateWorkflowItems } from "../../../packages/shared/src/workflowData.js";
import { nodeKinds } from "./nodes/registry.js";
import { createExecutionScope } from "./executionCancellation.js";
import { executeNode, getPinnedData } from "./nodeExecution.js";
import { MAX_ITEMS, WORKFLOW_TIMEOUT_MS } from "./executionLimits.js";
import { publicHttpFetch } from "./publicHttp.js";
import { createDiscordDelivery } from "./nodes/discord/execute.js";

const clone = (value) => structuredClone(value);
const NODE_TYPES = new Set(nodeKinds);

// Execute one node without adding downstream work to the workflow scheduler.
export async function runNodeStep(node, inputItems = [], {
  signal,
  fetchImpl = publicHttpFetch,
  sendDiscord,
  runId = randomUUID(),
  allowAnyHost = false,
  usePinnedData = false,
  triggerData,
  timeoutMs = WORKFLOW_TIMEOUT_MS,
} = {}) {
  if (!node || !NODE_TYPES.has(node.type)) throw Error("Unsupported step node type");
  if (!validateWorkflowItems(inputItems, MAX_ITEMS)) throw Error("Invalid input items");
  const snapshot = clone(node);
  const inputSnapshot = clone(inputItems);
  const nodeRunId = randomUUID();
  const execution = createExecutionScope(signal, timeoutMs);
  const start = Date.now();
  const httpResponses = [];
  try {
    const outputItemsByPort = await executeNode(snapshot, clone(inputSnapshot), {
      runId,
      nodeRunId,
      itemLinking: false,
      usePinnedData,
      triggerData,
      signal: execution.signal,
      fetchImpl,
      discordDelivery: createDiscordDelivery(sendDiscord),
      allowAnyHost,
      reportHttp: (response) => httpResponses.push(response),
    });
    if (execution.signal.aborted) throw Error("Step cancelled or timed out");
    return {
      id: nodeRunId,
      runId,
      startedAt: new Date(start).toISOString(),
      finishedAt: new Date().toISOString(),
      nodeId: snapshot.id,
      nodeType: snapshot.type,
      ...(getPinnedData(snapshot, usePinnedData) ? { usedPinnedData: true } : {}),
      status: "success",
      inputItems: clone(inputSnapshot),
      outputItemsByPort,
      durationMs: Date.now() - start,
      sourceNodeRunId: null,
      sourceEdgeId: null,
      httpResponses,
    };
  } catch (error) {
    return {
      id: nodeRunId,
      runId,
      startedAt: new Date(start).toISOString(),
      finishedAt: new Date().toISOString(),
      nodeId: snapshot.id,
      nodeType: snapshot.type,
      status: execution.timedOut ? "failed" : execution.signal.aborted ? "cancelled" : "failed",
      errorCode: execution.timedOut ? "RUN_TIMEOUT" : execution.signal.aborted ? "RUN_CANCELLED" : "RUN_FAILED",
      inputItems: clone(inputSnapshot),
      outputItemsByPort: {},
      durationMs: Date.now() - start,
      sourceNodeRunId: null,
      sourceEdgeId: null,
      httpResponses,
      error: execution.timedOut ? "單節點執行逾時。" : error instanceof Error ? error.message : String(error),
    };
  } finally {
    execution.dispose();
  }
}
