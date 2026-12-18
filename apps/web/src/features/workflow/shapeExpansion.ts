import { annotationHandleId, type AnnotationSide } from "./annotationConnections";
import { minimumShapeSize } from "./components/shapeOptions";
import type { WorkflowNode, WorkflowEdge } from "./types/workflow";

export function annotationNodeSize(node: WorkflowNode) {
  const kind = node.data.config?.kind ?? "sticky";
  const minimumWidth = kind === "sticky" ? 96 : kind === "shape" ? minimumShapeSize : 160;
  const minimumHeight = kind === "text" ? 40 : kind === "sticky" ? 96 : minimumShapeSize;
  return node.data.templateGeometry ?? {
    width: Math.max(minimumWidth, node.measured?.width ?? node.width ?? 160),
    height: Math.max(minimumHeight, node.measured?.height ?? node.height ?? 160),
  };
}

export function isGeneralExpandableAnnotation(node: WorkflowNode) {
  const kind = node.data.config?.kind ?? "sticky";
  return node.type === "stickyNote" && (kind === "shape" || kind === "sticky" || kind === "text") &&
    !node.data.templateGeometry && !node.data.templateGrouped && !node.hidden && node.connectable !== false;
}

export function extendGeneralAnnotation(source: WorkflowNode, side: AnnotationSide, boardNodes: WorkflowNode[]) {
  if (!isGeneralExpandableAnnotation(source)) return;
  const shape = source.data.config?.kind === "shape";
  const size = annotationNodeSize(source);
  const horizontal = side === "left" || side === "right";
  const sign = side === "left" || side === "top" ? -1 : 1;
  const position = { ...source.position };
  const axis = horizontal ? "x" : "y", length = horizontal ? "width" : "height";
  position[axis] += sign * (size[length] + 48);
  for (let i = 0; i < boardNodes.length; i++) {
    const obstacle = boardNodes.find(node => {
      if (node.hidden) return false;
      const box = annotationNodeSize(node);
      return position.x < node.position.x + box.width && node.position.x < position.x + size.width &&
        position.y < node.position.y + box.height && node.position.y < position.y + size.height;
    });
    if (!obstacle) break;
    position[axis] = obstacle.position[axis] + (sign > 0 ? annotationNodeSize(obstacle)[length] + 48 : -size[length] - 48);
  }
  const config = structuredClone(source.data.config ?? {});
  delete config.link;
  const node: WorkflowNode = {
    id: crypto.randomUUID(), type: "stickyNote", position, ...size,
    style: { ...source.style, ...size },
    data: { label: "", config: { ...config, ...(shape || config.kind === "text" ? { minimumHeight: size.height } : {}) } },
  };
  const opposite = { left: "right", right: "left", top: "bottom", bottom: "top" } as const;
  const edge: WorkflowEdge | undefined = shape ? {
    id: crypto.randomUUID(), type: "overdrive", source: source.id, target: node.id,
    sourceHandle: annotationHandleId(source, "source", side),
    targetHandle: annotationHandleId(node, "target", opposite[side]),
    style: { stroke: "#B1B1B7", strokeWidth: 2 }, data: { arrowPath: 0, arrowStart: 0, arrowEnd: 1 },
  } : undefined;
  return { node, edge };
}
