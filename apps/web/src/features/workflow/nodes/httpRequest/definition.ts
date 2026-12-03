import HttpRequestEditor, { defaults } from "./HttpRequestEditor";
import type { NodeDefinition } from "../nodeDefinition";

export const httpRequestDefinition: NodeDefinition = {
  kind: "httpRequest",
  name: "HTTP Request",
  displayName: "HTTP Request",
  runLabel: "HTTP Request",
  description: "向指定 API 發送 HTTP 請求，並將回應資料傳給下一個節點。",
  icon: "httpRequest",
  creationLabel: "請在後續設定欄位",
  inputHandles: ["input"],
  outputHandles: ["main"],
  defaultConfig: () => defaults() as unknown as Record<string, unknown>,
  initializeConfig: (config) => ({ ...defaults(), ...config, auth: "None" }),
  Settings: HttpRequestEditor as unknown as NodeDefinition["Settings"],
};
