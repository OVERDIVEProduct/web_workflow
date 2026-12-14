import type { WorkflowNode } from "./types/workflow";

export type AlignmentLine = { x1: number; y1: number; x2: number; y2: number };
export function alignmentBounds(node: WorkflowNode) {
  const geometry = node.data.templateGeometry;
  return { ...node.position,
    width: geometry?.width ?? node.measured?.width ?? node.width ?? 160,
    height: geometry?.height ?? node.measured?.height ?? node.height ?? (node.data.config?.kind === "text" ? 40 : 160),
  };
}

export function findAlignmentGuides(targets: WorkflowNode[], neighbors: WorkflowNode[], zoom = 1, centersOnly = false) {
  const lines = new Map<string, AlignmentLine>();
  const tolerance = 3 / Math.max(zoom, 0.01);
  const fractions = centersOnly ? [0.5] : [0, 0.5, 1];
  for (const target of targets) {
    if (target.hidden || target.type !== "stickyNote") continue;
    const a = alignmentBounds(target);
    for (const neighbor of neighbors) {
      if (neighbor.id === target.id || neighbor.hidden || neighbor.type !== "stickyNote") continue;
      const b = alignmentBounds(neighbor);
      for (const axis of ["x", "y"] as const) {
        const length = axis === "x" ? "width" : "height";
        for (const fraction of fractions) for (const otherFraction of fractions) {
          const coordinate = a[axis] + a[length] * fraction;
          if (Math.abs(coordinate - b[axis] - b[length] * otherFraction) > tolerance) continue;
          const key = `${axis}:${coordinate.toFixed(4)}`;
          const previous = lines.get(key);
          lines.set(key, axis === "y"
            ? { x1: Math.min(previous?.x1 ?? a.x, a.x, b.x), x2: Math.max(previous?.x2 ?? a.x + a.width, a.x + a.width, b.x + b.width), y1: coordinate, y2: coordinate }
            : { x1: coordinate, x2: coordinate, y1: Math.min(previous?.y1 ?? a.y, a.y, b.y), y2: Math.max(previous?.y2 ?? a.y + a.height, a.y + a.height, b.y + b.height) });
        }
      }
    }
  }
  return [...lines.values()];
}

export function snapDraggedAnnotations(nodes: WorkflowNode[], movingIds: Set<string>, zoom = 1) {
  const moving = nodes.filter(node => movingIds.has(node.id));
  if (!moving.length || moving.some(node => node.type !== "stickyNote" || node.hidden || node.resizing)) return nodes;
  const boxes = moving.map(alignmentBounds);
  const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y));
  const bounds = { x, y, width: Math.max(...boxes.map(box => box.x + box.width)) - x,
    height: Math.max(...boxes.map(box => box.y + box.height)) - y };
  const threshold = 6 / Math.max(zoom, 0.01);
  const offset = { x: 0, y: 0 };
  for (const axis of ["x", "y"] as const) {
    const length = axis === "x" ? "width" : "height";
    let distance = Infinity;
    for (const neighbor of nodes) {
      if (movingIds.has(neighbor.id) || neighbor.type !== "stickyNote" || neighbor.hidden) continue;
      const box = alignmentBounds(neighbor);
      for (const fraction of [0.5, 0, 1]) for (const otherFraction of [0.5, 0, 1]) {
        const delta = box[axis] + box[length] * otherFraction - bounds[axis] - bounds[length] * fraction;
        if (Math.abs(delta) <= threshold && Math.abs(delta) < distance) {
          distance = Math.abs(delta);
          offset[axis] = delta;
        }
      }
    }
  }
  if (!offset.x && !offset.y) return nodes;
  return nodes.map(node => !movingIds.has(node.id) ? node : {
    ...node, position: { x: node.position.x + offset.x, y: node.position.y + offset.y },
  });
}
