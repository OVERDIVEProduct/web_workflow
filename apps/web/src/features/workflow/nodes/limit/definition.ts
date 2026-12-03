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
  initializeConfig: (config) => ({ count: 10, position: "first", ...config }),
  Settings: LimitSettings,
};
