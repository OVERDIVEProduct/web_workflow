import { matches, prepareTypedConditions } from "../shared/conditions.js";

export function executeFilter(config, input, runId, expressionContext = {}) {
  const main = [], discarded = [];
  const typedTest = prepareTypedConditions(config, runId, expressionContext);
  for (const [index, item] of input.entries())
    ((typedTest ? typedTest(item, index) : matches(item.json, config, runId, { ...expressionContext, item }))
      ? main : discarded).push(item);
  return { main, discarded };
}
