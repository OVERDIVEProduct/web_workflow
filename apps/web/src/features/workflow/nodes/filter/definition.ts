import FilterSettings from "./FilterSettings";
import type { NodeDefinition } from "../nodeDefinition";
import { prepareConditionConfig } from "../shared/conditionConfigValidation";

export const filterDefinition: NodeDefinition = {
  kind: "filter",
  name: "Filter",
  displayName: "Filter",
  runLabel: "Filter",
  description: "逐筆檢查 INPUT，僅將符合條件的項目傳給下一個節點。",
  icon: "filter",
  inputHandles: ["input"],
  outputHandles: ["main", "discarded"],
  defaultConfig: () => ({ conditions: [{ field: "value", operator: "notEmpty", value: "" }], combine: "and" }),
  initializeConfig: (config) => Object.hasOwn(config, "conditionVersion") ? config : {
    ...filterDefinition.defaultConfig(),
    ...config,
    conditions: Array.isArray(config.conditions) ? config.conditions : [{ field: String(config.field || "value"), operator: String(config.operator || "notEmpty"), value: config.value ?? "" }],
  },
  prepareConfig: prepareConditionConfig,
  Settings: FilterSettings,
};
