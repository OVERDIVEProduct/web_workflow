import { field } from "./fieldPath.js";

export function resolve(raw, json, runId) {
  if (typeof raw !== "string") return raw;
  const match = raw.match(/^\s*{{\s*([^{}]+)\s*}}\s*$/);
  const evalPath = (expr) => {
    if (expr === "$run.id") return runId;
    if (expr === "$json") return json;
    if (expr.startsWith("$json.")) return field(json, expr.slice(6));
    if (expr.startsWith("$json[")) return field(json, expr.slice(5));
    throw Error(`Unsupported expression: ${expr}`);
  };
  if (match) return evalPath(match[1].trim());
  return raw.replace(/{{\s*([^{}]+)\s*}}/g, (_, exp) =>
    String(evalPath(exp.trim()) ?? ""),
  );
}
