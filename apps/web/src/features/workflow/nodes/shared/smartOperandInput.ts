import type { JsonValue } from '../../../../../../../packages/shared/src/workflowData.js';
import type { InputFieldReference } from './inputFieldDrag.ts';
import type { OperandDraft } from './typedConditionForm.ts';
import { formatFieldExpression, parseConditionExpression, parseFixedValue } from './conditionInput.ts';

// Internal Value drags are typed data, never executable text, even if the
// sample contains expression delimiters. Only accept JSON-compatible values.
function isJsonValue(value: unknown, ancestors = new Set<object>()): value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || value === null || ancestors.has(value)) return false;
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return false;
  ancestors.add(value);
  const valid = Array.isArray(value)
    ? Array.from(value).every(entry => isJsonValue(entry, ancestors))
    : Object.values(value).every(entry => isJsonValue(entry, ancestors));
  ancestors.delete(value);
  return valid;
}
export function operandFromMapping(reference: InputFieldReference): OperandDraft {
  if (!reference.valueSource) return { kind: 'path', segments: reference.segments };
  const value = reference.valueSource.value;
  return isJsonValue(value) ? { kind: 'literal', value: structuredClone(value) } :
    { kind: 'invalid', source: 'literal', text: '無法表示為 JSON 的資料值' };
}
export function mappingHint(reference: InputFieldReference, limit = 160): string {
  if (!reference.valueSource) return `Expression：${formatFieldExpression(reference.segments, reference.source)}`.slice(0, limit);
  const value = reference.valueSource.value;
  const prefix = `Fixed（${valueType(value)}）：`;
  let text: string;
  try { text = typeof value === 'string' ? value : JSON.stringify(value) ?? 'undefined'; }
  catch { text = '無法表示為 JSON 的資料值'; }
  return (prefix + text).slice(0, limit);
}
export function valueType(value: unknown): string {
  return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
}
export function literalMatches(value: JsonValue, expected: string): boolean {
  const type = valueType(value);
  return expected === 'any' || (expected === 'scalar' ? ['null','string','number','boolean'].includes(type) :
    type === (expected === 'dateTime' ? 'string' : expected));
}
// Clipboard text has no reliable original type. The selected comparison type
// governs conversion. JSON containers are recognized as data, not interpolated.
export function parsePastedOperand(text: string, expected: string, current: OperandDraft): OperandDraft {
  if (!text.trim()) {
    if (current.kind === 'literal' || (current.kind === 'invalid' && current.source === 'literal'))
      return parseFixedValue(text, expected === 'any' || expected === 'scalar' ? 'string' : expected);
    return parseConditionExpression(text);
  }
  const flexible = expected === 'any' || expected === 'scalar';
  const json = parseFixedValue(text, 'json');
  // A serialized JSON container or quoted JSON string is data even when its
  // contents include template delimiters. Do not evaluate nested strings.
  const jsonData = json.kind === 'literal' && (typeof json.value === 'object' && json.value !== null ||
    typeof json.value === 'string');
  if (!jsonData && (/^\s*{{/.test(text) || /{{\s*\$(?:json|run|\()/.test(text))) return parseConditionExpression(text);
  if (!flexible) return parseFixedValue(text, expected);
  // Plain text such as 00123 remains text; valid JSON keeps its type. A
  // container in a scalar comparison is preserved, with a type warning.
  if (json.kind === 'literal') return json;
  return { kind: 'literal', value: text };
}
