import SetSettings from "./SetSettings";
import type { NodeDefinition } from "../nodeDefinition";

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
  initializeConfig: (config) => ({ keepOtherFields: true, fields: [{ name: "newField", value: "{{$json.value}}" }], ...config }),
  Settings: SetSettings,
};
