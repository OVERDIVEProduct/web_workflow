export const translations = {
  "zh-TW": {
    settings: "設定", language: "語言 Language", theme: "主題顏色", toolbar: "編輯工具列位置",
    light: "淺色", dark: "深色", side: "側邊", bottom: "底邊",
    toolbarLabel: "白板工具", select: "選取", pan: "移動畫布", sticky: "新增便條紙",
    stickyDisabled: "白板唯讀，無法新增便條紙",
    textDisabled: "白板唯讀，無法新增文字",
    shapeDisabled: "白板唯讀，無法新增圖形",
    importDisabled: "白板唯讀，無法匯入",
    text: "文字", shape: "圖形", comment: "新增留言", template: "範本",
    templateUnavailable: "範本（尚未開放）", nodes: "節點工具", import: "匯入白板 JSON", export: "匯出白板 JSON",
  },
  en: {
    settings: "Settings", language: "語言 Language", theme: "Theme", toolbar: "Editor toolbar position",
    light: "Light", dark: "Dark", side: "Side", bottom: "Bottom",
    toolbarLabel: "Board tools", select: "Select", pan: "Pan canvas", sticky: "Add sticky note",
    stickyDisabled: "Read-only board. Cannot add sticky notes",
    textDisabled: "Read-only board. Cannot add text",
    shapeDisabled: "Read-only board. Cannot add shapes",
    importDisabled: "Read-only board. Cannot import",
    text: "Text", shape: "Shape", comment: "Add comment", template: "Templates",
    templateUnavailable: "Templates (unavailable)", nodes: "Node tools", import: "Import board JSON", export: "Export board JSON",
  },
} as const;

export function t(language: "zh-TW" | "en", key: keyof typeof translations.en): string {
  return translations[language][key];
}
