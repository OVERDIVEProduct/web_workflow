import { executeManualTrigger } from "./manualTrigger/execute.js";
import { executeHttpRequest } from "./httpRequest/execute.js";
import { executeFilter } from "./filter/execute.js";
import { executeIf } from "./if/execute.js";
import { executeSet } from "./set/execute.js";
import { executeSort } from "./sort/execute.js";
import { executeLimit } from "./limit/execute.js";
import { executeOutput } from "./output/execute.js";

export const nodeRegistry = Object.freeze({
  manualTrigger: Object.freeze({ execute: executeManualTrigger, inputHandles: [], outputHandles: ["main"] }),
  httpRequest: Object.freeze({ execute: executeHttpRequest, inputHandles: ["input"], outputHandles: ["main"] }),
  filter: Object.freeze({ execute: executeFilter, inputHandles: ["input"], outputHandles: ["main", "discarded"] }),
  if: Object.freeze({ execute: executeIf, inputHandles: ["input"], outputHandles: ["true", "false"] }),
  set: Object.freeze({ execute: executeSet, inputHandles: ["input"], outputHandles: ["main"] }),
  sort: Object.freeze({ execute: executeSort, inputHandles: ["input"], outputHandles: ["main"] }),
  limit: Object.freeze({ execute: executeLimit, inputHandles: ["input"], outputHandles: ["main"] }),
  output: Object.freeze({ execute: executeOutput, inputHandles: ["input"], outputHandles: [] }),
});

export const nodeKinds = Object.freeze(Object.keys(nodeRegistry));
