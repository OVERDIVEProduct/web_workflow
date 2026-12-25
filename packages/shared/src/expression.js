import { connectableResultPorts, isInspectionOnlyPort } from './filterPorts.js';

const quoted = '"(?:[^"\\\\\\x00-\\x1f]|\\\\(?:["\\\\/bfnrt]|u[0-9a-fA-F]{4}))*"';
const pathPattern = new RegExp(`^(?:\\.([$a-zA-Z_][\\w$]*)|\\[(0|[1-9]\\d*)\\]|\\[(${quoted})\\])`);
const nodePattern = new RegExp(`^\\$node\\[(${quoted})\\]\\.(item|first|last|all)(?:\\((${quoted})?\\))?\\.json(?=$|\\.|\\[)`);
const unsafe = new Set(['__proto__', 'prototype', 'constructor']);

export function parseExpressionPath(path) {
  const segments = [];
  while (path) {
    const match = pathPattern.exec(path);
    if (!match) throw Error('Invalid field path');
    const segment = match[1] ?? (match[2] !== undefined ? Number(match[2]) : JSON.parse(match[3]));
    if (typeof segment === 'number' && !Number.isSafeInteger(segment)) throw Error('Invalid field index');
    if (unsafe.has(segment)) throw Error('Unsafe field path');
    segments.push(segment); path = path.slice(match[0].length);
  }
  return segments;
}

function parseReference(expr) {
  if (expr === '$run.id') return { kind: 'run' };
  if (/^\$json(?=$|\.|\[)/.test(expr)) return { kind: 'json', path: parseExpressionPath(expr.slice(5)) };
  const match = nodePattern.exec(expr);
  if (!match || !JSON.parse(match[1])) throw Error(`Unsupported expression: ${expr}`);
  const port = match[3] === undefined ? null : JSON.parse(match[3]);
  if (port === '') throw Error('Select an output port');
  if (isInspectionOnlyPort(port)) throw Error('Filter Discarded 僅供檢視，不能作為跨節點 Expression 資料來源；請改用 Main 或 IF False');
  return { kind: 'node', nodeId: JSON.parse(match[1]), selector: match[2], port, path: parseExpressionPath(expr.slice(match[0].length)) };
}

// Scan delimiters outside JSON string literals (keys can contain braces and escaped quotes).
function tokens(text) {
  const parts = [];
  let offset = 0;
  while (true) {
    const start = text.indexOf('{{', offset);
    if (start < 0) break;
    let end = start + 2, inString = false;
    for (; end < text.length; end++) {
      const ch = text[end];
      if (inString && ch === '\\') { end++; continue; }
      if (ch === '"') { inString = !inString; continue; }
      if (!inString && text.startsWith('}}', end)) break;
      if (!inString && ch === '{') throw Error('Invalid expression delimiter');
    }
    if (end >= text.length || inString) throw Error('Incomplete expression');
    parts.push({ start, end: end + 2, ref: parseReference(text.slice(start + 2, end).trim()) });
    offset = end + 2;
  }
  return parts;
}

export function validateExpression(text) {
  try { return typeof text === 'string' && tokens(text).length > 0; } catch { return false; }
}

// Preserve offsets so transfer can find URL delimiters outside quoted field names.
export function maskExpressionTokens(text) {
  let parts;
  try { parts = tokens(text); } catch { return text; }
  let masked = '', offset = 0;
  for (const {start, end} of parts) {
    masked += text.slice(offset, start) + 'x'.repeat(end - start);
    offset = end;
  }
  return masked + text.slice(offset);
}

function readPath(value, path) {
  return path.reduce((current, segment) => current !== null && typeof current === 'object' &&
    (typeof segment !== 'number' || Array.isArray(current)) && Object.hasOwn(current, segment) ? current[segment] : undefined, value);
}

// All references are scoped to the actual execution's available node runs. Never choose latest by node ID.
function related(nodeId, context) {
  const runs = context.nodeRunMap instanceof Map ? context.nodeRunMap : new Map((context.nodeRuns || []).map(run => [run.id, run]));
  const queue = context.item?.itemId && context.sourceContext?.nodeRunId ? [{ ...context.sourceContext, itemId: context.item.itemId }] : [];
  const seen = new Set(), found = [];
  const indexes = context.itemLookupCache || new Map();
  for (let i = 0; i < queue.length; i++) {
    const ref = queue[i];
    const key = JSON.stringify([ref.workflowId, ref.runId, ref.nodeRunId, ref.nodeId, ref.outputPort, ref.itemId]);
    if (seen.has(key)) continue;
    seen.add(key);
    const run = runs.get(ref.nodeRunId);
    if (!run || run.nodeId !== ref.nodeId || (run.status && run.status !== 'success') ||
        (run.runId && ref.runId && run.runId !== ref.runId) ||
        (context.workflowId && ref.workflowId && context.workflowId !== ref.workflowId) || isInspectionOnlyPort(ref.outputPort)) continue;
    const output = run.outputItemsByPort;
    if (!output || !Object.hasOwn(output, ref.outputPort)) continue;
    const items = output[ref.outputPort];
    if (!Array.isArray(items)) continue;
    let index = indexes.get(items);
    if (!index) {
      index = new Map();
      for (const item of items) {
        if (!item?.itemId) continue;
        index.set(item.itemId, index.has(item.itemId) ? null : item);
      }
      indexes.set(items, index);
    }
    const item = index.get(ref.itemId);
    if (!item) continue;
    if (run.nodeId === nodeId) found.push({ run, ref, item });
    else for (const parent of item.lineage || []) queue.push(parent);
  }
  if (!found.length) throw Error(`No related item for node: ${nodeId}（缺少可驗證的上游 Item Linking，請使用 Execute To Here）`);
  return found;
}

function evaluate(ref, json, runId, context) {
  if (ref.kind === 'run') {
    if (runId == null) throw Error('Run ID unavailable');
    return runId;
  }
  if (ref.kind === 'json') return readPath(json, ref.path);
  const candidates = related(ref.nodeId, context);
  if (ref.selector === 'item') {
    const matches = candidates.filter(entry => !ref.port || entry.ref.outputPort === ref.port);
    if (!matches.length) throw Error(`Related item for node ${ref.nodeId} is not on output ${ref.port}`);
    if (matches.length !== 1) throw Error(`Ambiguous related item for node: ${ref.nodeId}`);
    return readPath(matches[0].item.json, ref.path);
  }
  const runs = new Map(candidates.map(entry => [entry.run.id, entry.run]));
  if (runs.size !== 1) throw Error(`Ambiguous related run for node: ${ref.nodeId}`);
  const output = runs.values().next().value.outputItemsByPort;
  const ports = connectableResultPorts(output);
  const port = ref.port || (ports.length === 1 ? ports[0] : null);
  if (!port || !Object.hasOwn(output, port)) throw Error(`Select an output port for node: ${ref.nodeId}`);
  const items = output[port];
  if (ref.selector === 'all') return items.map(item => readPath(item.json, ref.path));
  return readPath((ref.selector === 'first' ? items[0] : items.at(-1))?.json, ref.path);
}

export function resolveExpression(raw, json, runId, context = {}) {
  if (typeof raw !== 'string') return raw;
  const parts = tokens(raw);
  if (!parts.length) return raw;
  if (parts.length === 1 && !raw.slice(0, parts[0].start).trim() && !raw.slice(parts[0].end).trim()) return evaluate(parts[0].ref, json, runId, context);
  let result = '', offset = 0;
  for (const part of parts) {
    result += raw.slice(offset, part.start) + String(evaluate(part.ref, json, runId, context) ?? '');
    offset = part.end;
  }
  return result + raw.slice(offset);
}

export function previewExpression(raw, item, context = {}) {
  try {
    if (!validateExpression(raw) || !item || typeof item !== 'object' || !Object.hasOwn(item, 'json')) return { available: false };
    const runs = context.nodeRuns || [];
    const source = runs.find(run => run.id === context.sourceNodeRunId);
    const ports = source ? Object.entries(source.outputItemsByPort || {}).filter(([port, items]) => !isInspectionOnlyPort(port) && items.some(entry => entry.itemId === item.itemId)) : [];
    const sourceContext = ports.length === 1 && item.itemId ? { nodeRunId: source.id, nodeId: source.nodeId, runId: source.runId, workflowId: context.workflowId, outputPort: ports[0][0] } : null;
    return { available: true, value: resolveExpression(raw, item.json, context.runId, { item, sourceContext, nodeRuns: runs, workflowId: context.workflowId }) };
  } catch { return { available: false }; }
}

/** Explicit fixed fields are data, even when a sample contains template delimiters. */
export function resolveMappedParameter(raw, mode, json, runId, context = {}) {
  if (mode === 'fixed') return raw;
  if (mode === 'expression' && !validateExpression(raw)) throw Error('Invalid parameter Expression');
  return resolveExpression(raw, json, runId, context);
}

/** Rewrite only parsed node references, never ordinary text or field keys. */
export function remapExpressionNodeIds(raw, ids) {
  if (typeof raw !== 'string') return raw;
  let parts;
  try { parts = tokens(raw); } catch { return raw; }
  let result = '', offset = 0;
  for (const part of parts) {
    const text = raw.slice(part.start, part.end);
    const nextId = part.ref.kind === 'node' ? ids.get(part.ref.nodeId) : undefined;
    result += raw.slice(offset, part.start) + (nextId ? text.replace(new RegExp(`^(\\{\\{\\s*\\$node\\[)(${quoted})(\\])`), (_all, prefix, _id, suffix) => prefix + JSON.stringify(nextId) + suffix) : text);
    offset = part.end;
  }
  return result + raw.slice(offset);
}

/** Board transfer preserves literal values; only known executable parameter fields are rewritten. */
export function remapParameterExpressions(kind, config, ids) {
  const next = structuredClone(config);
  if (!next || typeof next !== 'object' || Array.isArray(next)) return next;
  const remap = (value, mode) => mode === 'fixed' ? value : remapExpressionNodeIds(value, ids);
  if (kind === 'set' && Array.isArray(next.fields)) {
    for (const row of next.fields) if (row && typeof row === 'object' && Object.hasOwn(row,'value')) row.value = remap(row.value, row.valueMode);
  } else if (kind === 'httpRequest') {
    if (Object.hasOwn(next,'url')) next.url = remap(next.url, next.urlMode);
    if (Object.hasOwn(next,'body')) next.body = remap(next.body, next.bodyMode);
    for (const key of ['query','headers']) {
      const rows = next[key];
      if (Array.isArray(rows)) for (const row of rows) { if (row && typeof row === 'object' && Object.hasOwn(row,'value')) row.value = remap(row.value, row.valueMode); }
      else if (rows && typeof rows === 'object') for (const name of Object.keys(rows)) rows[name] = remap(rows[name]);
    }
  } else if (kind === 'filter' || kind === 'if') {
    if (next.conditionVersion === 2 && Array.isArray(next.conditions)) {
      for (const condition of next.conditions) for (const operand of [condition?.left,condition?.right]) if (operand?.kind === 'expression') operand.value = remap(operand.value);
    } else {
      if (Object.hasOwn(next,'value')) next.value = remap(next.value);
      if (Array.isArray(next.conditions)) for (const condition of next.conditions) if (condition && Object.hasOwn(condition,'value')) condition.value = remap(condition.value);
    }
  }
  return next;
}
