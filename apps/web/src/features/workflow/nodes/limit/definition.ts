import { t } from "../../../preferences/translations";
import { getPreferences } from "../../../preferences/preferences";
import LimitSettings from "./LimitSettings";
import type { NodeDefinition } from "../nodeDefinition";

export const limitDefinition: NodeDefinition = {
  kind: "limit",
  name: "Limit",
  displayName: "限制",
  runLabel: "Limit",
  toolTag: "ACTION",
  toolName: "限制",
  toolSummary: "限制傳遞至後續節點的資料筆數。",
  toolOrder: 6,
  description: "僅輸出指定數量的資料；多條輸入路線會分別計算。",
  icon: "limit",
  creationLabel: "新節點",
  inputHandles: ["input"],
  outputHandles: ["main"],
  defaultConfig: () => ({ count: 10, position: "first" }),
  initializeConfig: (config) => ({ ...limitDefinition.defaultConfig(), ...config }),
  prepareConfig: (config) => config.count !== undefined && (config.count === "" || !Number.isInteger(Number(config.count)) || Number(config.count) < 0)
    ? { config, error: t(getPreferences().language, "validationLimit") }
    : { config },
  Settings: LimitSettings,
};
