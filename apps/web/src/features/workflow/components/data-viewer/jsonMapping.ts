import type { InputFieldReference } from '../../nodes/shared/inputFieldDrag.ts';
import { typeName, type ViewerItem } from './dataViewerUtils.ts';

export type JsonMappingToken = { text: string; kind?: 'key' | 'string' | 'number' | 'literal'; reference?: InputFieldReference; indexLabel?: string };

// The outer array is a display-only list of Items, not part of $json.
// Keep formatting identical to JSON.stringify(..., null, 2).
export function jsonMappingTokens(items: ViewerItem[]): JsonMappingToken[] {
  const tokens: JsonMappingToken[] = [];
  const push = (text: string, kind?: JsonMappingToken['kind'], reference?: InputFieldReference) => tokens.push({ text, kind, reference });
  const pad = (depth: number) => '  '.repeat(depth);
  const visit = (value: unknown, path: InputFieldReference['segments'], depth: number) => {
    const reference = path.length ? { segments: path, types: [typeName(value)], valueSource: { value } } : undefined;
    if (value !== null && typeof value === 'object') {
      const array = Array.isArray(value);
      const entries: [string | number, unknown][] = array ? value.map((v, i) => [i, v]) : Object.entries(value);
      push(array ? '[' : '{', undefined, reference);
      entries.forEach(([key, child], i) => {
        const next = [...path, key];
        push('\n' + pad(depth + 1));
        if (array) {
          // UI-only index handle. Empty text preserves the exact original JSON.
          tokens.push({ text: "", indexLabel: `[${key}]`, reference: { segments: next, types: [typeName(child)] } });
        } else { push(JSON.stringify(key), 'key', { segments: next, types: [typeName(child)] }); push(': '); }
        visit(child, next, depth + 1);
        if (i < entries.length - 1) push(',');
      });
      if (entries.length) push('\n' + pad(depth));
      push(array ? ']' : '}');
    } else {
      push(JSON.stringify(value) ?? 'null', typeof value === 'string' ? 'string' : typeof value === 'number' ? 'number' : 'literal', reference);
    }
  };
  const displayed = JSON.parse(JSON.stringify(items.map(item => item.json))) as unknown[];
  push('[');
  displayed.forEach((item, i) => { push('\n  '); visit(item, [], 1); if (i < displayed.length - 1) push(','); });
  if (displayed.length) push('\n');
  push(']');
  return tokens;
}
