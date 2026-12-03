import { matches, prepareTypedConditions } from "../shared/conditions.js";

export function executeIf(config, input, runId) {
  const test = prepareTypedConditions(config, runId);
  if (test) {
    const yes = [], no = [];
    for (const [index, item] of input.entries())
      (test(item.json, index) ? yes : no).push(item);
    return { true: yes, false: no };
  }
  return {
    true: input.filter((i) => matches(i.json, config, runId)),
    false: input.filter((i) => !matches(i.json, config, runId)),
  };
}
