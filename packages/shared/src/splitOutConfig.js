const identifier = /^[a-zA-Z_$][\w$]*$/;

export function parseSplitOutFieldPath(path) {
  if (typeof path !== "string" || !path.trim()) return null;
  const value = path.trim();
  const segments = [];
  let index = 0;
  const first = value.slice(index).match(/^[a-zA-Z_$][\w$]*/);
  if (!first) return null;
  segments.push(first[0]);
  index += first[0].length;
  while (index < value.length) {
    if (value[index] === ".") {
      const match = value.slice(index + 1).match(/^[a-zA-Z_$][\w$]*/);
      if (!match) return null;
      segments.push(match[0]);
      index += match[0].length + 1;
      continue;
    }
    if (value[index] === "[") {
      const remainder = value.slice(index);
      const number = remainder.match(/^\[(\d+)\]/);
      if (number) {
        segments.push(Number(number[1]));
        index += number[0].length;
        continue;
      }
      const quoted = remainder.match(/^\[("(?:[^"\\]|\\.)*")\]/);
      if (!quoted) return null;
      let key;
      try { key = JSON.parse(quoted[1]); } catch { return null; }
      if (typeof key !== "string" || !key || ["__proto__", "prototype", "constructor"].includes(key)) return null;
      segments.push(key);
      index += quoted[0].length;
      continue;
    }
    return null;
  }
  if (segments.some((segment) => typeof segment === "string" &&
      ["__proto__", "prototype", "constructor"].includes(segment))) return null;
  return segments;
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
    Object.hasOwn(current, segment) ? current[segment] : undefined, value);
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
