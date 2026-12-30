import { t, type TranslationKey } from "../../../preferences/translations.ts";
import { previewExpression, validateExpression } from "../../../../../../../packages/shared/src/expression.js";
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
  if (!validateExpression(text)) return invalid;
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

export function sampleOperand(operand: OperandDraft, items: unknown, previewContext?: {
  items: unknown;
  sourceNodeRunId?: string | null;
  nodeRuns: Array<{ id: string; nodeId: string; runId?: string; status?: string; outputItemsByPort: Record<string, unknown[]> }>;
  runId?: string;
  workflowId?: string;
}): { available: boolean; value?: unknown } {
  // Browsing an ancestor changes the mapping source, not the current execution input.
  const actual = previewContext ? previewContext.items : items;
  if (!Array.isArray(actual) || !actual.length || !actual[0] || typeof actual[0] !== "object" || !("json" in actual[0])) return { available: false };
  const json: unknown = actual[0].json;
  if (operand.kind === "literal") return { available: true, value: operand.value };
  if (operand.kind === "path" && operand.segments.length) return { available: true, value: readSamplePath(json, operand.segments) };
  if (operand.kind === "expression") return previewExpression(operand.value, actual[0], previewContext);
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

export function conditionValidationMessage(error: string, language: "zh-TW" | "en" = "zh-TW"): string {
  const condition = /^Condition (\d+): (invalid type|invalid operator|invalid left operand|invalid right operand|unexpected right operand)$/.exec(error);
  if (condition) {
    const keys: Record<string, TranslationKey> = {
      "invalid type": "conditionInvalidType", "invalid operator": "conditionInvalidOperator",
      "invalid left operand": "conditionInvalidLeft", "invalid right operand": "conditionInvalidRight",
      "unexpected right operand": "conditionUnexpectedRight",
    };
    return t(language, keys[condition[2]], { number: condition[1] });
  }
  const keys: Record<string, TranslationKey> = {
    "Condition config must be an object": "conditionConfigObject", "Unsupported condition version": "conditionVersionUnsupported",
    "Invalid condition combinator": "conditionInvalidCombine", "Invalid condition type validation mode": "conditionInvalidValidation",
    "Invalid condition case option": "conditionInvalidCase", "At least one condition is required": "conditionRequired",
  };
  return keys[error] ? t(language, keys[error]) : error;
}
