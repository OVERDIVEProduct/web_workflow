import { resolve } from "../shared/expression.js";

export function executeSet(config, input, runId, expressionContext = {}) {
    return {
      main: input.map((i) => {
        const json = config.keepOtherFields === false ? {} : structuredClone(i.json);
        for (const f of config.fields || []) {
          if (!f.name) continue;
          if (f.remove) delete json[f.name];
          else json[f.name] = resolve(f.value, i.json, runId, { ...expressionContext, item: i });
        }
        return { ...i, json };
      }),
    };
}
