import type { Connection } from "@xyflow/react";
import type { WorkflowEdge, WorkflowNode } from "./types/workflow";

export const annotationSides = ["left", "right", "top", "bottom"] as const;
export type AnnotationSide = typeof annotationSides[number];
type PortType = "source" | "target";

// Preserve existing handle IDs so saved boards do not need migration.
const handles = {
  source: { left: "out-left", right: "out", top: "out-top", bottom: "out-bottom" },
  target: { left: "in", right: "in-right", top: "in-top", bottom: "in-bottom" },
};
export function annotationHandleId(node: WorkflowNode, type: PortType, side: AnnotationSide) {
  return node.data.templateGeometry ? `template-${type}-${side}` : handles[type][side];
}

export function annotationPortEnabled(node: WorkflowNode, type: PortType, side: AnnotationSide) {
  if (node.type !== "stickyNote" || node.hidden || node.connectable === false || node.data.templateGrouped) return false;
  if (node.data.learningCell) {
    return node.data.learningCell.order === 0 && side === (type === "source" ? "right" : "left");
  }
  return true;
}

export function canConnectAnnotations(connection: Connection, nodes: WorkflowNode[], edges: WorkflowEdge[]) {
  if (connection.source === connection.target) return false;
  const source = nodes.find(node => node.id === connection.source);
  const target = nodes.find(node => node.id === connection.target);
  if (!source || !target) return false;
  const hasPort = (node: WorkflowNode, type: PortType, handle: string | null) => annotationSides.some(side =>
    annotationHandleId(node, type, side) === handle && annotationPortEnabled(node, type, side));
  return hasPort(source, "source", connection.sourceHandle) && hasPort(target, "target", connection.targetHandle) &&
    !edges.some(edge => edge.source === connection.source && edge.target === connection.target &&
      edge.sourceHandle === connection.sourceHandle && edge.targetHandle === connection.targetHandle);
}

// Canvas relationships may contain cycles; they must never enter workflow execution.
export function withoutAnnotations(graph: { nodes: WorkflowNode[]; edges: WorkflowEdge[] }) {
  const nodes = graph.nodes.filter(node => node.type !== "stickyNote");
  const ids = new Set(nodes.map(node => node.id));
  return { nodes, edges: graph.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)) };
}
