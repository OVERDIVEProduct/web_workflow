import { normalizeSplitOutConfig, validateSplitOutConfig } from "../../../../../../../packages/shared/src/splitOutConfig.js";
import type { NodeDefinition } from "../nodeDefinition";
import SplitOutSettings from "./SplitOutSettings";

export const splitOutDefinition: NodeDefinition = {
  kind: "splitOut",
  name: "Split Out",
  displayName: "拆分陣列",
  runLabel: "Split Out",
  toolTag: "ACTION",
  toolName: "拆分陣列",
  toolSummary: "將陣列欄位拆成多筆資料，逐筆傳給下一個節點。",
  toolOrder: 7,
  description: "將指定陣列中的每個值輸出為一筆資料。",
  icon: "splitOut",
  creationLabel: "新節點",
  inputHandles: ["input"],
  outputHandles: ["main"],
  defaultConfig: () => ({ fieldPath: "", includeOtherFields: true }),
  initializeConfig: (config) => normalizeSplitOutConfig(config),
  prepareConfig: (config) => validateSplitOutConfig(config),
  Settings: SplitOutSettings,
};
