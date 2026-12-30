import { t } from "../../../preferences/translations";
import { getPreferences } from "../../../preferences/preferences";
import SortSettings from "./SortSettings";
import type { NodeDefinition } from "../nodeDefinition";
import { validMappedPath } from "../shared/parameterMapping";

export const sortDefinition: NodeDefinition = {
  kind: "sort",
  name: "Sort",
  displayName: "排序",
  runLabel: "Sort",
  toolTag: "ACTION",
  toolName: "排序",
  toolSummary: "依欄位排序輸入資料。",
  toolOrder: 5,
  description: "依指定欄位排序本次收到的資料；多條輸入路線會分別排序。",
  icon: "sort",
  creationLabel: "新節點",
  inputHandles: ["input"],
  outputHandles: ["main"],
  defaultConfig: () => ({ fields: [{ field: "value", direction: "asc" }] }),
  initializeConfig: (config) => Array.isArray(config.fields) ? { ...sortDefinition.defaultConfig(), ...config } : {
    ...sortDefinition.defaultConfig(),
    ...config,
    fields: [{ field: String(config.field || "value"), direction: String(config.direction || "asc") }],
  },
  prepareConfig: (config) => {
    const fields = config.fields as Array<{ field?: unknown }> | undefined;
    return config.fields !== undefined && (!Array.isArray(fields) || fields.some((field) => typeof field?.field !== "string" || !validMappedPath(field.field)))
      ? { config, error: t(getPreferences().language, "validationSort") }
      : { config };
  },
  Settings: SortSettings,
};
