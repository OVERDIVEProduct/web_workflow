import { t } from "../../../preferences/translations";
import { getPreferences } from "../../../preferences/preferences";
import type { NodeDefinition } from "../nodeDefinition";
import { isInitialItems } from "../../../../../../../packages/shared/src/workflowData.js";

export const manualTriggerDefinition: NodeDefinition = {
  kind: "manualTrigger",
  name: "Manual Trigger",
  displayName: "Trigger",
  runLabel: "Manual Trigger",
  toolTag: "TRIGGER",
  toolName: "手動觸發節點",
  toolSummary: "點擊執行即可啟動工作流程，適合測試節點與驗證自動化步驟。",
  toolOrder: 0,
  maxInstances: 1,
  maxInstancesError: "每個 Workflow 最多只能有一個 Manual Trigger。",
  missingTriggerError: "請先新增 Manual Trigger",
  isTrigger: true,
  description: "手動執行工作流程時，將以下 JSON 作為第一批輸出資料。",
  icon: "manualTrigger",
  creationLabel: "新節點",
  initialLabel: "Manual Trigger",
  inputHandles: [],
  outputHandles: ["main"],
  defaultConfig: () => ({ initialItems: [{}] }),
  initializeConfig: (config) => ({ ...manualTriggerDefinition.defaultConfig(), ...config }),
  prepareConfig: (config) => config.initialItems !== undefined && !isInitialItems(config.initialItems)
    ? { config, error: t(getPreferences().language, "validationInitialItems") }
    : { config },
};
