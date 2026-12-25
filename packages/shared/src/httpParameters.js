import { resolveMappedParameter } from "./expression.js";

// Query names may repeat. Keep rows ordered and let the caller choose header semantics.
export function resolveHttpEntries(rows, json, runId, context) {
  const value = (raw, mode) => String(resolveMappedParameter(raw, mode, json, runId, context) ?? "");
  if (!Array.isArray(rows)) {
    return Object.entries(rows || {}).map(([key, raw]) => [key, value(raw)]);
  }
  return rows
    .filter(row => row.enabled !== false && row.name)
    .map(row => [row.name, value(row.value, row.valueMode)]);
}
