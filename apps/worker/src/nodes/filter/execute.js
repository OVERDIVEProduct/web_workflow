import { matches, prepareTypedConditions } from "../shared/conditions.js";

export function executeFilter(config, input, runId) {
  const main = [], discarded = [];
  const test = prepareTypedConditions(config, runId) ??
    ((json) => matches(json, config, runId));
  for (const [index, item] of input.entries())
    (test(item.json, index) ? main : discarded).push(item);
  return { main, discarded };
}
