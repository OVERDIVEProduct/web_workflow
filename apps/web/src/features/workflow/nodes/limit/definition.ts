import LimitSettings from "./LimitSettings";
import type { NodeDefinition } from "../nodeDefinition";

export const limitDefinition: NodeDefinition = {
  kind: "limit",
  name: "Limit",
  displayName: "限制",
  runLabel: "Limit",
  description: "僅輸出指定數量的資料；多條輸入路線會分別計算。",
  icon: "limit",
  inputHandles: ["input"],
  outputHandles: ["main"],
  defaultConfig: () => ({ count: 10, position: "first" }),
  initializeConfig: (config) => ({ ...limitDefinition.defaultConfig(), ...config }),
  prepareConfig: (config) => config.count !== undefined && (config.count === "" || !Number.isInteger(Number(config.count)) || Number(config.count) < 0)
    ? { config, error: "Limit 數量須為非負整數" }
    : { config },
  Settings: LimitSettings,
};
