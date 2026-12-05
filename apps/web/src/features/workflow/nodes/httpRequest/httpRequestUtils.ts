import type { Config, HttpRow } from "./httpRequestTypes";

const DEFAULT_HTTP_URL = "https://tcgbusfs.blob.core.windows.net/dotapp/youbike/v2/youbike_immediate.json";

export const createRow = (name = "", value = "", expression = false): HttpRow => ({
  id: crypto.randomUUID(),
  enabled: true,
  name,
  value,
  expression,
});

export const defaults = (): Config => ({
  method: "GET",
  url: DEFAULT_HTTP_URL,
  auth: "None",
  query: [],
  headers: [createRow("Accept", "application/json")],
  bodyEnabled: false,
  body: '{\n  "example": true\n}',
  timeout: 30000,
});

export const storeKeyFor = (workflowId: string, nodeId: string) =>
  `overdrive:http-request:${workflowId}:${nodeId}`;

export function loadConfig(storeKey: string): Config {
  try {
    const saved = localStorage.getItem(storeKey);
    const parsed = saved ? (JSON.parse(saved) as Partial<Config>) : {};
    return { ...defaults(), ...parsed, auth: "None" };
  } catch {
    return defaults();
  }
}

export function parseJson(text: string): { value: unknown; error: string } {
  if (!text.trim()) return { value: {}, error: "" };
  try {
    return { value: JSON.parse(text) as unknown, error: "" };
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : "JSON 格式錯誤" };
  }
}

export function valueText(value: unknown): string {
  return typeof value === "object" && value !== null
    ? JSON.stringify(value)
    : String(value ?? "");
}

export function asRows(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value))
    return value.map((item) => item && typeof item === "object" && !Array.isArray(item)
      ? item as Record<string, unknown>
      : { value: item });
  if (value && typeof value === "object") return [value as Record<string, unknown>];
  return value === null ? [] : [{ value }];
}

export function evaluate(raw: string, context: unknown): string {
  return raw.replace(/{{\s*([^{}]+)\s*}}/g, (_whole, expression: string) => {
    const matched = expression.trim().match(/^\$json((?:\.[a-zA-Z_$][\w$]*|\[\d+\])*)$/);
    if (!matched)
      throw new Error("示範版 Expression 僅支援 {{$json.欄位}} 與陣列索引，不執行任意 JavaScript。");
    const path = matched[1].match(/[a-zA-Z_$][\w$]*|\d+/g) || [];
    let cursor: unknown = context;
    for (const key of path) {
      if (cursor === null || typeof cursor !== "object" || !(key in (cursor as Record<string, unknown>)))
        throw new Error(`INPUT 沒有欄位：${key}`);
      cursor = (cursor as Record<string, unknown>)[key];
    }
    return valueText(cursor);
  });
}
