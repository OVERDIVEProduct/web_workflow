import { t } from "../../../preferences/translations";
import { getPreferences } from "../../../preferences/preferences";
import { validateExpression } from "../../../../../../../packages/shared/src/expression.js";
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
      return { config, error: t(getPreferences().language, "validationHttpUrl") };
    if (config.urlMode === "expression" && !validateExpression(config.url)) return { config, error: t(getPreferences().language, "validationHttpUrlExpression") };
    for (const rows of [config.query, config.headers]) if (Array.isArray(rows) && rows.some(r=>r?.enabled!==false && r?.name && r.valueMode==="expression" && !validateExpression(r.value))) return {config,error:t(getPreferences().language, "validationHttpParameterExpression")};
    if (config.bodyEnabled && config.bodyMode === "expression" && !validateExpression(config.body)) return {config,error:t(getPreferences().language, "validationHttpBodyExpression")};
    if (
      config.bodyEnabled &&
      typeof config.body === "string" &&
      config.body.trim() &&
      (config.bodyMode === "fixed" || !config.body.includes("{{"))
    ) {
      try {
        JSON.parse(config.body);
      } catch (error) {
        return { config, error: error instanceof Error ? error.message : t(getPreferences().language, "validationJson") };
      }
    }
    return { config };
  },
  Settings: HttpRequestEditor as unknown as NodeDefinition["Settings"],
};
