import { normalizeSplitOutConfig, parseSplitOutFieldPath, readSplitOutField, replaceSplitOutField } from "../../../../../packages/shared/src/splitOutConfig.js";
import { markItemOutputSource } from "../../itemLineage.js";

export function executeSplitOut(config, inputItems, maxItems = 10000) {
  const normalized = normalizeSplitOutConfig(config);
  const segments = parseSplitOutFieldPath(normalized.fieldPath);
  if (!segments) throw Error("Split Out 欄位路徑無效，請輸入有效的陣列欄位路徑");

  const output = [];
  for (let index = 0; index < inputItems.length; index += 1) {
    const input = inputItems[index];
    const values = readSplitOutField(input.json, segments);
    if (!Array.isArray(values)) {
      throw Error(`Split Out 第 ${index + 1} 筆資料的「${normalized.fieldPath}」不是陣列`);
    }
    for (const value of values) {
      if (output.length >= maxItems) throw Error(`Split Out 輸出超過 ${maxItems} 筆資料上限`);
      const json = normalized.includeOtherFields
        ? replaceSplitOutField(input.json, segments, value)
        : value !== null && typeof value === "object" && !Array.isArray(value)
          ? structuredClone(value)
          : { value: structuredClone(value) };
      output.push(markItemOutputSource({ json }, input.itemId));
    }
  }
  return { main: output };
}
