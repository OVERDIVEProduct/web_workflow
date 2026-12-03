import HttpRequestEditor, { defaults } from "./HttpRequestEditor";
import type { NodeDefinition } from "../nodeDefinition";

export const httpRequestDefinition: NodeDefinition = {
  kind: "httpRequest",
  name: "HTTP Request",
  displayName: "HTTP Request",
  runLabel: "HTTP Request",
  toolTag: "ACTION",
  toolName: "HTTP Request",
  toolSummary: "向 API 發送 HTTP 請求，取得或傳送資料，串接外部服務。",
  toolOrder: 1,
  description: "向指定 API 發送 HTTP 請求，並將回應資料傳給下一個節點。",
  icon: "httpRequest",
  creationLabel: "請在後續設定欄位",
  initialLabel: "HTTP Request",
  initialConfig: { method: "GET", url: "https://jsonplaceholder.typicode.com/todos" },
  inputHandles: ["input"],
  outputHandles: ["main"],
  defaultConfig: () => defaults() as unknown as Record<string, unknown>,
  initializeConfig: (config) => ({ ...httpRequestDefinition.defaultConfig(), ...config, auth: "None" }),
  prepareConfig: (config) => {
    if (typeof config.url !== "string" || !config.url.trim())
      return { config, error: "請輸入 HTTP URL。" };
    if (
      config.bodyEnabled &&
      typeof config.body === "string" &&
      config.body.trim() &&
      !config.body.includes("{{")
    ) {
      try {
        JSON.parse(config.body);
      } catch (error) {
        return { config, error: error instanceof Error ? error.message : "JSON 格式錯誤" };
      }
    }
    return { config };
  },
  Settings: HttpRequestEditor as unknown as NodeDefinition["Settings"],
};
