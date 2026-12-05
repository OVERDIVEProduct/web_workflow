import { matches, prepareTypedConditions } from "../shared/conditions.js";

export function executeIf(config, input, runId, expressionContext = {}) {
  const test = prepareTypedConditions(config, runId, expressionContext);
  if (test) {
    const yes = [], no = [];
    for (const [index, item] of input.entries())
      (test(item, index) ? yes : no).push(item);
    return { true: yes, false: no };
  }
  return {
    true: input.filter((item) => matches(item.json, config, runId, { ...expressionContext, item })),
    false: input.filter((item) => !matches(item.json, config, runId, { ...expressionContext, item })),
  };
}
