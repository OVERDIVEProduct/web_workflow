import { randomUUID } from "node:crypto";
import { MAX_TASKS } from "./executionLimits.js";

export async function scheduleWorkflow({ run, nodes, edges, queued, cached, signal, execute, notify }) {
  while (queued.length) {
    if (signal.aborted) {
      run.status = "cancelled";
      break;
    }
    if (run.nodeRuns.length >= MAX_TASKS) throw Error("Execution task limit exceeded");
    const task = queued.shift();
    const node = nodes.get(task.nodeId);
    const reused = cached.get(JSON.stringify([node.id, task.sourceNodeRunId, task.sourceEdgeId]));
    if (reused) {
      run.nodeRuns.push({ ...reused, reused: true });
      for (const edge of edges.filter((candidate) => candidate.source === node.id)) {
        const items = reused.outputItemsByPort[edge.sourceHandle || "main"] ?? [];
        if (items.length) queued.push({ nodeId: edge.target, inputItems: structuredClone(items), sourceNodeRunId: reused.id, sourceEdgeId: edge.id });
      }
      continue;
    }
    const nodeRun = {
      id: randomUUID(),
      nodeId: node.id,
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
      const outputs = await execute(node, task.inputItems, (response) => httpResponses.push(response));
      if (httpResponses.length) nodeRun.httpResponses = httpResponses;
      if (signal.aborted) {
        nodeRun.status = "cancelled";
        run.status = "cancelled";
        break;
      }
      nodeRun.outputItemsByPort = outputs;
      nodeRun.status = "success";
      nodeRun.durationMs = Date.now() - Date.parse(nodeRun.startedAt);
      for (const edge of edges.filter((candidate) => candidate.source === node.id)) {
        const items = outputs[edge.sourceHandle || "main"] || [];
        if (items.length) queued.push({ nodeId: edge.target, inputItems: structuredClone(items), sourceNodeRunId: nodeRun.id, sourceEdgeId: edge.id });
      }
    } catch (error) {
      if (httpResponses.length) nodeRun.httpResponses = httpResponses;
      nodeRun.status = "failed";
      nodeRun.error = error instanceof Error ? error.message : String(error);
      run.status = signal.aborted ? "cancelled" : "failed";
      run.error = nodeRun.error;
    }
    notify();
    if (run.status !== "running") break;
  }
}
