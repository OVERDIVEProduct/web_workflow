function relatedRun(nodeId, item, nodeRuns, sourceContext) {
  const runs = nodeRuns instanceof Map ? nodeRuns :
    new Map((nodeRuns || []).map((entry) => [entry.id, entry]));
  const queue = [];
  if (item?.itemId && sourceContext?.nodeRunId)
    queue.push({ ...sourceContext, itemId: item.itemId });
  const seen = new Set();
  while (queue.length) {
    const reference = queue.shift();
    if (seen.has(reference.nodeRunId)) continue;
    seen.add(reference.nodeRunId);
    const nodeRun = runs.get(reference.nodeRunId);
    if (!nodeRun) continue;
    if (reference.nodeId === nodeId) return { nodeRun, reference };
    const parentItem = (nodeRun.outputItemsByPort?.[reference.outputPort] || [])
      .find((entry) => entry.itemId === reference.itemId);
    for (const parent of parentItem?.lineage || []) queue.push(parent);
  }
  return null;
}

const ownField = (value, path) => {
  if (!/^(?:[$a-zA-Z_][\w$]*|\[\d+\]|\[\"(?:[^\"\\]|\\.)*\"\])(?:\.[$a-zA-Z_][\w$]*|\[\d+\]|\[\"(?:[^\"\\]|\\.)*\"\])*$/.test(path))
    throw Error(`Invalid field path: ${path}`);
  const segments = path.match(/[$a-zA-Z_][\w$]*|\d+|\"(?:[^\"\\]|\\.)*\"/g) || [];
  if (segments.some((segment) => ["__proto__", "prototype", "constructor"].includes(
    segment.startsWith("\"") ? JSON.parse(segment) : segment,
  ))) throw Error("Unsafe field path");
  return segments.reduce((current, rawSegment) => {
    const segment = rawSegment.startsWith("\"") ? JSON.parse(rawSegment) :
      /^\d+$/.test(rawSegment) ? Number(rawSegment) : rawSegment;
    return current !== null && typeof current === "object" &&
      Object.hasOwn(current, segment) ? current[segment] : undefined;
  }, value);
};

function nodeReference(expression, context) {
  const match = expression.match(/^\$node\[("(?:[^"\\]|\\.)+")\]\.(item|first|last|all)(?:\(("(?:[^"\\]|\\.)*")?\))?\.json(?:((?:\.[a-zA-Z_$][\w$]*|\[\d+\]|\["(?:[^"\\]|\\.)*"\])*))?$/);
  if (!match) return null;
  const [, nodeIdText, selector, portText, path = ""] = match;
  const nodeId = JSON.parse(nodeIdText);
  const port = portText ? JSON.parse(portText) : null;
  const run = relatedRun(nodeId, context.item, context.nodeRunMap || context.nodeRuns, context.sourceContext);
  if (!run) throw Error(`No related item for node: ${nodeId}`);
  let items;
  if (selector === "item") {
    const reference = run.reference;
    if (port && port !== reference.outputPort)
      throw Error(`Related item for node ${nodeId} is on output ${reference.outputPort}, not ${port}`);
    const output = run.nodeRun.outputItemsByPort?.[reference.outputPort] || [];
    const item = output.find((entry) => entry.itemId === reference.itemId);
    if (!item) throw Error(`Related item is unavailable for node: ${nodeId}`);
    items = [item.json];
  } else {
    const outputs = run.nodeRun.outputItemsByPort || {};
    const availablePorts = Object.keys(outputs);
    const selectedPort = port || (availablePorts.length === 1 ? availablePorts[0] : null);
    if (!selectedPort || !Object.hasOwn(outputs, selectedPort))
      throw Error(`Select an output port for node: ${nodeId}`);
    items = outputs[selectedPort].map((entry) => entry.json);
    if (selector === "first") items = items.length ? [items[0]] : [];
    if (selector === "last") items = items.length ? [items.at(-1)] : [];
  }
  if (!items.length) return selector === "all" ? [] : undefined;
  const fieldPath = path.startsWith(".") ? path.slice(1) : path;
  const values = fieldPath ? items.map((item) => ownField(item, fieldPath)) : items;
  return selector === "all" ? values : values[0];
}

export function resolve(raw, json, runId, context = {}) {
  if (typeof raw !== "string") return raw;
  const match = raw.match(/^\s*{{\s*([^{}]+)\s*}}\s*$/);
  const evalPath = (expr) => {
    if (expr === "$run.id") return runId;
    if (expr === "$json") return json;
    if (expr.startsWith("$json.")) return ownField(json, expr.slice(6));
    if (expr.startsWith("$json[")) return ownField(json, expr.slice(5));
    if (expr.startsWith("$node[")) {
      const value = nodeReference(expr, context);
      if (value !== null) return value;
    }
    throw Error(`Unsupported expression: ${expr}`);
  };
  if (match) return evalPath(match[1].trim());
  return raw.replace(/{{\s*([^{}]+)\s*}}/g, (_, exp) =>
    String(evalPath(exp.trim()) ?? ""),
  );
}
