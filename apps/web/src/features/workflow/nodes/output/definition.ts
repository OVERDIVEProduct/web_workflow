import OutputSettings from "./OutputSettings";
import type { NodeDefinition } from "../nodeDefinition";

export const outputDefinition: NodeDefinition = {
  kind: "output",
  name: "Output",
  displayName: "輸出",
  runLabel: "Output",
  description: "工作流程的終點，顯示每次接收到的輸入結果。",
  icon: "output",
  inputHandles: ["input"],
  outputHandles: [],
  defaultConfig: () => ({}),
  initializeConfig: (config) => ({ ...config }),
  prepareConfig: (config) => ({ config }),
  Settings: OutputSettings as NodeDefinition["Settings"],
};
