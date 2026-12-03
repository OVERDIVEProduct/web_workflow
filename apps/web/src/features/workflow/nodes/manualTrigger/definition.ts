import ManualTriggerSettings from "./ManualTriggerSettings";
import type { NodeDefinition } from "../nodeDefinition";
import { isInitialItems } from "../../../../../../../packages/shared/src/workflowData.js";

export const manualTriggerDefinition: NodeDefinition = {
  kind: "manualTrigger",
  name: "Manual Trigger",
  displayName: "Trigger",
  runLabel: "Manual Trigger",
  maxInstances: 1,
  description: "手動執行工作流程時，將以下 JSON 作為第一批輸出資料。",
  icon: "manualTrigger",
  inputHandles: [],
  outputHandles: ["main"],
  defaultConfig: () => ({ initialItems: [{}] }),
  initializeConfig: (config) => ({ ...manualTriggerDefinition.defaultConfig(), ...config }),
  prepareConfig: (config) => config.initialItems !== undefined && !isInitialItems(config.initialItems)
    ? { config, error: "Initial Items 必須是 JSON 物件或物件陣列。" }
    : { config },
  Settings: ManualTriggerSettings as NodeDefinition["Settings"],
};
