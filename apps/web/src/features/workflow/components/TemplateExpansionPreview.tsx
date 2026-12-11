import { useId } from "react";
import { getBezierPath, getSmoothStepPath, getStraightPath, Position } from "@xyflow/react";
import { shapes } from "./shapeOptions";
import type { WorkflowEdge, WorkflowNode } from "../types/workflow";
import { annotationNodeSize } from "../shapeExpansion";
import { annotationHandleId, annotationSides } from "../annotationConnections";
import AlignmentGuideLines from "./AlignmentGuideLines";

const positions = { left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom };
type Side = keyof typeof positions;
function endpoint(node: WorkflowNode, handle: string | null | undefined, type: "source" | "target", fallback: Side) {
  const side = annotationSides.find(value => annotationHandleId(node, type, value) === handle) ?? fallback;
  const { width, height } = annotationNodeSize(node);
  const offset = node.data.templateGeometry ? 6 : 16;
  return {
    x: node.position.x + (side === "left" ? -offset : side === "right" ? width + offset : width / 2),
    y: node.position.y + (side === "top" ? -offset : side === "bottom" ? height + offset : height / 2),
    position: positions[side],
  };
}

export default function TemplateExpansionPreview({ added, edges, members, current, zoom }: {
  added: WorkflowNode[]; edges: WorkflowEdge[]; members?: WorkflowNode[]; current: WorkflowNode[]; zoom: number;
}) {
  const marker = `expansion-preview-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const lookup = new Map([...current, ...(members ?? []), ...added].map(node => [node.id, node]));
  const addedIds = new Set(added.map(node => node.id));
  return <><svg className="template-expansion-preview" aria-hidden="true" data-preview-count={added.length}>
    <defs><marker id={marker} viewBox="0 0 12 12" refX="10" refY="6" markerWidth="10" markerHeight="10" orient="auto">
      <path d="M4 2L10 6L4 10" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </marker></defs>
    {edges.map(edge => {
      const source = lookup.get(edge.source), target = lookup.get(edge.target);
      if (!source || !target) return null;
      const a = endpoint(source, edge.sourceHandle, "source", "right"), b = endpoint(target, edge.targetHandle, "target", "left");
      const routing = edge.data?.flowRouting as { offset?: number; stepPosition?: number } | undefined;
      const args = { sourceX: a.x, sourceY: a.y, targetX: b.x, targetY: b.y, sourcePosition: a.position, targetPosition: b.position,
        ...(typeof routing?.offset === "number" && typeof routing.stepPosition === "number" ? routing : {}) };
      const path = edge.data?.arrowPath === 2 ? getStraightPath(args)[0]
        : edge.data?.arrowPath === 1 ? getBezierPath(args)[0] : getSmoothStepPath(args)[0];
      return <path key={edge.id} className="template-expansion-preview-link" d={path} markerEnd={`url(#${marker})`} />;
    })}
    {added.map(node => {
      const { width, height } = annotationNodeSize(node);
      const kind = node.data.config?.kind;
      const radius = node.data.config?.borderRadius;
      const shapeIndex = Number(node.data.config?.shapeIndex ?? (radius === 80 ? 0 : radius ? 2 : 1));
      const shape = kind === "shape" ? shapes[shapeIndex] : undefined;
      return <g key={node.id} className="template-expansion-preview-object" data-preview-id={node.id}
        data-preview-x={node.position.x} data-preview-y={node.position.y}
        data-preview-width={width} data-preview-height={height} transform={`translate(${node.position.x} ${node.position.y})`}>
        {shape ? <svg width={width} height={height} viewBox="0 0 100 100" preserveAspectRatio="none" overflow="visible">
          <path d={shape[1]} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg> : <rect width={width} height={height} rx={kind === "text" ? 0 : 6} />}
      </g>;
    })}
  </svg><AlignmentGuideLines targets={added} neighbors={[...lookup.values()].filter(node => !addedIds.has(node.id))} zoom={zoom} preview /></>;
}
