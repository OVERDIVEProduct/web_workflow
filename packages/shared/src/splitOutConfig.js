import { parseExpressionPath } from './expression.js';

export function parseSplitOutFieldPath(path) {
  if (typeof path !== 'string' || !path.trim()) return null;
  const text = path.trim();
  try {
    const segments = parseExpressionPath(text.startsWith('[') ? text : '.' + text);
    return segments.length && typeof segments[0] === 'string' ? segments : null;
  } catch { return null; }
}

export function normalizeSplitOutConfig(config = {}) {
  const fieldPath = typeof config.fieldPath === "string"
    ? config.fieldPath
    : typeof config.field === "string" ? config.field : "";
  return { ...config, fieldPath, includeOtherFields: config.includeOtherFields !== false };
}

export function validateSplitOutConfig(config = {}) {
  const normalized = normalizeSplitOutConfig(config);
  return parseSplitOutFieldPath(normalized.fieldPath)
    ? { config: normalized }
    : { config: normalized, error: "Split Out 欄位路徑無效，請輸入有效的陣列欄位路徑" };
}

export function readSplitOutField(value, segments) {
  return segments.reduce((current, segment) => current !== null && typeof current === "object" &&
    (typeof segment !== "number" || Array.isArray(current)) && Object.hasOwn(current, segment) ? current[segment] : undefined, value);
}

export function replaceSplitOutField(source, segments, value) {
  const result = structuredClone(source);
  let target = result;
  for (const segment of segments.slice(0, -1)) {
    if (target === null || typeof target !== "object" || !Object.hasOwn(target, segment) ||
        target[segment] === null || typeof target[segment] !== "object") {
      throw new Error("Split Out 欄位路徑在輸入資料中不存在");
    }
    target = target[segment];
  }
  const last = segments.at(-1);
  if (target === null || typeof target !== "object" || !Object.hasOwn(target, last)) {
    throw new Error("Split Out 欄位路徑在輸入資料中不存在");
  }
  target[last] = structuredClone(value);
  return result;
}
