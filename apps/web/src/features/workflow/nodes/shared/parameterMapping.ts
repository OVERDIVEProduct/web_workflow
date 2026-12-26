import { parseExpressionPath, validateExpression } from '../../../../../../../packages/shared/src/expression.js';
import { formatFieldExpression } from './conditionInput.ts';
import { operandFromMapping } from './smartOperandInput.ts';
import type { InputFieldReference } from './inputFieldDrag.ts';
import type { JsonValue } from '../../../../../../../packages/shared/src/workflowData.js';

export const mappingKinds = ['filter','if','set','sort','limit','splitOut','httpRequest','discord'] as const;
export const supportsParameterMapping = (kind: string) => mappingKinds.some(value => value === kind);
export type ValueMode = 'fixed' | 'expression';
export type MappedValue = { value: JsonValue; mode: ValueMode };
export type MappingTargetKind = 'value' | 'name' | 'path' | 'arrayPath' | 'count' | 'url' | 'httpValue' | 'body';
export type MappingResult = { ok: true; mapped: MappedValue } | { ok: false; error: string };
const unsafe = new Set(['__proto__','constructor','prototype']);
const fail = (error: string): MappingResult => ({ ok: false, error });
const mapped = (value: JsonValue, mode: ValueMode = 'fixed'): MappingResult => ({ ok: true, mapped: { value, mode } });
export function formatMappedPath(segments: (string | number)[]): string {
  const expression = formatFieldExpression(segments);
  if (!expression || !validateExpression(expression)) return '';
  const path = expression.slice('{{ $json'.length, -' }}'.length);
  return path.startsWith('.') ? path.slice(1) : path;
}
export function validMappedPath(path: unknown): boolean {
  if (typeof path !== 'string' || !path.trim()) return false;
  try { const text=path.trim(); const segments=parseExpressionPath(text.startsWith('[') ? text : '.' + text); return segments.length > 0 && typeof segments[0] === 'string'; } catch { return false; }
}
export function mapParameter(reference: InputFieldReference, target: MappingTargetKind): MappingResult {
  const key = !reference.valueSource;
  if (target === 'path' || target === 'arrayPath') {
    if (!key || (reference.source && !reference.source.directInput)) return fail('請從實際 INPUT 或直接連入的上游端口拖曳 Key；此參數不是 Expression。');
    if (target === 'arrayPath' && !reference.types.includes('array')) return fail('Split Out 需要陣列欄位。');
    const path = formatMappedPath(reference.segments);
    return validMappedPath(path) ? mapped(path) : fail('欄位路徑無效。');
  }
  if (target === 'name') {
    const value = key ? reference.segments.at(-1) : reference.valueSource?.value;
    return typeof value === 'string' && value.trim() && !unsafe.has(value) ? mapped(value) : fail('名稱須為有效的文字。');
  }
  if (target === 'count') {
    const value = reference.valueSource?.value;
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? mapped(value) : fail('請拖曳非負整數 Value；Limit 的筆數是整批固定值。');
  }
  if (key) {
    const expression = formatFieldExpression(reference.segments, reference.source);
    return validateExpression(expression) ? mapped(expression, 'expression') : fail('無效或不支援的 Expression 路徑。');
  }
  const operand = operandFromMapping(reference);
  if (operand.kind !== 'literal') return fail('資料不是有效 JSON 值。');
  const value = operand.value;
  if (target === 'url') return typeof value === 'string' && value.trim() ? mapped(value) : fail('URL 需要文字值。');
  if (target === 'body') return mapped(JSON.stringify(value));
  if (target === 'httpValue') return mapped(typeof value === 'string' ? value : JSON.stringify(value));
  return mapped(value);
}
export function inferValueMode(value: unknown, mode?: ValueMode): ValueMode {
  return mode ?? (typeof value === 'string' && value.includes('{{') ? 'expression' : 'fixed');
}
