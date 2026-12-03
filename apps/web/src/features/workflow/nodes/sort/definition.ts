import SortSettings from "./SortSettings";
import type { NodeDefinition } from "../nodeDefinition";

export const sortDefinition: NodeDefinition = {
  kind: "sort",
  name: "Sort",
  displayName: "排序",
  runLabel: "Sort",
  description: "依指定欄位排序本次收到的資料；多條輸入路線會分別排序。",
  icon: "sort",
  inputHandles: ["input"],
  outputHandles: ["main"],
  defaultConfig: () => ({ fields: [{ field: "value", direction: "asc" }] }),
  initializeConfig: (config) => Array.isArray(config.fields) ? config : {
    ...config,
    fields: [{ field: String(config.field || "value"), direction: String(config.direction || "asc") }],
  },
  Settings: SortSettings,
};
