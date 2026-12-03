import { executeManualTrigger } from "./manualTrigger/execute.js";
import { executeHttpRequest } from "./httpRequest/execute.js";
import { executeFilter } from "./filter/execute.js";
import { executeIf } from "./if/execute.js";
import { executeSet } from "./set/execute.js";
import { executeSort } from "./sort/execute.js";
import { executeLimit } from "./limit/execute.js";
import { executeOutput } from "./output/execute.js";

function define(execute, inputHandles, outputHandles, invoke) {
  return Object.freeze({
    execute,
    invoke,
    inputHandles: Object.freeze(inputHandles),
    outputHandles: Object.freeze(outputHandles),
  });
}

export const nodeRegistry = Object.freeze({
  manualTrigger: define(executeManualTrigger, [], ["main"], ({ config }) => executeManualTrigger(config)),
  httpRequest: define(executeHttpRequest, ["input"], ["main"], ({ config, inputItems, runId, signal, fetchImpl, reportHttp, allowAnyHost, maxItems }) =>
    executeHttpRequest(config, inputItems, runId, signal, fetchImpl, reportHttp, allowAnyHost, maxItems)),
  filter: define(executeFilter, ["input"], ["main", "discarded"], ({ config, inputItems, runId }) => executeFilter(config, inputItems, runId)),
  if: define(executeIf, ["input"], ["true", "false"], ({ config, inputItems, runId }) => executeIf(config, inputItems, runId)),
  set: define(executeSet, ["input"], ["main"], ({ config, inputItems, runId }) => executeSet(config, inputItems, runId)),
  sort: define(executeSort, ["input"], ["main"], ({ config, inputItems }) => executeSort(config, inputItems)),
  limit: define(executeLimit, ["input"], ["main"], ({ config, inputItems }) => executeLimit(config, inputItems)),
  output: define(executeOutput, ["input"], [], () => executeOutput()),
});

export const nodeKinds = Object.freeze(Object.keys(nodeRegistry));
