export type ViewerItem = { json: Record<string, unknown> };
export function validViewerItems(items: unknown): items is ViewerItem[] {
  return Array.isArray(items) && items.every(item => item !== null && typeof item === "object" && Object.hasOwn(item, "json") && item.json !== null && typeof item.json === "object" && !Array.isArray(item.json));
}
export const typeName = (value: unknown): string =>
  value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
export const isContainer = (value: unknown): value is Record<string, unknown> | unknown[] =>
  value !== null && typeof value === 'object';
export const displayValue = (value: unknown): string => {
  if (value === undefined) return 'undefined';
  if (value === '') return 'empty string';
  if (Array.isArray(value) && !value.length) return 'empty array';
  if (isContainer(value) && !Object.keys(value).length) return 'empty object';
  return typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
};
export const getFields = (items: ViewerItem[]): string[] =>
  [...new Set(items.flatMap(item => Object.keys(item.json)))];
export const readField = (item: ViewerItem, key: string): unknown =>
  Object.hasOwn(item.json, key) ? item.json[key] : undefined;
export const displayItems = (items: ViewerItem[]) => items.map(item => item.json);
export const searchItems = (items: ViewerItem[], query: string) => {
  const term = query.trim().toLowerCase();
  return term ? items.filter(item => JSON.stringify(item.json).toLowerCase().includes(term)) : items;
};
export const pageInfo = (count: number, size: number, page: number) => {
  const pages = Math.max(1, Math.ceil(count / size));
  const current = Math.max(0, Math.min(page, pages - 1));
  return { pages, current, start: current * size, end: Math.min(count, (current + 1) * size) };
};
export type SchemaField = { name: string; index?: number; types: string[]; example: unknown; children: SchemaField[] };
// Bounded schema preview; table columns and searches use the complete run.
export function buildSchema(values: unknown[], depth = 0, explicitIndices = false): SchemaField[] {
  if (depth >= 12) return [];
  const groups = new Map<string | number, unknown[]>();
  for (const value of values) {
    const entries: [string | number, unknown][] = Array.isArray(value)
      ? value.slice(0, 25).map((entry, index) => [explicitIndices ? index : '[]', entry])
      : isContainer(value) ? Object.entries(value) : [];
    for (const [key, child] of entries) {
      const group = groups.get(key) ?? [];
      if (group.length < 200) group.push(child);
      groups.set(key, group);
    }
  }
  return Array.from(groups, ([key, group]) => ({
    ...(typeof key === 'number' ? { name: `[${key}]`, index: key } : { name: key }),
    types: [...new Set(group.map(typeName))],
    example: group[0],
    children: buildSchema(group, depth + 1, explicitIndices),
  }));
}

// All three tabs read the same selected result and search filter. Schema is a
// bounded overview; Table and JSON share the exact same page of filtered Items.
export function viewerSlice(items: ViewerItem[], query: string, pageSize: number, page: number) {
  const filtered = searchItems(items, query);
  const info = pageInfo(filtered.length, pageSize, page);
  return { filtered, info, rows: filtered.slice(info.start, info.end), schemaItems: filtered.slice(0, 200) };
}
