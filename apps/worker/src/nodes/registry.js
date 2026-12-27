import { FILTER_OUTPUT_HANDLES, FILTER_RESULT_PORTS } from "../../../../packages/shared/src/filterPorts.js";
import { executeManualTrigger } from "./manualTrigger/execute.js";
import { executeWebhookTrigger } from "./webhookTrigger/execute.js";
import { executeScheduleTrigger } from "./scheduleTrigger/execute.js";
import { executeHttpRequest } from "./httpRequest/execute.js";
import { executeDiscord } from "./discord/execute.js";
import { executeFilter } from "./filter/execute.js";
import { executeIf } from "./if/execute.js";
import { executeSet } from "./set/execute.js";
import { executeSort } from "./sort/execute.js";
import { executeLimit } from "./limit/execute.js";
import { executeSplitOut } from "./splitOut/execute.js";
import { executeOutput } from "./output/execute.js";

function define(execute, inputHandles, outputHandles, invoke, resultPorts = outputHandles) {
  return Object.freeze({
    execute,
    invoke,
    inputHandles: Object.freeze(inputHandles),
    outputHandles: Object.freeze(outputHandles),
    resultPorts: Object.freeze(resultPorts),
  });
}

export const nodeRegistry = Object.freeze({
  manualTrigger: define(executeManualTrigger, [], ["main"], ({ config }) => executeManualTrigger(config)),
  httpRequest: define(executeHttpRequest, ["input"], ["main"], ({ config, inputItems, runId, signal, fetchImpl, reportHttp, allowAnyHost, maxItems, expressionContext }) =>
    executeHttpRequest(config, inputItems, runId, signal, fetchImpl, reportHttp, allowAnyHost, maxItems, expressionContext)),
  filter: define(executeFilter, ["input"], FILTER_OUTPUT_HANDLES, ({ config, inputItems, runId, expressionContext }) => executeFilter(config, inputItems, runId, expressionContext), FILTER_RESULT_PORTS),
  if: define(executeIf, ["input"], ["true", "false"], ({ config, inputItems, runId, expressionContext }) => executeIf(config, inputItems, runId, expressionContext)),
  set: define(executeSet, ["input"], ["main"], ({ config, inputItems, runId, expressionContext }) => executeSet(config, inputItems, runId, expressionContext)),
  sort: define(executeSort, ["input"], ["main"], ({ config, inputItems }) => executeSort(config, inputItems)),
  limit: define(executeLimit, ["input"], ["main"], ({ config, inputItems }) => executeLimit(config, inputItems)),
  splitOut: define(executeSplitOut, ["input"], ["main"], ({ config, inputItems, maxItems }) => executeSplitOut(config, inputItems, maxItems)),
  output: define(executeOutput, ["input"], [], () => executeOutput()),
  webhookTrigger: define(executeWebhookTrigger, [], ["main"], ({ config, triggerData }) => executeWebhookTrigger(config, triggerData)),
  scheduleTrigger: define(executeScheduleTrigger, [], ["main"], ({ config, triggerData }) => executeScheduleTrigger(config, triggerData)),
  discord: define(executeDiscord, ["input"], ["main"], ({ config, inputItems, discordDelivery, signal }) =>
    executeDiscord(config, inputItems, discordDelivery, signal)),
});

export const nodeKinds = Object.freeze(Object.keys(nodeRegistry));
