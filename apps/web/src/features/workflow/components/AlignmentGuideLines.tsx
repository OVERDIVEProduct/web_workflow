import { findAlignmentGuides } from "../alignmentGuides";
import type { WorkflowNode } from "../types/workflow";

export default function AlignmentGuideLines({ targets, neighbors, zoom, preview = false }: {
  targets: WorkflowNode[]; neighbors: WorkflowNode[]; zoom: number; preview?: boolean;
}) {
  const lines = findAlignmentGuides(targets, neighbors, zoom, preview);
  if (!lines.length) return null;
  return <svg className="board-alignment-guides" data-guide-mode={preview ? "preview" : "drag"} aria-hidden="true">
    {lines.map((line, index) => <line key={index} className="board-alignment-line" {...line} />)}
  </svg>;
}
