import SetSettings from "./SetSettings";
import type { NodeDefinition } from "../nodeDefinition";
import { invalidFieldValue } from "../shared/FieldValue";

export const setDefinition: NodeDefinition = {
  kind: "set",
  name: "Edit Fields (Set)",
  displayName: "Set Data",
  runLabel: "Edit Fields",
  description: "新增、修改或移除輸入項目的欄位。可使用 {{$json.field}} 引用目前資料。",
  icon: "set",
  inputHandles: ["input"],
  outputHandles: ["main"],
  defaultConfig: () => ({ keepOtherFields: true, fields: [{ name: "newField", value: "{{$json.value}}" }] }),
  initializeConfig: (config) => ({ ...setDefinition.defaultConfig(), ...config }),
  prepareConfig: (config) => {
    const fields = config.fields as Array<{ name?: unknown; remove?: boolean; value?: unknown }> | undefined;
    if (
      config.fields !== undefined &&
      (!Array.isArray(fields) ||
        fields.some((field) => typeof field?.name !== "string" || !field.name.trim() || (!field.remove && field.value === invalidFieldValue)))
    )
      return { config, error: "請修正 Set 的欄位名稱或欄位值。" };
    return Array.isArray(fields) && fields.some((field) => field.value === invalidFieldValue)
      ? { config: { ...config, fields: fields.map((field) => field.value === invalidFieldValue ? { ...field, value: "" } : field) } }
      : { config };
  },
  Settings: SetSettings,
};
