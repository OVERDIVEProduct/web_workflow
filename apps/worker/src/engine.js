// Backend workflow execution engine: sequential FIFO tasks, independent input batches.
import { randomUUID } from "node:crypto";
import { publicHttpFetch } from "./publicHttp.js";
import { validateWorkflowItems } from "../../../packages/shared/src/workflowData.js";
import { changedExecutionNodes } from "../../../packages/shared/src/executionGraph.js";
import { executeManualTrigger } from "./nodes/manualTrigger/execute.js";
import { executeOutput } from "./nodes/output/execute.js";
import { executeFilter } from "./nodes/filter/execute.js";
import { executeIf } from "./nodes/if/execute.js";
import { executeSet } from "./nodes/set/execute.js";
import { executeSort } from "./nodes/sort/execute.js";
import { executeLimit } from "./nodes/limit/execute.js";
import { executeHttpRequest } from "./nodes/httpRequest/execute.js";

const KINDS = new Set([
  "manualTrigger",
  "httpRequest",
  "filter",
  "set",
  "sort",
  "limit",
  "if",
  "output",
]);
const MAX_TASKS = 500;
const MAX_ITEMS = 10000;
const clone = (v) => structuredClone(v);
export function validateGraph(graph, triggerId) {
  const errors = [];
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges))
    return ["Invalid graph"];
  const nodes = new Map();
  for (const node of graph.nodes) {
    if (!node.id || nodes.has(node.id))
      errors.push(`Duplicate or missing node id: ${node.id}`);
    if (node.type !== "stickyNote" && !KINDS.has(node.type))
      errors.push(`Unknown node kind: ${node.type}`);
    nodes.set(node.id, node);
  }
  const edgeIds = new Set();
  const adj = new Map();
  const edgeKeys = new Set();
  for (const e of graph.edges) {
    const source = nodes.get(e.source),
      target = nodes.get(e.target);
    if (!source || !target) {
      errors.push(`Missing endpoint: ${e.id}`);
      continue;
    }
    if (edgeIds.has(e.id)) errors.push(`Duplicate edge id: ${e.id}`);
    edgeIds.add(e.id);
    if (source.type === "stickyNote" || target.type === "stickyNote") {
      errors.push("Sticky note cannot participate in execution");
      continue;
    }
    if (target.type === "manualTrigger" || source.type === "output")
      errors.push(`Invalid direction: ${e.id}`);
    const handle = e.sourceHandle || "main";
    if (
      source.type === "if"
        ? !["true", "false"].includes(handle)
        : handle !== "main"
    )
      errors.push(`Invalid source handle: ${e.id}`);
    if (e.targetHandle && e.targetHandle !== "input")
      errors.push(`Invalid target handle: ${e.id}`);
    const key = `${e.source}|${handle}|${e.target}`;
    if (edgeKeys.has(key)) errors.push(`Duplicate route: ${key}`);
    edgeKeys.add(key);
    adj.set(e.source, [...(adj.get(e.source) || []), e.target]);
  }
  const colors = new Map();
  const visit = (id) => {
    if (colors.get(id) === 1) {
      errors.push("Workflow contains cycle");
      return;
    }
    if (colors.get(id) === 2) return;
    colors.set(id, 1);
    for (const dest of adj.get(id) || []) visit(dest);
    colors.set(id, 2);
  };
  for (const id of nodes.keys()) if (!colors.has(id)) visit(id);
  if (
    [...nodes.values()].filter((node) => node.type === "manualTrigger").length >
    1
  ) {
    errors.push("Only one Manual Trigger is allowed per workflow");
  }
  if (!nodes.has(triggerId) || nodes.get(triggerId).type !== "manualTrigger")
    errors.push("Select a valid Manual Trigger");
  return errors;
}
async function executeNode(node, input, runId, signal, httpFetch, reportHttp, allowAnyHost = false) {
  const config = node.data?.config || {};
  switch (node.type) {
    case "manualTrigger":
      return executeManualTrigger(config);
    case "output":
      return executeOutput();
    case "filter":
      return executeFilter(config, input, runId);
    case "if":
      return executeIf(config, input, runId);
    case "set":
      return executeSet(config, input, runId);
    case "sort":
      return executeSort(config, input);
    case "limit":
      return executeLimit(config, input);
    case "httpRequest":
      return executeHttpRequest(
        config,
        input,
        runId,
        signal,
        httpFetch,
        reportHttp,
        allowAnyHost,
        MAX_ITEMS,
      );
    default:
      throw Error(`Unsupported node: ${node.type}`);
  }
}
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

function reusableRuns(snapshot, previousRuns, targetNodeId) {
  const cached = new Map();
  for (const run of previousRuns) {
    const changed = changedExecutionNodes(run.snapshot, snapshot);
    for (const entry of run.nodeRuns) {
      if (
        entry.status !== "success" ||
        changed.has(entry.nodeId) ||
        entry.nodeId === targetNodeId
      )
        continue;
      const key = JSON.stringify([
        entry.nodeId,
        entry.sourceNodeRunId,
        entry.sourceEdgeId,
      ]);
      cached.set(key, entry);
    }
  }
  return cached;
}

export async function runWorkflow(
  graph,
  {
    triggerId = "trigger-1",
    targetNodeId,
    previousRuns = [],
    signal,
    fetchImpl = publicHttpFetch,
    allowAnyHost = false,
    onEvent = () => {},
    runId = randomUUID(),
  } = {},
) {
  const snapshot = clone(graph);
  const validation = validateGraph(snapshot, triggerId);
  if (validation.length) throw Error(validation.join("; "));
  const nodes = new Map(snapshot.nodes.map((n) => [n.id, n]));
  const scope = targetNodeId
    ? planExecutionTarget(snapshot, triggerId, targetNodeId)
    : null;
  const edges = snapshot.edges
    .filter(
      (edge) => !scope || (scope.has(edge.source) && scope.has(edge.target)),
    )
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const cached = scope
    ? reusableRuns(snapshot, previousRuns, targetNodeId)
    : new Map();
  const queued = [
    {
      nodeId: triggerId,
      inputItems: [],
      sourceNodeRunId: null,
      sourceEdgeId: null,
    },
  ];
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
  const controller = new AbortController();
  if (signal) {
    if (signal.aborted) controller.abort();
    else
      signal.addEventListener("abort", () => controller.abort(), {
        once: true,
      });
  }
  const maxTime = setTimeout(() => controller.abort(), 60000);
  try {
    while (queued.length) {
      if (controller.signal.aborted) {
        run.status = "cancelled";
        break;
      }
      if (run.nodeRuns.length >= MAX_TASKS)
        throw Error("Execution task limit exceeded");
      const task = queued.shift();
      const node = nodes.get(task.nodeId);
      const reused = cached.get(
        JSON.stringify([node.id, task.sourceNodeRunId, task.sourceEdgeId]),
      );
      if (reused) {
        run.nodeRuns.push({ ...reused, reused: true });
        for (const edge of edges.filter((e) => e.source === node.id)) {
          const items =
            reused.outputItemsByPort[edge.sourceHandle || "main"] ?? [];
          if (items.length)
            queued.push({
              nodeId: edge.target,
              inputItems: clone(items),
              sourceNodeRunId: reused.id,
              sourceEdgeId: edge.id,
            });
        }
        continue;
      }
      const nr = {
        id: randomUUID(),
        nodeId: node.id,
        sourceNodeRunId: task.sourceNodeRunId,
        sourceEdgeId: task.sourceEdgeId,
        status: "running",
        startedAt: new Date().toISOString(),
        inputItems: clone(task.inputItems),
        outputItemsByPort: {},
      };
      run.nodeRuns.push(nr);
      notify();
      const httpResponses = [];
      try {
        const outputs = await executeNode(
          node,
          task.inputItems,
          runId,
          controller.signal,
          fetchImpl,
          (r) => httpResponses.push(r),
          allowAnyHost,
        );
        if (httpResponses.length) nr.httpResponses = httpResponses;
        if (controller.signal.aborted) {
          nr.status = "cancelled";
          run.status = "cancelled";
          break;
        }
        nr.outputItemsByPort = outputs;
        nr.status = "success";
        nr.durationMs = Date.now() - Date.parse(nr.startedAt);
        for (const edge of edges.filter((e) => e.source === node.id)) {
          const items = outputs[edge.sourceHandle || "main"] || [];
          if (items.length)
            queued.push({
              nodeId: edge.target,
              inputItems: clone(items),
              sourceNodeRunId: nr.id,
              sourceEdgeId: edge.id,
            });
        }
      } catch (error) {
        if (httpResponses.length) nr.httpResponses = httpResponses;
        nr.status = "failed";
        nr.error = error instanceof Error ? error.message : String(error);
        run.status = controller.signal.aborted ? "cancelled" : "failed";
        run.error = nr.error;
      }
      notify();
      if (run.status !== "running") break;
    }
    if (run.status === "running") run.status = "success";
  } catch (error) {
    run.status = controller.signal.aborted ? "cancelled" : "failed";
    run.error = error instanceof Error ? error.message : String(error);
  } finally {
    clearTimeout(maxTime);
    run.finishedAt = new Date().toISOString();
    notify();
  }
  return run;
}

// Execute exactly one node; never schedule downstream edges. Used by the shared Step UI.
export async function runNodeStep(
  node,
  inputItems = [],
  { signal, fetchImpl = publicHttpFetch, runId = randomUUID(), allowAnyHost = false } = {},
) {
  if (!node || !KINDS.has(node.type)) throw Error("Unsupported step node type");
  if (!validateWorkflowItems(inputItems, MAX_ITEMS))
    throw Error("Invalid input items");
  const snapshot = clone(node);
  const controller = new AbortController();
  if (signal?.aborted) controller.abort();
  else
    signal?.addEventListener("abort", () => controller.abort(), { once: true });
  const timeout = setTimeout(() => controller.abort(), 60000);
  const start = Date.now();
  const httpResponses = [];
  try {
    const outputItemsByPort = await executeNode(
      snapshot,
      clone(inputItems),
      runId,
      controller.signal,
      fetchImpl,
      (r) => httpResponses.push(r),
      allowAnyHost,
    );
    if (controller.signal.aborted) throw Error("Step cancelled or timed out");
    return {
      id: randomUUID(),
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
      id: randomUUID(),
      nodeId: node.id,
      status: controller.signal.aborted ? "cancelled" : "failed",
      inputItems: clone(inputItems),
      outputItemsByPort: {},
      durationMs: Date.now() - start,
      sourceNodeRunId: null,
      sourceEdgeId: null,
      httpResponses,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timeout);
  }
}
