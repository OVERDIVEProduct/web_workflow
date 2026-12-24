export const defaultShapeSize = 160;
export const minimumShapeSize = 24;

export const shapes = [
  ["editorCircle", "M50 1a49 49 0 1 1 0 98a49 49 0 1 1 0-98Z"],
  ["editorSquare", "M1 1H99V99H1Z"],
  ["editorRoundedSquare", "M13 1H87Q99 1 99 13V87Q99 99 87 99H13Q1 99 1 87V13Q1 1 13 1Z"],
  ["editorDiamond", "M50 1L99 50 50 99 1 50Z"], ["editorTriangle", "M50 1L99 99H1Z"],
  ["editorInvertedTriangle", "M1 1H99L50 99Z"], ["editorFoldedCorner", "M1 1H65L99 50 65 99H1L35 50Z"],
  ["editorDocument", "M1 1H99V88Q75 74 50 88T1 88Z"], ["editorHexagon", "M25 1H75L99 50 75 99H25L1 50Z"],
  ["editorParallelogram", "M24 1H99L76 99H1Z"], ["editorReversedParallelogram", "M1 1H76L99 99H24Z"],
  ["editorTrapezoid", "M24 1H76L99 99H1Z"], ["editorInvertedPentagon", "M1 1H99V60L50 99 1 60Z"],
  ["editorPentagon", "M50 1L99 39 80 99H20L1 39Z"], ["editorOctagon", "M30 1H70L99 30V70L70 99H30L1 70V30Z"],
  ["editorCross", "M35 1H65V35H99V65H65V99H35V65H1V35H35Z"],
  ["editorLeftArrow", "M1 50L45 1V30H99V70H45V99Z"], ["editorRightArrow", "M99 50L55 1V30H1V70H55V99Z"],
  ["editorStar", "M50 1L62 35 99 37 70 60 80 98 50 76 20 98 30 60 1 37 38 35Z"],
  ["editorSpeechBubble", "M12 1H88Q99 1 99 12V68Q99 80 88 80H41L17 99V80H12Q1 80 1 68V12Q1 1 12 1Z"],
] as const;

type ShapeTextLayout = {
  /** Figma 內距：上、右、下、左（px）。 */
  padding: readonly [number, number, number, number];
  textAlign: "left" | "center" | "right";
  verticalAlign: "top" | "center";
};

// 對應 shapes 的順序；2026-12-06 依 Figma 809:8 的實際樣式同步。
export const shapeTextLayouts = [
  { padding: [40, 32, 40, 32], textAlign: "center", verticalAlign: "center" }, // 圓形
  { padding: [15, 15, 20, 15], textAlign: "center", verticalAlign: "center" }, // 方形
  { padding: [15, 15, 20, 15], textAlign: "center", verticalAlign: "center" }, // 圓角方形
  { padding: [60, 32, 60, 32], textAlign: "center", verticalAlign: "center" }, // 菱形
  { padding: [80, 50, 34, 50], textAlign: "center", verticalAlign: "center" }, // 三角形
  { padding: [34, 50, 80, 50], textAlign: "center", verticalAlign: "center" }, // 倒三角形
  { padding: [54, 34, 54, 51], textAlign: "center", verticalAlign: "center" }, // 折角形
  { padding: [15, 15, 39, 15], textAlign: "center", verticalAlign: "center" }, // 文件
  { padding: [40, 28, 40, 28], textAlign: "center", verticalAlign: "center" }, // 六邊形
  { padding: [52, 32, 52, 32], textAlign: "center", verticalAlign: "center" }, // 平行四邊形
  { padding: [52, 32, 52, 32], textAlign: "center", verticalAlign: "center" }, // 反向平行四邊形
  { padding: [72, 26, 29, 26], textAlign: "center", verticalAlign: "center" }, // 梯形
  { padding: [15, 15, 64, 15], textAlign: "center", verticalAlign: "center" }, // 倒五邊形
  { padding: [62, 32, 42, 32], textAlign: "center", verticalAlign: "center" }, // 五邊形
  { padding: [49, 15, 49, 15], textAlign: "center", verticalAlign: "center" }, // 八邊形
  { padding: [60, 15, 60, 15], textAlign: "center", verticalAlign: "center" }, // 十字形
  { padding: [60, 15, 60, 36], textAlign: "center", verticalAlign: "center" }, // 向左箭頭
  { padding: [60, 36, 60, 15], textAlign: "center", verticalAlign: "center" }, // 向右箭頭
  { padding: [60, 40, 66, 40], textAlign: "center", verticalAlign: "center" }, // 星形
  { padding: [15, 15, 43, 15], textAlign: "center", verticalAlign: "center" }, // 對話框
] as const satisfies readonly ShapeTextLayout[];

export function getShapeTextLayout(index: number) {
  return shapeTextLayouts[index] ?? shapeTextLayouts[1];
}

// All shapes resize freely; Shift constrains the current gesture's ratio.
export const resizableShapeIndexes = new Set(shapes.map((_, index) => index));
