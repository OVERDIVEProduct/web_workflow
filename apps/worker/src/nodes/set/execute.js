import { resolveMappedParameter } from "../../../../../packages/shared/src/expression.js";

export function executeSet(config, input, runId, expressionContext = {}) {
    return {
      main: input.map((i) => {
        const json = config.keepOtherFields === false ? {} : structuredClone(i.json);
        for (const f of config.fields || []) {
          if (!f.name) continue;
          if (f.remove) delete json[f.name];
          else Object.defineProperty(json, f.name, { enumerable: true, configurable: true, writable: true,
            value: structuredClone(resolveMappedParameter(f.value, f.valueMode, i.json, runId, { ...expressionContext, item: i })) });
        }
        return { ...i, json };
      }),
    };
}
