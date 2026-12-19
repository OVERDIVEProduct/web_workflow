import type { WorkflowEdge } from "./types/workflow";

export const defaultArrowFontSize = 12;
export const minimumArrowFontSize = 8;
export const maximumArrowFontSize = 96;

export function arrowFontSize(edge: Pick<WorkflowEdge, "labelStyle">) {
  const value = edge.labelStyle?.fontSize;
  const size = typeof value === "number" ? value : typeof value === "string" ? Number.parseFloat(value) : NaN;
  return Number.isFinite(size) && size > 0 ? size : defaultArrowFontSize;
}
