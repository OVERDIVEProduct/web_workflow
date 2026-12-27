import { randomUUID } from "node:crypto";
import { setImmediate as yieldToIo } from "node:timers/promises";
import { MAX_TASKS } from "./executionLimits.js";
import { ensureWorkflowItemIds } from "./itemLineage.js";
import { getPinnedData } from "./nodeExecution.js";

function sourceContextFor(run, nodeRun, node, outputPort) {
  return {
    workflowId: run.workflowId,
    runId: nodeRun.runId || run.id,
    nodeRunId: nodeRun.id,
    nodeId: node.id,
    outputPort,
  };
}

export async function scheduleWorkflow({ run, nodes, edges, queued, cached, signal, execute, notify, beforeTask }) {
  while (queued.length) {
    // Let sockets and cancellation run between tasks with large in-memory outputs.
    await yieldToIo();
    if (signal.aborted) {
      run.status = "cancelled";
      break;
    }
    // Optional server-owned authorization gate. Public/offline execution does not supply it.
    if (beforeTask && (!await beforeTask() || signal.aborted)) {run.status="cancelled";break;}
    if (run.nodeRuns.length >= MAX_TASKS) throw Error("Execution task limit exceeded");
    const task = queued.shift();
    const node = nodes.get(task.nodeId);
    const reused = cached.get(JSON.stringify([node.id, task.sourceNodeRunId, task.sourceEdgeId]));
    if (reused) {
      // A partial Run must own its data, even when keeping the original lineage IDs.
      const reusedNodeRun = structuredClone(reused);
      reusedNodeRun.outputItemsByPort = Object.fromEntries(Object.entries(reusedNodeRun.outputItemsByPort || {})
        .map(([port, items]) => [port, ensureWorkflowItemIds(items)]));
      reusedNodeRun.reused = true;
      run.nodeRuns.push(reusedNodeRun);
      for (const edge of edges.filter((candidate) => candidate.source === node.id)) {
        const outputPort = edge.sourceHandle || "main";
        const items = reusedNodeRun.outputItemsByPort[outputPort] ?? [];
        if (items.length) queued.push({
          nodeId: edge.target,
          inputItems: structuredClone(items),
          sourceNodeRunId: reusedNodeRun.id,
          sourceEdgeId: edge.id,
          sourceContext: sourceContextFor(run, reusedNodeRun, node, outputPort),
        });
      }
      continue;
    }
    const nodeRun = {
      id: randomUUID(),
      nodeId: node.id,
      nodeType: node.type,
      runId: run.id,
      sourceNodeRunId: task.sourceNodeRunId,
      sourceEdgeId: task.sourceEdgeId,
      status: "running",
      startedAt: new Date().toISOString(),
      inputItems: structuredClone(task.inputItems),
      outputItemsByPort: {},
    };
    run.nodeRuns.push(nodeRun);
    notify();
    const httpResponses = [];
    try {
      const outputs = await execute(
        node,
        task.inputItems,
        (response) => httpResponses.push(response),
        {
          nodeRunId: nodeRun.id,
          sourceContext: task.sourceContext || null,
        },
      );
      if (httpResponses.length) nodeRun.httpResponses = httpResponses;
      if (signal.aborted) {
        nodeRun.status = "cancelled";
        nodeRun.durationMs = Date.now() - Date.parse(nodeRun.startedAt);
        run.status = "cancelled";
        break;
      }
      nodeRun.outputItemsByPort = outputs;
      if (getPinnedData(node, run.usePinnedData)) nodeRun.usedPinnedData = true;
      nodeRun.status = "success";
      nodeRun.durationMs = Date.now() - Date.parse(nodeRun.startedAt);
      for (const edge of edges.filter((candidate) => candidate.source === node.id)) {
        const outputPort = edge.sourceHandle || "main";
        const items = outputs[outputPort] || [];
        if (items.length) queued.push({
          nodeId: edge.target,
          inputItems: structuredClone(items),
          sourceNodeRunId: nodeRun.id,
          sourceEdgeId: edge.id,
          sourceContext: sourceContextFor(run, nodeRun, node, outputPort),
        });
      }
    } catch (error) {
      if (httpResponses.length) nodeRun.httpResponses = httpResponses;
      nodeRun.status = signal.aborted ? "cancelled" : "failed";
      nodeRun.durationMs = Date.now() - Date.parse(nodeRun.startedAt);
      nodeRun.error = error instanceof Error ? error.message : String(error);
      run.status = signal.aborted ? "cancelled" : "failed";
      run.error = nodeRun.error;
    }
    notify();
    if (run.status !== "running") break;
  }
}
