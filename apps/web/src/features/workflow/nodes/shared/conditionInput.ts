import { conditionOperators, type ConditionType } from "../../../../../../../packages/shared/src/conditionConfig.js";
import type { JsonValue } from "../../../../../../../packages/shared/src/workflowData.js";
import type { InputFieldReference } from "./inputFieldDrag.ts";
import type { ConditionDraft, OperandDraft } from "./typedConditionForm.ts";

export function formatFieldExpression(segments: (string | number)[], source?: { nodeId: string; outputPort: string }): string {
  if (!segments.length) return "";
  const root = source
    ? `$node[${JSON.stringify(source.nodeId)}].item(${JSON.stringify(source.outputPort)}).json`
    : "$json";
  return "{{ " + root + segments.map(segment => typeof segment === "number" ? `[${segment}]` :
    /^[$a-zA-Z_][\w$]*$/.test(segment) ? `.${segment}` : `[${JSON.stringify(segment)}]`).join("") + " }}";
}

export function operandFromFieldReference(reference: InputFieldReference): OperandDraft {
  return reference.source
    ? { kind: "expression", value: formatFieldExpression(reference.segments, reference.source) }
    : { kind: "path", segments: reference.segments };
}

// Decode only data-path syntax, never evaluate user-entered JavaScript. Keep
// mapped special keys and array indexes as typed segments in the existing contract.
export function parseFieldExpression(text: string): (string | number)[] | null {
  const match = /^\s*{{\s*\$json((?:\.|\[)[\s\S]*?)\s*}}\s*$/.exec(text);
  if (!match) return null;
  let rest = match[1];
  const segments: (string | number)[] = [];
  while (rest) {
    const dot = /^\.([$a-zA-Z_][\w$]*)/.exec(rest);
    const index = /^\[(0|[1-9]\d*)\]/.exec(rest);
    const key = /^\[("(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*")\]/.exec(rest);
    if (dot) { segments.push(dot[1]); rest = rest.slice(dot[0].length); }
    else if (index && Number.isSafeInteger(Number(index[1]))) { segments.push(Number(index[1])); rest = rest.slice(index[0].length); }
    else if (key) { segments.push(JSON.parse(key[1]) as string); rest = rest.slice(key[0].length); }
    else return null;
  }
  return segments.length ? segments : null;
}

export function parseConditionExpression(text: string): OperandDraft {
  const invalid: OperandDraft = { kind: "invalid", source: "path", text };
  const segments = parseFieldExpression(text);
  if (segments) return { kind: "path", segments };
  // A full path that failed decoding must not fall back to the legacy evaluator.
  if (/^\s*{{\s*\$json(?:\.|\[)[\s\S]*}}\s*$/.test(text) && !/}}[\s\S]*{{/.test(text)) return invalid;
  // Preserve the existing worker's root, run ID and simple interpolation syntax.
  // Reject incomplete braces, arbitrary code and unsupported cross-node syntax.
  const supported = /^(?:\$run\.id|\$json(?:\.[$a-zA-Z_][\w$]*(?:\.[$a-zA-Z_][\w$]*|\[\d+\])*)?)$/;
  const nodeReference = /^\$node\[("(?:[^"\\]|\\.)+")\]\.(?:item(?:\((?:"(?:[^"\\]|\\.)*")?\))?\.json|(?:first|last|all)(?:\((?:"(?:[^"\\]|\\.)*")?\))?\.json)(?:\.(?:[$a-zA-Z_][\w$]*)|\[\d+\]|\["(?:[^"\\]|\\.)*"\])*$/;
  const tokens = [...text.matchAll(/{{\s*([^{}]+?)\s*}}/g)];
  if (!tokens.length || tokens.some(token => {
    const expression = token[1].trim();
    if (supported.test(expression)) return false;
    if (!nodeReference.test(expression)) return true;
    const path = expression.split(".json")[1] ?? "";
    return /(?:^|\.|\[")(__proto__|prototype|constructor)(?:\]|"|\.|$)/.test(path);
  }) ||
      /[{}]/.test(text.replace(/{{\s*([^{}]+?)\s*}}/g, ""))) return invalid;
  return { kind: "expression", value: text };
}

export type OperandEdit = { operand: OperandDraft; text: string };
export type OperandHistory = { past: OperandEdit[]; future: OperandEdit[] };
export const emptyOperandHistory = (): OperandHistory => ({ past: [], future: [] });
export function rememberOperand(history: OperandHistory, current: OperandEdit): OperandHistory {
  return { past: [...history.past.slice(-99), current], future: [] };
}
export function travelOperandHistory(history: OperandHistory, current: OperandEdit, redo: boolean): { history: OperandHistory; edit: OperandEdit } | null {
  const stack = redo ? history.future : history.past;
  const edit = stack.at(-1);
  if (!edit) return null;
  return { edit, history: redo
    ? { past: [...history.past, current], future: history.future.slice(0, -1) }
    : { past: history.past.slice(0, -1), future: [...history.future, current] } };
}

export function inferFieldType(types: string[]): ConditionType | undefined {
  const concrete = [...new Set(types.filter(type => type !== "null" && type !== "undefined"))];
  if (concrete.length !== 1) return undefined;
  const type = concrete[0];
  return type === "string" || type === "number" || type === "boolean" || type === "array" || type === "object" ? type : undefined;
}

export function parseFixedValue(text: string, type: string): OperandDraft {
  const invalid: OperandDraft = { kind: "invalid", source: "literal", text, valueType: type };
  if (type === "dateTime" && !text.trim()) return invalid;
  if (type === "string" || type === "dateTime") return { kind: "literal", value: text };
  if (type === "number") {
    if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text.trim()) || !Number.isFinite(Number(text))) return invalid;
    return { kind: "literal", value: Number(text) };
  }
  if (type === "boolean") return text === "true" || text === "false" ? { kind: "literal", value: text === "true" } : invalid;
  try {
    const value: JsonValue = JSON.parse(text, (_key, entry: unknown) => {
      if (typeof entry === "number" && !Number.isFinite(entry)) throw Error("Invalid number");
      return entry;
    });
    if (type === "array" && !Array.isArray(value)) return invalid;
    if (type === "object" && (value === null || typeof value !== "object" || Array.isArray(value))) return invalid;
    if (type === "scalar" && value !== null && typeof value === "object") return invalid;
    return { kind: "literal", value };
  } catch { return invalid; }
}

export function readSamplePath(json: unknown, segments: (string | number)[]): unknown {
  return segments.reduce<unknown>((value, segment) => value !== null && typeof value === "object" &&
    (typeof segment !== "number" || Array.isArray(value)) && Object.hasOwn(value, segment)
    ? (value as Record<string | number, unknown>)[segment] : undefined, json);
}

// Preview only the simple current-item expressions supported by the existing worker.
// Mapped paths preserve arbitrary keys via segments, not executable JavaScript.
function sampleCrossNodeExpression(expression: string, context: {
  items: unknown;
  sourceNodeRunId?: string | null;
  nodeRuns: Array<{ id: string; nodeId: string; outputItemsByPort: Record<string, unknown[]> }>;
} | undefined): { available: boolean; value?: unknown } {
  const parsed = /^\s*{{\s*\$node\[("(?:[^"\\]|\\.)+")\]\.(item|first|last|all)(?:\(("(?:[^"\\]|\\.)*")?\))?\.json((?:\.[a-zA-Z_$][\w$]*|\[\d+\]|\["(?:[^"\\]|\\.)*"\])*)\s*}}\s*$/.exec(expression);
  if (!parsed || !context || !Array.isArray(context.items) || !context.items.length) return { available: false };
  const [, nodeIdText, selector, portText, path = ""] = parsed;
  const nodeId = JSON.parse(nodeIdText) as string;
  const port = portText ? JSON.parse(portText) as string : "";
  const input = context.items[0] as { itemId?: string; lineage?: Array<{ nodeRunId: string; nodeId: string; outputPort: string; itemId: string }> };
  if (!input?.itemId || !context.sourceNodeRunId) return { available: false };
  const runs = new Map(context.nodeRuns.map((entry) => [entry.id, entry]));
  const sourceRun = runs.get(context.sourceNodeRunId);
  if (!sourceRun) return { available: false };
  const sourcePorts = Object.entries(sourceRun.outputItemsByPort)
    .filter(([, items]) => items.some((entry) => (entry as { itemId?: string }).itemId === input.itemId))
    .map(([outputPort]) => ({ nodeRunId: sourceRun.id, nodeId: sourceRun.nodeId, outputPort, itemId: input.itemId! }));
  const queue = [...sourcePorts];
  const seen = new Set<string>();
  let found: { nodeRun: (typeof context.nodeRuns)[number]; reference: (typeof queue)[number] } | undefined;
  while (queue.length) {
    const reference = queue.shift()!;
    if (seen.has(reference.nodeRunId)) continue;
    seen.add(reference.nodeRunId);
    const nodeRun = runs.get(reference.nodeRunId);
    if (!nodeRun) continue;
    if (nodeRun.nodeId === nodeId) { found = { nodeRun, reference }; break; }
    const outputs = nodeRun.outputItemsByPort[reference.outputPort] || [];
    const parent = outputs.find((entry) => (entry as { itemId?: string }).itemId === reference.itemId) as { lineage?: typeof queue } | undefined;
    queue.push(...(parent?.lineage || []));
  }
  if (!found) return { available: false };
  let values: unknown[];
  if (selector === "item") {
    const reference = found.reference;
    if (port && port !== reference.outputPort) return { available: false };
    const item = (found.nodeRun.outputItemsByPort[reference.outputPort] || []).find((entry) =>
      (entry as { itemId?: string }).itemId === reference.itemId) as { json?: unknown } | undefined;
    if (!item || !("json" in item)) return { available: false };
    values = [item.json];
  } else {
    const outputs = found.nodeRun.outputItemsByPort;
    const ports = Object.keys(outputs);
    const selectedPort = port || (ports.length === 1 ? ports[0] : "");
    if (!selectedPort || !Object.hasOwn(outputs, selectedPort)) return { available: false };
    values = outputs[selectedPort].map((entry) => (entry as { json?: unknown }).json);
    if (selector === "first") values = values.length ? [values[0]] : [];
    if (selector === "last") values = values.length ? [values.at(-1)] : [];
  }
  if (path) {
    const segments = [...path.matchAll(/\.([$a-zA-Z_][\w$]*)|\[(\d+)\]|\[("(?:[^"\\]|\\.)*")\]/g)]
      .map((match) => match[1] ?? (match[2] === undefined ? JSON.parse(match[3]) as string : Number(match[2])));
    values = values.map((value) => readSamplePath(value, segments));
  }
  return { available: true, value: selector === "all" ? values : values[0] };
}

export function sampleOperand(operand: OperandDraft, items: unknown, previewContext?: {
  items: unknown;
  sourceNodeRunId?: string | null;
  nodeRuns: Array<{ id: string; nodeId: string; outputItemsByPort: Record<string, unknown[]> }>;
}): { available: boolean; value?: unknown } {
  if (!Array.isArray(items) || !items.length || !items[0] || typeof items[0] !== "object" || !("json" in items[0])) return { available: false };
  const json: unknown = items[0].json;
  if (operand.kind === "literal") return { available: true, value: operand.value };
  if (operand.kind === "path" && operand.segments.length) return { available: true, value: readSamplePath(json, operand.segments) };
  if (operand.kind === "expression") {
    if (/^\s*{{\s*\$node\[/.test(operand.value)) return sampleCrossNodeExpression(operand.value, previewContext);
    const expr = operand.value.match(/^\s*{{\s*\$json((?:\.[$a-zA-Z_][\w$]*(?:\.[$a-zA-Z_][\w$]*|\[\d+\])*)?)\s*}}\s*$/);
    if (expr) {
      const segments = [...expr[1].matchAll(/\.([$a-zA-Z_][\w$]*)|\[(\d+)\]/g)].map(m => m[1] ?? Number(m[2]));
      return { available: true, value: readSamplePath(json, segments) };
    }
  }
  return { available: false };
}

export function defaultLiteral(type: string): OperandDraft {
  const values: Record<string, JsonValue> = {
    string: "", number: 0, boolean: false, array: [], object: {}, scalar: "", any: "",
    dateTime: "1970-01-01T00:00:00Z", json: null,
  };
  return { kind: "literal", value: Object.hasOwn(values, type) ? values[type] : "" };
}

export function chooseConditionOperator(rule: ConditionDraft, type: ConditionType, operator: string): ConditionDraft {
  const rightType = conditionOperators[type][operator];
  const previousType = rule.type ? conditionOperators[rule.type][rule.operator] : undefined;
  const next = { type, operator, left: rule.left };
  return rightType == null ? next : { ...next, right: rule.right && (previousType === rightType || !rule.type || rule.right.kind !== "literal") ? rule.right : defaultLiteral(rightType) };
}

export function mapConditionLeft(rule: ConditionDraft, reference: InputFieldReference): ConditionDraft {
  const inferred = inferFieldType(reference.types);
  const left = operandFromFieldReference(reference);
  const blank = rule.left.kind === "path" && rule.left.segments.length === 0;
  // Infer only for new/untyped conditions; never silently replace an established
  // comparison (e.g. DateTime is represented as a string in the input JSON).
  if (!inferred || (!blank && rule.type)) return { ...rule, left };
  const defaultExists = blank && rule.type === "string" && rule.operator === "exists";
  const operator = !defaultExists && Object.hasOwn(conditionOperators[inferred], rule.operator) ? rule.operator :
    Object.hasOwn(conditionOperators[inferred], "eq") ? "eq" : "exists";
  return chooseConditionOperator({ ...rule, left }, inferred, operator);
}

export function conditionValidationMessage(error: string): string {
  const condition = /^Condition (\d+): (.+)$/.exec(error);
  if (!condition) return error;
  const messages: Record<string, string> = {
    "invalid type": "請選擇資料型別。", "invalid operator": "請選擇比較方式。",
    "invalid left operand": "請設定有效的左值（可從 INPUT 拖入欄位）。",
    "invalid right operand": "請設定有效的右值。", "unexpected right operand": "此比較方式不需要右值。",
  };
  return `條件 ${condition[1]}：${messages[condition[2]] ?? condition[2]}`;
}
