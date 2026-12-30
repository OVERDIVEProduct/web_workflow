import { t } from "../../../preferences/translations";
import { getPreferences } from "../../../preferences/preferences";
import { validateExpression } from "../../../../../../../packages/shared/src/expression.js";
import SetSettings from "./SetSettings";
import type { NodeDefinition } from "../nodeDefinition";
import { invalidFieldValue } from "../shared/FieldValue";

export const setDefinition: NodeDefinition = {
  kind: "set",
  name: "Edit Fields (Set)",
  displayName: "Set Data",
  runLabel: "Edit Fields",
  toolTag: "ACTION",
  toolName: "設定資料",
  toolSummary: "設定與整理工作流程中的資料欄位。",
  toolOrder: 3,
  description: "新增、修改或移除輸入項目的欄位。可使用 {{$json.field}} 引用目前資料。",
  icon: "set",
  creationLabel: "新節點",
  inputHandles: ["input"],
  outputHandles: ["main"],
  defaultConfig: () => ({ keepOtherFields: true, fields: [{ name: "newField", value: "{{$json.value}}" }] }),
  initializeConfig: (config) => ({ ...setDefinition.defaultConfig(), ...config }),
  prepareConfig: (config) => {
    const fields = config.fields as Array<{ name?: unknown; remove?: boolean; value?: unknown; valueMode?: string }> | undefined;
    if (
      config.fields !== undefined &&
      (!Array.isArray(fields) ||
        fields.some((field) => typeof field?.name !== "string" || !field.name.trim() || (!field.remove && (field.value === invalidFieldValue || (field.valueMode === "expression" && !validateExpression(field.value))))))
    )
      return { config, error: t(getPreferences().language, "validationSet") };
    return Array.isArray(fields) && fields.some((field) => field.value === invalidFieldValue)
      ? { config: { ...config, fields: fields.map((field) => field.value === invalidFieldValue ? { ...field, value: "" } : field) } }
      : { config };
  },
  Settings: SetSettings,
};
