import IfSettings from "./IfSettings";
import type { NodeDefinition } from "../nodeDefinition";
import { prepareConditionConfig } from "../shared/conditionConfigValidation";
import { newConditionConfig } from "../shared/typedConditionForm";

export const ifDefinition: NodeDefinition = {
  kind: "if",
  name: "IF",
  displayName: "條件判斷",
  runLabel: "IF",
  toolTag: "FILTER",
  toolName: "條件判斷",
  toolSummary: "依條件將資料分別送往 True 或 False 分支。",
  toolOrder: 2,
  description: "逐筆判斷 INPUT，依條件從 True / False 兩個輸出端口傳遞。",
  icon: "if",
  creationLabel: "新節點",
  inputHandles: ["input"],
  outputHandles: ["true", "false"],
  defaultConfig: () => ({ conditions: [{ field: "value", operator: "notEmpty", value: "" }], combine: "and" }),
  createConfig: () => newConditionConfig(),
  initializeConfig: (config) => Object.hasOwn(config, "conditionVersion") ? config : {
    ...ifDefinition.defaultConfig(),
    ...config,
    conditions: Array.isArray(config.conditions) ? config.conditions : [{ field: String(config.field || "value"), operator: String(config.operator || "notEmpty"), value: config.value ?? "" }],
  },
  prepareConfig: prepareConditionConfig,
  Settings: IfSettings,
};
