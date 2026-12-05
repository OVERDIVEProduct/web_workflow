import { resolve } from "./expression.js";
import { validateConditionConfig } from "../../../../../packages/shared/src/conditionConfig.js";
import { matchesTyped } from "./typedConditions.js";

export function prepareTypedConditions(config, runId, expressionContext = {}) {
  if (!Object.hasOwn(config, "conditionVersion")) return null;
  const error = validateConditionConfig(config);
  if (error) throw Error(error);
  return (item, itemIndex) => matchesTyped(item.json, config, runId, itemIndex, { ...expressionContext, item });
}

function condition(json, rule, runId, expressionContext = {}) {
  // Users may enter the field as `price`, `$json.price`, or `{{$json.price}}`.
  // Normalize these equivalent forms without interpreting arbitrary JavaScript.
  const rawPath = String(rule.field ?? "value").trim();
  const expressionMatch = rawPath.match(
    /^{{\s*(\$json(?:\.[\w$]+|\[\d+\])*)\s*}}$/,
  );
  const path = expressionMatch ? expressionMatch[1] : rawPath;
  const left = resolve(
    path === "$json"
      ? "{{$json}}"
      : path.startsWith("$json.") || path.startsWith("$json[")
        ? `{{${path}}}`
        : `{{$json.${path}}}`,
    json,
    runId,
    expressionContext,
  );
  const right = resolve(rule.value, json, runId, expressionContext);
  switch (rule.operator) {
    case "eq":
      return left === right;
    case "ne":
      return left !== right;
    case "gt":
      return Number(left) > Number(right);
    case "gte":
      return Number(left) >= Number(right);
    case "lt":
      return Number(left) < Number(right);
    case "lte":
      return Number(left) <= Number(right);
    case "contains":
      return String(left ?? "").includes(String(right ?? ""));
    case "empty":
      return left == null || left === "";
    case "notEmpty":
      return left != null && left !== "";
    default:
      throw Error(`Unknown condition operator: ${rule.operator}`);
  }
}

export function matches(json, config, runId, expressionContext = {}) {
  const rules = config.conditions?.length
    ? config.conditions
    : [
        {
          field: config.field || "value",
          operator: config.operator || "notEmpty",
          value: config.value ?? "",
        },
      ];
  return (config.combine === "or" ? rules.some : rules.every).call(rules, (r) =>
    condition(json, r, runId, expressionContext),
  );
}
