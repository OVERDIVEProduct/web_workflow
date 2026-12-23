import test from "node:test";
import assert from "node:assert/strict";
import { runWorkflow, runNodeStep, validateGraph, planExecutionTarget } from "../src/engine.js";
import { validateGraph as validateGraphModule } from "../src/graphValidation.js";
import { planExecutionTarget as planModule } from "../src/executionPlanning.js";

const node = (id, type, config = {}) => ({ id, type, data: { config } });
const edge = (source, target) => ({ id: `${source}-${target}`, source, target });
const graph = (nodes, edges) => ({ id: "execution-boundaries", nodes, edges });

test("engine facade preserves validation and planning exports", () => {
  assert.equal(validateGraph, validateGraphModule);
  assert.equal(planExecutionTarget, planModule);
});

test("workflow and node-step cancellation use the shared execution scope", async () => {
  const controller = new AbortController();
  const abortDuringFetch = controller => (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(new Error("transport aborted")), { once: true });
    queueMicrotask(() => controller.abort());
  });
  const document = graph(
    [node("trigger", "manualTrigger"), node("request", "httpRequest", { url: "https://httpbin.org/delay/5" })],
    [edge("trigger", "request")],
  );
  const runPromise = runWorkflow(document, { triggerId: "trigger", fetchImpl: abortDuringFetch(controller), signal: controller.signal });
  const run = await runPromise;
  assert.equal(run.status, "cancelled");
  assert.equal(run.nodeRuns.at(-1).status, "cancelled");

  const stepController = new AbortController();
  const stepPromise = runNodeStep(node("request", "httpRequest", { url: "https://httpbin.org/delay/5" }), [{ json: {} }], { fetchImpl: abortDuringFetch(stepController), signal: stepController.signal });
  const step = await stepPromise;
  assert.equal(step.status, "cancelled");
  assert.equal(step.outputItemsByPort && Object.keys(step.outputItemsByPort).length, 0);
});
