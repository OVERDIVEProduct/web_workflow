import ManualTriggerSettings from "./ManualTriggerSettings";
import type { NodeDefinition } from "../nodeDefinition";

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
  initializeConfig: (config) => ({ initialItems: [{}], ...config }),
  Settings: ManualTriggerSettings as NodeDefinition["Settings"],
};
