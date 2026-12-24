import { getSmoothStepPath, Position } from "@xyflow/react";
import { arrowFontSize, defaultArrowFontSize } from "../arrowLabelStyle";
import { paidTemplate } from '../../../../../../packages/shared/src/templateAccess.js';
import type { TemplateGroup, WorkflowEdge, WorkflowNode } from "../types/workflow";
import { boardTemplates, templateBorderColor, templateLineColor, type BoardTemplate, type Side, type TemplateNode } from "./catalog";

type Point = { x: number; y: number };
type Size = { width: number; height: number };
export type TemplateBounds = Point & Size;
export type ResizeDirection = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";

export const templateShapeIndex = { ellipse: 0, rectangle: 1, rounded: 2, diamond: 3 };
export const templateHandleId = (type: "source" | "target", side: Side) =>
  `template-${type}-${side}`;
export const templateSides = ["top", "right", "bottom", "left"] as const;
const oppositeSide = { top: "bottom", right: "left", bottom: "top", left: "right" } as const;
const journeyId = "journey-map";
export const flowObjectTypes = [
  { id: "start", labelKey: "templateStart" }, { id: "process", labelKey: "templateProcess" },
  { id: "decision", labelKey: "templateDecision" }, { id: "end", labelKey: "templateEnd" },
] as const;
export type FlowObjectType = (typeof flowObjectTypes)[number]["id"];
const extraPastels = [
  "#e9dff5", "#fae3d3", "#dce3f8", "#f6dfd9", "#edf1d0", "#e6dcf0",
  "#d8eee4", "#f4e0f1", "#d9e9f1", "#f2e8cd", "#dceeed", "#f5dce5",
];

function fillOf(node?: WorkflowNode) {
  const fill = node?.data.config?.backgroundColor;
  return typeof fill === "string" ? fill : undefined;
}

function rgbOf(fill: string) {
  const hex = fill.toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(hex)) return;
  return [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
}

function rgbHex(rgb: number[]) {
  return "#" + rgb.map(channel => Math.round(channel).toString(16).padStart(2, "0")).join("");
}

function hueOf(fill: string) {
  const rgb = rgbOf(fill);
  if (!rgb) return;
  const [red, green, blue] = rgb;
  const max = Math.max(...rgb);
  const chroma = max - Math.min(...rgb);
  if (chroma < 3) return;
  const segment = red === max ? (green - blue) / chroma
    : green === max ? 2 + (blue - red) / chroma : 4 + (red - green) / chroma;
  return (segment * 60 + 360) % 360;
}

function freshFamily(members: WorkflowNode[]) {
  const used = members.flatMap(node => [fillOf(node), node.data.timelineStageColor])
    .flatMap(fill => {
      const hue = fill && hueOf(fill);
      return typeof hue === "number" ? [hue] : [];
    });
  const distance = (hue: number) => used.reduce((nearest, existing) => {
    const delta = Math.abs(hue - existing);
    return Math.min(nearest, delta, 360 - delta);
  }, 180);
  const available = extraPastels.find(fill => distance(hueOf(fill)!) >= 16);
  if (available) return available;
  // When the named palette is exhausted, fill the largest remaining gap on the hue wheel.
  let hue = 0;
  for (let candidate = 1; candidate < 360; candidate++) {
    if (distance(candidate) > distance(hue)) hue = candidate;
  }
  const lightness = 0.89;
  const amplitude = 0.48 * (1 - lightness);
  const channel = (offset: number) => {
    const sector = (offset + hue / 30) % 12;
    return 255 * (lightness - amplitude * Math.max(-1, Math.min(sector - 3, 9 - sector, 1)));
  };
  return rgbHex([channel(0), channel(8), channel(4)]);
}

function pastel(fill: string, white = 0) {
  const rgb = rgbOf(fill);
  if (!rgb) return fill;
  const floor = Math.min(...rgb);
  const soften = floor < 200 ? (200 - floor) / (255 - floor) : 0;
  return rgbHex(rgb.map(channel => 255 - (255 - channel) * (1 - soften) * (1 - white)));
}

function applyFill(node: WorkflowNode, fill: string | undefined) {
  if (fill) node.data.config = { ...node.data.config, backgroundColor: fill };
}

function childFill(parent?: WorkflowNode) {
  const parentFill = fillOf(parent);
  return parentFill && parentFill !== "transparent" ? pastel(parentFill, 0.42) : "#f0f1f4";
}

function journeyRowFill(row: number, members: WorkflowNode[]) {
  const layout = boardTemplates.find(template => template.id === journeyId)!;
  const title = members.find(node => node.data.journeyCell?.row === row && node.data.journeyCell.column === -1);
  const original = layout.nodes.find(item => item.id.startsWith("row-") && item.label === title?.data.label);
  const fallbackFill = layout.nodes.find(item => item.id === `cell-0-${original?.id.slice(4)}`)?.fill;
  const counts = new Map<string, number>();
  for (const node of members) {
    if (node.data.journeyCell?.row !== row || node.data.journeyCell.column < 0 || node.data.config?.kind === "text") continue;
    const fill = fillOf(node)?.toLowerCase();
    if (fill && fill !== "transparent") counts.set(fill, (counts.get(fill) ?? 0) + 1);
  }
  let preferred = fallbackFill;
  for (const [fill, count] of counts) {
    if (count > (preferred ? counts.get(preferred) ?? 0 : 0)) preferred = fill;
  }
  return preferred ? pastel(preferred) : undefined;
}

function journeyCell(itemId: string) {
  const [role, first, second] = itemId.split("-");
  const index = Number(first);
  switch (role) {
    case "row": return { row: index, column: -1 };
    case "stage": return { row: -1, column: index };
    default: return { row: Number(second), column: index };
  }
}

function learningCell(itemId: string) {
  const [role, column, task] = itemId.split("-");
  return { column: Number(column), order: role === "stage" ? 0 : role === "goal" ? 4 : Number(task) + 1 };
}

export function groupTemplateId(group: TemplateGroup, members: WorkflowNode[]) {
  if (group.templateId) return group.templateId;
  const byId = new Map(members.map(node => [node.id, node]));
  return boardTemplates.find(template => template.nodes.every((node, index) =>
    byId.get(group.nodeIds[index])?.data.label === node.label))?.id;
}

export function resolveJourneyNodes(group: TemplateGroup, members: WorkflowNode[]) {
  if (group.templateId && group.templateId !== journeyId) return;
  if (group.templateId === journeyId && members.every(node => node.data.journeyCell)) return members;
  const layout = boardTemplates.find(template => template.id === journeyId)!;
  if (group.nodeIds.length !== members.length) return;
  const byId = new Map(members.map(node => [node.id, node]));
  const ordered = group.nodeIds.map(id => byId.get(id)!);
  if (ordered.length === layout.nodes.length && (group.templateId ||
    ordered.every((node, index) => node.data.label === layout.nodes[index].label))) {
    return ordered.map((node, index) => ({
      ...node, data: { ...node.data, journeyCell: journeyCell(layout.nodes[index].id) },
    }));
  }
  // Older placed journeys included six rows and a separate emotion cell in every column.
  if (ordered.length !== 34 || ordered[3].data.label !== "情緒變化") return;
  return ordered.map((node, index) => ({
    ...node,
    data: { ...node.data, journeyCell: index < 6 ? { row: index, column: -1 } : {
      row: (index - 6) % 7 - 1, column: Math.floor((index - 6) / 7),
    } },
  }));
}

export function openTemplateSides(node: WorkflowNode, edges: WorkflowEdge[]) {
  return templateSides.filter(side => !edges.some(edge =>
    (edge.source === node.id && edge.sourceHandle === templateHandleId("source", side)) ||
    (edge.target === node.id && edge.targetHandle === templateHandleId("target", side))));
}

function copyTemplateNode(node: WorkflowNode, position: Point, groupId?: string): WorkflowNode {
  const copy = structuredClone(node);
  delete copy.measured;
  return {
    ...copy, id: crypto.randomUUID(), position, selected: false, dragging: false,
    data: { ...copy.data, templateAddedToGroup: groupId },
  };
}

function extensionEdge(source: WorkflowNode, side: Side, target: WorkflowNode,
  groupId?: string, reference?: WorkflowEdge): WorkflowEdge {
  return {
    id: crypto.randomUUID(), type: "overdrive",
    source: source.id, target: target.id,
    sourceHandle: templateHandleId("source", side),
    targetHandle: templateHandleId("target", oppositeSide[side]),
    style: reference?.style ?? { stroke: templateLineColor, strokeWidth: 2 },
    data: { arrowPath: reference?.data?.arrowPath ?? 2, arrowStart: 0,
      arrowEnd: reference?.data?.arrowEnd ?? 0, templateAddedToGroup: groupId },
  };
}

export function extendTemplateNode(node: WorkflowNode, side: Side, boardNodes: WorkflowNode[],
  groupId?: string, reference?: WorkflowEdge) {
  const size = node.data.templateGeometry!;
  const step = {
    x: side === "right" ? size.width + 48 : side === "left" ? -size.width - 48 : 0,
    y: side === "bottom" ? size.height + 48 : side === "top" ? -size.height - 48 : 0,
  };
  const position = { x: node.position.x + step.x, y: node.position.y + step.y };
  const obstacles = boardNodes.map(other => ({
    ...other.position,
    width: other.data.templateGeometry?.width ?? other.measured?.width ?? other.width ?? 160,
    height: other.data.templateGeometry?.height ?? other.measured?.height ?? other.height ?? 160,
  }));
  for (let pass = 0; pass < obstacles.length; pass++) {
    const overlap = obstacles.find(other => position.x < other.x + other.width && other.x < position.x + size.width &&
      position.y < other.y + other.height && other.y < position.y + size.height);
    if (!overlap) break;
    if (step.x) position.x = step.x > 0 ? overlap.x + overlap.width + 48 : overlap.x - size.width - 48;
    else position.y = step.y > 0 ? overlap.y + overlap.height + 48 : overlap.y - size.height - 48;
  }
  const added = copyTemplateNode(node, position, groupId);
  return { nodes: [added], edges: [extensionEdge(node, side, added, groupId, reference)] };
}

function mindMapTree(members: WorkflowNode[], links: WorkflowEdge[]) {
  const byId = new Map(members.map(node => [node.id, node]));
  const root = members.find(node => node.data.mindMapRoot) ??
    members.find(node => node.data.label === "核心主題") ??
    members.find(node => !links.some(edge => edge.target === node.id && byId.has(edge.source)));
  if (!root) return;
  const routes = new Map<string, { parent: string; side: "left" | "right"; edge: WorkflowEdge }>();
  const children = new Map<string, WorkflowNode[]>();
  const queue = [root];
  for (const parent of queue) {
    for (const edge of links) {
      if (edge.source !== parent.id || edge.target === root.id || routes.has(edge.target)) continue;
      const child = byId.get(edge.target);
      if (!child) continue;
      const side = routes.get(parent.id)?.side ??
        (edge.sourceHandle === templateHandleId("source", "left") ||
          (edge.sourceHandle !== templateHandleId("source", "right") && child.position.x < parent.position.x) ? "left" : "right");
      routes.set(child.id, { parent: parent.id, side, edge });
      const siblings = children.get(parent.id) ?? [];
      siblings.push(child);
      children.set(parent.id, siblings);
      queue.push(child);
    }
  }
  for (const siblings of children.values()) siblings.sort((a, b) => nodeCenter(a).y - nodeCenter(b).y);
  return { root, routes, children, byId };
}

export function mindMapAddOptions(members: WorkflowNode[], links: WorkflowEdge[], id: string) {
  const tree = mindMapTree(members, links);
  if (tree?.root.id === id) return [
    { side: "left", labelKey: "editorAddSubtopicOnLeft" as const }, { side: "right", labelKey: "editorAddSubtopicOnRight" as const },
  ] as const;
  const route = tree?.routes.get(id);
  return route ? [
    { side: "top", labelKey: "editorAddSiblingTopicAbove" as const }, { side: "bottom", labelKey: "editorAddSiblingTopicBelow" as const },
    { side: route.side, labelKey: "editorAddChildTopic" as const },
  ] as const : [];
}

export function extendMindMapBranch(id: string, direction: Side, members: WorkflowNode[], links: WorkflowEdge[], groupId?: string) {
  const tree = mindMapTree(members, links);
  if (!tree) return;
  const { root, routes, children, byId } = tree;
  const selected = byId.get(id);
  const route = routes.get(id);
  if (!selected || (id === root.id ? direction !== "left" && direction !== "right"
    : !route || (direction !== "top" && direction !== "bottom" && direction !== route.side))) return;
  const side = route?.side ?? direction as "left" | "right";
  const sibling = direction === "top" || direction === "bottom";
  const parent = sibling ? byId.get(route!.parent)! : selected;
  const peers = children.get(parent.id) ?? [];
  const example = sibling ? selected : peers.find(node => routes.get(node.id)?.side === side) ?? parent;
  const added = copyTemplateNode(example, example.position, groupId);
  delete added.data.mindMapRoot;
  const topLevel = parent.id === root.id;
  const mainChildren = children.get(root.id) ?? [];
  const nextNumber = Math.max(mainChildren.length, ...mainChildren.map(node =>
    Number(/^子主題\s*(\d+)$/.exec(node.data.label)?.[1] ?? 0))) + 1;
  added.data.label = topLevel ? `子主題 ${nextNumber}` : "延伸主題";
  applyFill(added, topLevel ? freshFamily(members) : childFill(parent));
  const edge = extensionEdge(parent, side, added, groupId, route?.edge ?? links[0]);
  routes.set(added.id, { parent: parent.id, side, edge });
  const at = sibling ? peers.findIndex(node => node.id === id) + Number(direction === "bottom") : peers.length;
  children.set(parent.id, [...peers.slice(0, at), added, ...peers.slice(at)]);

  const size = (node: WorkflowNode) => node.data.templateGeometry!;
  const gapX = Math.max(42, size(root).width * 0.24);
  const gapY = Math.max(24, size(root).height * 0.3);
  const branchGap = gapY * 1.5;
  const spans = new Map<string, number>();
  const widths: number[] = [];
  const branches = (children.get(root.id) ?? []).filter(node => routes.get(node.id)?.side === side);
  function measure(node: WorkflowNode, depth: number): number {
    widths[depth] = Math.max(widths[depth] ?? 0, size(node).width);
    const items = children.get(node.id) ?? [];
    const height = Math.max(size(node).height,
      items.reduce((total, child) => total + measure(child, depth + 1), 0) + Math.max(0, items.length - 1) * gapY);
    spans.set(node.id, height);
    return height;
  }
  const total = branches.reduce((sum, branch) => sum + measure(branch, 0), 0) + (branches.length - 1) * branchGap;
  const columns: number[] = [];
  let x = side === "left" ? root.position.x : root.position.x + size(root).width;
  widths.forEach(width => {
    columns.push(side === "left" ? x - gapX - width / 2 : x + gapX + width / 2);
    x += (side === "left" ? -1 : 1) * (width + gapX);
  });
  const positioned = new Map<string, WorkflowNode>();
  function place(node: WorkflowNode, top: number, depth: number) {
    const span = spans.get(node.id)!;
    positioned.set(node.id, { ...node, position: { x: columns[depth] - size(node).width / 2,
      y: top + (span - size(node).height) / 2 } });
    const items = children.get(node.id) ?? [];
    const height = items.reduce((sum, child) => sum + spans.get(child.id)!, 0) + Math.max(0, items.length - 1) * gapY;
    let y = top + (span - height) / 2;
    for (const child of items) {
      place(child, y, depth + 1);
      y += spans.get(child.id)! + gapY;
    }
  }
  let y = nodeCenter(root).y - total / 2;
  for (const branch of branches) {
    place(branch, y, 0);
    y += spans.get(branch.id)! + branchGap;
  }
  const updatedEdges = [...routes.entries()].flatMap(([target, route]) => {
    if (target === added.id || !positioned.has(target)) return [];
    const sourceHandle = templateHandleId("source", side);
    const targetHandle = templateHandleId("target", oppositeSide[side]);
    return route.edge.sourceHandle === sourceHandle && route.edge.targetHandle === targetHandle ? []
      : [{ ...route.edge, sourceHandle, targetHandle }];
  });
  return { added: positioned.get(added.id)!, members: members.map(node => positioned.get(node.id) ?? node), edge, updatedEdges };
}

function nodeCenter(node: WorkflowNode) {
  const { width, height } = flowNodeSize(node);
  return { x: node.position.x + width / 2, y: node.position.y + height / 2 };
}

function facingSide(from: Point, to: Point): Side {
  const x = to.x - from.x, y = to.y - from.y;
  return Math.abs(x) >= Math.abs(y) ? (x >= 0 ? "right" : "left") : (y >= 0 ? "bottom" : "top");
}

export type FlowAddLocation = { nodeId: string; side: Side } | { edgeId: string };

function flowHandleSide(handle: string | null | undefined, type: "source" | "target") {
  return templateSides.find(side => handle === templateHandleId(type, side));
}

function flowInsertionSide(edge: WorkflowEdge, source: WorkflowNode, target: WorkflowNode, links: WorkflowEdge[]) {
  const origin = nodeCenter(source), end = nodeCenter(target);
  const out = flowHandleSide(edge.sourceHandle, "source");
  const input = flowHandleSide(edge.targetHandle, "target");
  const forward = input && oppositeSide[input];
  const merge = links.filter(link => link.target === target.id).length > 1;
  const hint = merge ? out ?? forward : forward ?? out;
  if (!hint) return facingSide(origin, end);
  const progress = hint === "right" ? end.x - origin.x : hint === "left" ? origin.x - end.x
    : hint === "bottom" ? end.y - origin.y : origin.y - end.y;
  return progress > 0 ? hint : facingSide(origin, end);
}

function flowNodeSize(node: WorkflowNode): Size {
  return {
    width: node.data.templateGeometry?.width ?? node.measured?.width ?? node.width ?? 160,
    height: node.data.templateGeometry?.height ?? node.measured?.height ?? node.height ?? 160,
  };
}

function overlapAt(a: Point, aSize: Size, b: Point, bSize: Size, gap = 12) {
  return Math.abs(a.x - b.x) < (aSize.width + bSize.width) / 2 + gap &&
    Math.abs(a.y - b.y) < (aSize.height + bSize.height) / 2 + gap;
}

type FlowRouting = { offset: number; stepPosition: number };
const defaultFlowRouting: FlowRouting = { offset: 20, stepPosition: 0.5 };
const portPositions = { left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom };

function readFlowRouting(edge: WorkflowEdge): FlowRouting {
  const data = edge.data?.flowRouting as Partial<FlowRouting> | undefined;
  return typeof data?.offset === "number" && typeof data.stepPosition === "number"
    ? { offset: data.offset, stepPosition: data.stepPosition } : defaultFlowRouting;
}

function flowRoute(edge: WorkflowEdge, source: WorkflowNode, target: WorkflowNode, hints: FlowRouting) {
  const from = flowHandleSide(edge.sourceHandle, "source") ?? facingSide(nodeCenter(source), nodeCenter(target));
  const to = flowHandleSide(edge.targetHandle, "target") ?? oppositeSide[from];
  const port = (node: WorkflowNode, side: Side) => {
    const size = flowNodeSize(node);
    return { x: node.position.x + size.width * (side === "left" ? 0 : side === "right" ? 1 : 0.5),
      y: node.position.y + size.height * (side === "top" ? 0 : side === "bottom" ? 1 : 0.5) };
  };
  const a = port(source, from), b = port(target, to);
  if (edge.type !== "overdrive" || (edge.data?.arrowPath ?? 0) !== 0) {
    return { segments: [[a, b] as const], label: undefined };
  }
  const [path, x, y] = getSmoothStepPath({
    sourceX: a.x, sourceY: a.y, targetX: b.x, targetY: b.y,
    sourcePosition: portPositions[from], targetPosition: portPositions[to], borderRadius: 0, ...hints,
  });
  const coordinates = path.match(/-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/gi)?.map(Number) ?? [];
  const segments: (readonly [Point, Point])[] = [];
  for (let i = 2; i < coordinates.length - 1; i += 2) {
    const p = { x: coordinates[i - 2], y: coordinates[i - 1] }, q = { x: coordinates[i], y: coordinates[i + 1] };
    if (p.x !== q.x || p.y !== q.y) segments.push([p, q]);
  }
  return { segments, label: { x, y } };
}

function routeSegmentHits(a: Point, b: Point, box: { center: Point; size: Size }) {
  return Math.min(a.x, b.x) <= box.center.x + box.size.width / 2 + 6 &&
    Math.max(a.x, b.x) >= box.center.x - box.size.width / 2 - 6 &&
    Math.min(a.y, b.y) <= box.center.y + box.size.height / 2 + 6 &&
    Math.max(a.y, b.y) >= box.center.y - box.size.height / 2 - 6;
}

function planFlowRoutes(edges: WorkflowEdge[], nodes: WorkflowNode[], changed: Set<string>) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const boxes = nodes.map(node => ({ id: node.id, center: nodeCenter(node), size: flowNodeSize(node) }));
  const routes = new Map<string, ReturnType<typeof flowRoute>>();
  const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  for (const edge of edges) {
    const source = byId.get(edge.source), target = byId.get(edge.target);
    if (source && target) routes.set(edge.id, flowRoute(edge, source, target, readFlowRouting(edge)));
  }
  return edges.flatMap(edge => {
    if (!changed.has(edge.id) || edge.type !== "overdrive" || (edge.data?.arrowPath ?? 0) !== 0) return [];
    const source = byId.get(edge.source), target = byId.get(edge.target);
    if (!source || !target) return [];
    const others = edges.filter(item => item.id !== edge.id && item.source !== edge.source &&
      item.source !== edge.target && item.target !== edge.source && item.target !== edge.target);
    const boxesOnPath = boxes.filter(box => box.id !== edge.source && box.id !== edge.target);
    const previous = readFlowRouting(edge);
    const candidates = [previous, defaultFlowRouting, ...[20, 32, 48, 72, 100].flatMap(offset =>
      [0.25, 0.5, 0.75].map(stepPosition => ({ offset, stepPosition })))];
    const fontSize = arrowFontSize(edge);
    const labelSize = { width: Math.max(fontSize, Array.from(String(edge.label ?? "")).length * fontSize), height: fontSize + 8 };
    let best = previous;
    let bestRoute = routes.get(edge.id)!;
    let lowest = Infinity;
    for (const hint of candidates) {
      const route = flowRoute(edge, source, target, hint);
      const hits = boxesOnPath.filter(box => route.segments.some(([a, b]) => routeSegmentHits(a, b, box))).length;
      const intersections = others.filter(other => routes.get(other.id)?.segments.some(([a, b]) =>
        route.segments.some(([c, d]) => cross(a, b, c) * cross(a, b, d) < 0 &&
          cross(c, d, a) * cross(c, d, b) < 0))).length;
      const label = route.label;
      const coveredLabel = edge.label && label && boxes.some(box => overlapAt(label, labelSize, box.center, box.size, 4));
      const score = hits * 100 + intersections * 13 + (coveredLabel ? 55 : 0);
      if (score >= lowest) continue;
      best = hint;
      bestRoute = route;
      lowest = score;
      if (!score) break;
    }
    routes.set(edge.id, bestRoute);
    if (best.offset === previous.offset && best.stepPosition === previous.stepPosition) return [];
    return [{ ...edge, data: { ...edge.data, flowRouting: best } }];
  });
}

export function addFlowObject(kind: FlowObjectType, location: FlowAddLocation, boardNodes: WorkflowNode[],
  links: WorkflowEdge[], groupId?: string) {
  const byId = new Map(boardNodes.map(node => [node.id, node]));
  const split = "edgeId" in location ? links.find(edge => edge.id === location.edgeId) : undefined;
  const anchor = byId.get(split?.source ?? ("nodeId" in location ? location.nodeId : ""));
  const target = split && byId.get(split.target);
  if (!anchor?.data.templateGeometry || ("edgeId" in location && (!split || !target?.data.templateGeometry))) return;
  const layout = boardTemplates.find(template => template.id === "flowchart")!;
  const spec = layout.nodes.find(item => item.id === kind)!;
  const anchorSpec = layout.nodes.find(item => item.shape !== "note" && item.shape !== "text" &&
    templateShapeIndex[item.shape] === anchor.data.config?.shapeIndex);
  const scale = anchorSpec ? Math.min(anchor.data.templateGeometry.width / anchorSpec.width,
    anchor.data.templateGeometry.height / anchorSpec.height) : 1;
  const size = { width: spec.width * scale, height: spec.height * scale };
  const origin = nodeCenter(anchor);
  const side = "side" in location ? location.side : flowInsertionSide(split!, anchor, target!, links);
  const horizontal = side === "left" || side === "right";
  const sign = side === "left" || side === "top" ? -1 : 1;
  const along = horizontal ? "x" : "y", across = horizontal ? "y" : "x";
  const length = horizontal ? "width" : "height";
  const gap = Math.max(36, 60 * scale);
  const distance = (anchor.data.templateGeometry[length] + size[length]) / 2 + gap;
  const targetCenter = target && nodeCenter(target);
  const startProjection = sign * origin[along];
  const alignTolerance = Math.max(16, 24 * scale);
  const distinctLane = targetCenter && Math.abs(origin[across] - targetCenter[across]) > alignTolerance;
  const exitsAcross = split && flowHandleSide(split.sourceHandle, "source") &&
    flowHandleSide(split.sourceHandle, "source") !== side;
  const lane = distinctLane && exitsAcross ? targetCenter[across] : origin[across];
  const targetProjection = targetCenter ? sign * targetCenter[along] : startProjection;
  const targetDistance = target ? (flowNodeSize(target)[length] + size[length]) / 2 + gap : 0;
  const desiredProjection = target ? Math.max(startProjection + distance,
    (startProjection + distance + targetProjection - targetDistance) / 2) : startProjection + distance;
  const desired = { ...origin, [along]: sign * desiredProjection, [across]: lane };

  // Follow the directed downstream path. Do not pull a predecessor or a backward loop into the move.
  const downstream = new Set<string>();
  if (target) {
    const queue = [target.id];
    for (const id of queue) {
      if (id === anchor.id || downstream.has(id)) continue;
      const node = byId.get(id);
      if (!node || (id !== target.id && sign * nodeCenter(node)[along] < targetProjection - alignTolerance)) continue;
      downstream.add(id);
      for (const edge of links) if (edge.source === id) queue.push(edge.target);
    }
  }
  const originalBoxes = boardNodes.map(node => ({ id: node.id, center: nodeCenter(node), size: flowNodeSize(node) }));
  const occupied = originalBoxes.filter(box => !downstream.has(box.id));
  const step = Math.max(24, (horizontal ? size.height : size.width) / 2);
  const open = (point: Point) => occupied.every(box => !overlapAt(point, size, box.center, box.size));
  const proposedLinks = targetCenter ? [origin, targetCenter] : [origin];
  const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const obstacles = links.flatMap(edge => {
    if (edge.id === split?.id || [anchor.id, target?.id].some(id => edge.source === id || edge.target === id)) return [];
    const source = byId.get(edge.source), destination = byId.get(edge.target);
    return source && destination ? [[nodeCenter(source), nodeCenter(destination)] as const] : [];
  });
  const crossings = (point: Point) => proposedLinks.reduce((count, end) => count + obstacles.filter(([a, b]) =>
    cross(point, end, a) * cross(point, end, b) < 0 && cross(a, b, point) * cross(a, b, end) < 0).length, 0);
  let best: Point | undefined;
  let bestScore = Infinity;
  for (let radius = 0; radius <= occupied.length + 8 && bestScore > radius; radius++) {
    for (const direction of radius ? [1, -1] : [0]) {
      const candidate = { ...desired, [across]: desired[across] + direction * radius * step };
      if (!open(candidate)) continue;
      const score = radius + crossings(candidate) * 3;
      if (score < bestScore) { best = candidate; bestScore = score; }
    }
  }
  if (!best) return;
  let shift = target ? Math.max(0, sign * best[along] + targetDistance - targetProjection) : 0;
  const stayInLane = Boolean(targetCenter && !distinctLane && Math.abs(best[across] - lane) < 0.01);
  const movedBoxes = originalBoxes.filter(box => downstream.has(box.id));
  const fixedBoxes = [...occupied, { id: "", center: best, size }];
  const align = (center: Point): Point => stayInLane && Math.abs(center[across] - targetCenter![across]) <= alignTolerance
    ? { ...center, [across]: lane } : center;
  if (target && (shift > 0 || stayInLane)) {
    // Move the downstream objects together so their original gaps and independent branch lanes are preserved.
    for (let pass = 0; pass <= fixedBoxes.length * movedBoxes.length; pass++) {
      let required = shift;
      for (const moving of movedBoxes) {
        const center = { ...align(moving.center), [along]: moving.center[along] + sign * shift };
        for (const fixed of fixedBoxes) {
          if (!overlapAt(center, moving.size, fixed.center, fixed.size)) continue;
          // Ignore old overlaps if this operation did not move or align that object.
          if (fixed.id && !shift && center[across] === moving.center[across]) continue;
          required = Math.max(required, sign * (fixed.center[along] - moving.center[along]) +
            (fixed.size[length] + moving.size[length]) / 2 + 12);
        }
      }
      if (required <= shift + 0.001) break;
      shift = required;
    }
  }
  const members = boardNodes.flatMap(node => {
    if (!downstream.has(node.id)) return [];
    const center = nodeCenter(node), aligned = align(center);
    const dx = horizontal ? sign * shift : aligned.x - center.x;
    const dy = horizontal ? aligned.y - center.y : sign * shift;
    return dx || dy ? [{ ...node, position: { x: node.position.x + dx, y: node.position.y + dy } }] : [];
  });
  const node = resizeTemplateNode(copyTemplateNode(anchor,
    { x: best.x - size.width / 2, y: best.y - size.height / 2 }, groupId), size);
  node.data.label = spec.label;
  node.data.config = {
    kind: "shape", shapeIndex: templateShapeIndex[spec.shape as keyof typeof templateShapeIndex],
    backgroundColor: spec.fill, borderColor: templateBorderColor, borderWidth: 1,
    fontSize: spec.fontSize * scale, color: "#444445", textAlign: "center",
  };
  function finish(edges: WorkflowEdge[], removed: string[]) {
    const moved = new Map(members.map(item => [item.id, item]));
    const remaining = links.filter(edge => !removed.includes(edge.id));
    const changed = new Set([...edges.map(edge => edge.id), ...remaining.filter(edge =>
      moved.has(edge.source) || moved.has(edge.target)).map(edge => edge.id)]);
    const planned = planFlowRoutes([...remaining, ...edges],
      [...boardNodes.map(item => moved.get(item.id) ?? item), node], changed);
    const byId = new Map(planned.map(edge => [edge.id, edge]));
    const created = new Set(edges.map(edge => edge.id));
    return { node, members, removed, edges: edges.map(edge => byId.get(edge.id) ?? edge),
      updatedEdges: planned.filter(edge => !created.has(edge.id)) };
  }
  if (split && targetCenter) {
    return finish([
      { ...split, id: crypto.randomUUID(), target: node.id, selected: false,
        targetHandle: templateHandleId("target", oppositeSide[side]),
        data: { ...split.data, templateAddedToGroup: groupId } },
      { ...split, id: crypto.randomUUID(), source: node.id, selected: false, label: undefined,
        sourceHandle: templateHandleId("source", side), markerStart: undefined,
        data: { ...split.data, arrowStart: 0, templateAddedToGroup: groupId } },
    ], [split.id]);
  }
  const hasOutgoing = links.some(edge => edge.source === anchor.id && edge.sourceHandle === templateHandleId("source", side));
  const incoming = !hasOutgoing && links.some(edge =>
    edge.target === anchor.id && edge.targetHandle === templateHandleId("target", side));
  const link = incoming ? extensionEdge(node, oppositeSide[side], anchor, groupId)
    : extensionEdge(anchor, side, node, groupId);
  return finish([{ ...link, data: { ...link.data, arrowPath: 0, arrowEnd: 1 } }], []);
}

export function timelineRole(node: WorkflowNode) {
  return node.data.timelineRole ?? (node.data.config?.shapeIndex === templateShapeIndex.ellipse ? "milestone" : "event");
}

export function timelineEventSide(node: WorkflowNode, links: WorkflowEdge[]) {
  const link = links.find(edge => edge.target === node.id &&
    (edge.sourceHandle === templateHandleId("source", "top") || edge.sourceHandle === templateHandleId("source", "bottom")));
  return link?.sourceHandle === templateHandleId("source", "bottom") ? "bottom" : "top";
}

export function extendTimeline(members: WorkflowNode[], links: WorkflowEdge[], id: string, side: Side, groupId?: string) {
  const chosen = members.find(node => node.id === id);
  if (!chosen) return;
  const markers = members.filter(node => timelineRole(node) === "milestone").sort((a, b) => a.position.x - b.position.x);
  const markerIds = new Set(markers.map(node => node.id));
  if (!markers.length) return;
  const byId = new Map(members.map(node => [node.id, node]));
  const anchored = new Map<string, { marker: string; side: "top" | "bottom"; edge?: WorkflowEdge }>();
  for (const edge of links) {
    if (!markerIds.has(edge.source) || markerIds.has(edge.target) || !byId.has(edge.target)) continue;
    const eventSide = edge.sourceHandle === templateHandleId("source", "top") ? "top"
      : edge.sourceHandle === templateHandleId("source", "bottom") ? "bottom" : undefined;
    if (eventSide && !anchored.has(edge.target)) anchored.set(edge.target, { marker: edge.source, side: eventSide, edge });
  }
  const size = (node: WorkflowNode) => node.data.templateGeometry!;
  const centerX = (node: WorkflowNode) => node.position.x + size(node).width / 2;
  const nearestMarker = (node: WorkflowNode) => markers.reduce((nearest, marker) =>
    Math.abs(centerX(marker) - centerX(node)) < Math.abs(centerX(nearest) - centerX(node)) ? marker : nearest);
  for (const node of members) {
    if (markerIds.has(node.id) || anchored.has(node.id)) continue;
    const nearest = nearestMarker(node);
    anchored.set(node.id, { marker: nearest.id, side: node.position.y < nearest.position.y ? "top" : "bottom" });
  }
  const original = markerIds.has(id) ? chosen : byId.get(anchored.get(id)!.marker)!;
  const index = markers.findIndex(marker => marker.id === original.id);
  const axisInsertion = side === "left" || side === "right";
  const originalEvent = [...anchored.values()].find(entry => entry.marker === original.id);
  const eventSide = axisInsertion ? (anchored.get(id)?.side ?? (originalEvent?.side === "top" ? "bottom" : "top")) : side;
  const sameRow = members.filter(node => anchored.get(node.id)?.side === eventSide)
    .sort((a, b) => Math.abs(centerX(a) - centerX(original)) - Math.abs(centerX(b) - centerX(original)));
  const timeline = boardTemplates.find(template => template.id === "timeline")!;
  const example = sameRow[0] ?? members.find(node => timelineRole(node) === "event") ??
    instantiateTemplate(timeline, { x: 0, y: 0 }).nodes[1];

  const marker = axisInsertion ? copyTemplateNode(original, original.position, groupId) : original;
  const event = copyTemplateNode(example, example.position, groupId);
  const stationEvent = members.find(node => anchored.get(node.id)?.marker === original.id);
  const eventFill = axisInsertion ? freshFamily(members) : original.data.timelineStageColor ??
    fillOf(stationEvent) ?? fillOf(chosen) ?? timeline.nodes[1].fill;
  applyFill(event, eventFill);
  event.data.label = axisInsertion ? "YYYY/MM/DD\n新增階段\n事件說明" : "YYYY/MM/DD\n新增事件\n事件說明";
  if (original.data.templateLayout) event.data.templateLayout = original.data.templateLayout;
  if (axisInsertion) {
    marker.data.timelineRole = "milestone";
    marker.data.timelineStageColor = eventFill;
    applyFill(marker, timeline.nodes[0].fill);
  }
  event.data.timelineRole = "event";
  const markerToEvent = extensionEdge(marker, eventSide, event, groupId, anchored.get(example.id)?.edge);
  const order = [...markers];
  if (axisInsertion) order.splice(index + Number(side === "right"), 0, marker);
  const markerHeight = Math.max(...order.map(point => size(point).height));
  const gap = Math.max(24, markerHeight * 1.75);
  const bandWidth = (events: WorkflowNode[]) => events.reduce((width, node) => width + size(node).width, 0) +
    Math.max(0, events.length - 1) * gap;
  const stations = order.map(point => {
    const events = members.filter(node => anchored.get(node.id)?.marker === point.id);
    const band = (direction: "top" | "bottom") => {
      const row = events.filter(node => anchored.get(node.id)?.side === direction)
        .sort((a, b) => a.position.x - b.position.x);
      if (point.id === marker.id && direction === eventSide) {
        const adjacent = row.findIndex(node => node.id === id);
        row.splice(adjacent < 0 ? row.length : adjacent + 1, 0, event);
      }
      return row;
    };
    const top = band("top"), bottom = band("bottom");
    return { point, top, bottom, width: Math.max(size(point).width, bandWidth(top), bandWidth(bottom)) };
  });
  const baseline = markers[0].position.y + size(markers[0]).height / 2;
  const positioned = new Map<string, WorkflowNode>();
  let left = templateGroupBounds(members).x;
  for (const station of stations) {
    const x = left + station.width / 2;
    const place = (node: WorkflowNode, nodeX: number, y: number) => positioned.set(node.id, {
      ...node, position: { x: nodeX, y },
      data: node.id === original.id && !axisInsertion && !node.data.timelineStageColor
        ? { ...node.data, timelineStageColor: eventFill } : node.data,
    });
    place(station.point, x - size(station.point).width / 2, baseline - size(station.point).height / 2);
    for (const direction of ["top", "bottom"] as const) {
      let nodeX = x - bandWidth(station[direction]) / 2;
      const distance = markerHeight / 2 + gap;
      station[direction].forEach(node => {
        place(node, nodeX, direction === "top" ? baseline - distance - size(node).height : baseline + distance);
        nodeX += size(node).width + gap;
      });
    }
    left += station.width + gap;
  }
  const axisEdges = links.filter(edge => markerIds.has(edge.source) && markerIds.has(edge.target) &&
    [templateHandleId("source", "right"), templateHandleId("source", "left")].some(handle => edge.sourceHandle === handle));
  const nextEdges = [markerToEvent];
  const retained = new Set<string>();
  for (let i = 1; i < order.length; i++) {
    const from = order[i - 1], to = order[i];
    const existing = axisEdges.find(edge => edge.source === from.id && edge.target === to.id &&
      edge.sourceHandle === templateHandleId("source", "right") && edge.targetHandle === templateHandleId("target", "left"));
    if (existing) retained.add(existing.id);
    else nextEdges.push(extensionEdge(from, "right", to, groupId, axisEdges[0]));
  }
  return {
    members: members.map(node => positioned.get(node.id) ?? node),
    added: [...(axisInsertion ? [positioned.get(marker.id)!] : []), positioned.get(event.id)!],
    focus: positioned.get(event.id)!,
    edges: nextEdges, removed: axisEdges.filter(edge => !retained.has(edge.id)).map(edge => edge.id),
  };
}

export function extendJourneyGrid(members: WorkflowNode[], id: string, side: Side, groupId?: string) {
  const title = members.find(node => node.id === id)?.data.journeyCell;
  if (!title) return;
  const horizontal = side === "left" || side === "right";
  if (horizontal ? title.row !== -1 || title.column < 0 : title.column !== -1 || title.row < 0) return;
  const axis = horizontal ? "column" : "row";
  const coordinate = horizontal ? "x" : "y";
  const dimension = horizontal ? "width" : "height";
  const sourceIndex = title[axis];
  const slot = sourceIndex + Number(side === "right" || side === "bottom");
  const source = members.filter(node => node.data.journeyCell?.[axis] === sourceIndex && node.data.config?.kind !== "text");
  const sourceBounds = templateGroupBounds(source);
  const futureBand = members.filter(node => node.data.journeyCell?.[axis] === slot);
  const gap = horizontal ? 60 * sourceBounds.width / 290 : 75.5 * sourceBounds.height / 290;
  const bandStart = futureBand.length ? templateGroupBounds(futureBand)[coordinate]
    : sourceBounds[coordinate] + sourceBounds[dimension] + gap;
  const headers = members.filter(node => node.data.journeyCell?.[axis] === -1);
  const headerBounds = headers.length ? templateGroupBounds(headers) : undefined;
  const start = headerBounds ? Math.max(bandStart, headerBounds[coordinate] + headerBounds[dimension] + 24) : bandStart;
  const step = sourceBounds[dimension] + gap + (start - bandStart);
  const shifted = members.map(node => {
    const cell = node.data.journeyCell;
    if (!cell || cell[axis] < slot) return node;
    return { ...node, position: { ...node.position, [coordinate]: node.position[coordinate] + step },
      data: { ...node.data, journeyCell: { ...cell, [axis]: cell[axis] + 1 } } };
  });
  const bandFill = freshFamily(members);
  const added = source.map(node => {
    const position = { ...node.position, [coordinate]: node.position[coordinate] + start - sourceBounds[coordinate] };
    const copy = copyTemplateNode(node, position, groupId);
    const cell = node.data.journeyCell!;
    const fill = cell.column === -1 ? "#e8e8e9"
      : !horizontal || cell.row === -1 ? bandFill : journeyRowFill(cell.row, members);
    applyFill(copy, fill);
    const label = !horizontal
      ? (cell.column === -1 ? "新增列" : "新增內容")
      : cell.row === -1 ? "新增階段" : "新增內容";
    return { ...copy, data: { ...copy.data, label, journeyCell: { ...cell, [axis]: slot } } };
  });
  const heading = added.find(node => node.data.journeyCell?.[horizontal ? "row" : "column"] === -1);
  return { members: shifted, added, heading };
}

export function organizationAddOptions(nodeId: string, links: WorkflowEdge[]) {
  const isRoot = !links.some(edge => edge.target === nodeId);
  return isRoot ? [
    { side: "top", labelKey: "editorAddParentNode" as const },
    { side: "bottom", labelKey: "editorAddChildNode" as const },
  ] as const : [
    { side: "left", labelKey: "editorAddPeerOnLeft" as const },
    { side: "right", labelKey: "editorAddPeerOnRight" as const },
    { side: "bottom", labelKey: "editorAddChildNode" as const },
  ] as const;
}

export function extendOrganization(groupId: string | undefined, members: WorkflowNode[], links: WorkflowEdge[],
  id: string, side: Side) {
  const byId = new Map(members.map(node => [node.id, node]));
  const source = byId.get(id);
  if (!source || !organizationAddOptions(id, links).some(option => option.side === side)) return;
  const children = new Map<string, string[]>();
  for (const link of links) {
    if (!byId.has(link.source) || !byId.has(link.target)) continue;
    const items = children.get(link.source) ?? [];
    items.push(link.target);
    children.set(link.source, items);
  }
  for (const items of children.values()) items.sort((left, right) => byId.get(left)!.position.x - byId.get(right)!.position.x);
  const parentId = links.find(link => link.target === id)?.source;
  const originalRoot = members.find(node => !links.some(link => link.target === node.id));
  if (!originalRoot) return;
  const childExample = children.get(id)?.[0];
  const styleSource = side === "bottom" && childExample ? byId.get(childExample)! : source;
  const added = copyTemplateNode(styleSource, source.position, groupId);
  added.data.label = "新增節點";
  const fillParent = side === "bottom" ? source : byId.get(parentId ?? "");
  applyFill(added, side === "top" || fillParent?.id === originalRoot.id ? freshFamily(members) : childFill(fillParent));
  byId.set(added.id, added);
  let rootId = originalRoot.id;
  let parent: string;
  let child: string;
  if (side === "top") {
    rootId = added.id;
    parent = added.id;
    child = id;
    children.set(parent, [child]);
  } else {
    parent = side === "bottom" ? id : parentId!;
    child = added.id;
    const siblings = children.get(parent) ?? [];
    const slot = side === "bottom" ? siblings.length : siblings.indexOf(id) + Number(side === "right");
    siblings.splice(slot, 0, child);
    children.set(parent, siblings);
  }
  const height = Math.max(...members.map(node => node.data.templateGeometry!.height));
  const gapX = Math.max(32, height * 0.45);
  const gapY = Math.max(56, height * 0.75);
  const spans = new Map<string, number>();
  const measuring = new Set<string>();
  const measure = (nodeId: string): number => {
    const own = byId.get(nodeId)!.data.templateGeometry!.width;
    if (measuring.has(nodeId)) return own;
    measuring.add(nodeId);
    const list = children.get(nodeId) ?? [];
    const span = Math.max(own, list.reduce((sum, next) => sum + measure(next), 0) + gapX * Math.max(0, list.length - 1));
    spans.set(nodeId, span);
    measuring.delete(nodeId);
    return span;
  };
  const positioned = new Map<string, WorkflowNode>();
  const place = (nodeId: string, left: number, y: number) => {
    if (positioned.has(nodeId)) return;
    const current = byId.get(nodeId)!;
    const span = spans.get(nodeId)!;
    positioned.set(nodeId, { ...current, position: { x: left + (span - current.data.templateGeometry!.width) / 2, y } });
    const list = children.get(nodeId) ?? [];
    const width = list.reduce((sum, next) => sum + spans.get(next)!, 0) + gapX * Math.max(0, list.length - 1);
    let x = left + (span - width) / 2;
    for (const next of list) {
      place(next, x, y + height + gapY);
      x += spans.get(next)! + gapX;
    }
  };
  const span = measure(rootId);
  place(rootId, originalRoot.position.x + originalRoot.data.templateGeometry!.width / 2 - span / 2,
    originalRoot.position.y - (side === "top" ? height + gapY : 0));
  return {
    members: members.map(node => positioned.get(node.id) ?? node),
    added: positioned.get(added.id)!,
    edge: extensionEdge(byId.get(parent)!, "bottom", byId.get(child)!, groupId, links[0]),
  };
}

export function learningNodesFor(group: TemplateGroup, members: WorkflowNode[]) {
  if (members.every(node => node.data.learningCell)) return members;
  const layout = boardTemplates.find(template => template.id === "learning-map")!;
  const index = new Map(group.nodeIds.slice(0, layout.nodes.length).map((id, i) => [id, i]));
  return members.map(node => {
    const slot = index.get(node.id);
    return slot === undefined || node.data.learningCell ? node : {
      ...node, data: { ...node.data, learningCell: learningCell(layout.nodes[slot].id) },
    };
  });
}

export function ungroupTemplateNodes(group: TemplateGroup, nodes: WorkflowNode[]) {
  const members = new Set(group.nodeIds);
  const original = nodes.filter(node => members.has(node.id));
  const journey = resolveJourneyNodes(group, original);
  const kind = journey ? "journey-map" : groupTemplateId(group, original);
  const classified = journey ?? (kind === "learning-map" ? learningNodesFor(group, original) : original);
  const classifiedById = new Map(classified.map(node => [node.id, node]));
  return nodes.map(node => {
    if (!members.has(node.id)) return node;
    const data = { ...classifiedById.get(node.id)!.data };
    delete data.templateGrouped;
    if (kind === "journey-map" || kind === "learning-map" || kind === "org-chart" ||
      kind === "mind-map" || kind === "flowchart" || kind === "timeline") {
      data.templateLayout = { id: group.id, kind };
    }
    if (kind === "timeline") data.timelineRole = timelineRole(node);
    return { ...node, draggable: true, connectable: true, selected: false, data };
  });
}

export function learningAddOptions(node: WorkflowNode) {
  return node.data.config?.kind === "sticky" ? [
    { side: "top", labelKey: "editorAddStickyNoteAbove" as const }, { side: "bottom", labelKey: "editorAddStickyNoteBelow" as const },
  ] as const : [
    { side: "left", labelKey: "editorAddStageOnLeft" as const }, { side: "right", labelKey: "editorAddStageOnRight" as const },
  ] as const;
}

export function extendLearningMap(groupId: string | undefined, members: WorkflowNode[], links: WorkflowEdge[], id: string, side: Side) {
  const source = members.find(node => node.id === id);
  if (!source?.data.learningCell || !learningAddOptions(source).some(option => option.side === side)) return;
  const { column, order } = source.data.learningCell;
  const addingColumn = side === "left" || side === "right";
  const slot = (addingColumn ? column : order) + Number(side === "right" || side === "bottom");
  const currentColumn = members.filter(node => node.data.learningCell?.column === column)
    .sort((a, b) => a.data.learningCell!.order - b.data.learningCell!.order);
  const width = Math.max(...members.map(node => node.data.templateGeometry!.width));
  const pitch = width + Math.max(64, width * 0.65);
  const rise = Math.max(50, width * 0.65);
  const columnStart = currentColumn[0].position;
  const shifted = members.map(node => {
    const cell = node.data.learningCell;
    if (!cell) return node;
    if (addingColumn && cell.column >= slot) {
      return { ...node, position: { x: node.position.x + pitch, y: node.position.y - rise },
        data: { ...node.data, learningCell: { ...cell, column: cell.column + 1 } } };
    }
    if (!addingColumn && cell.column === column && cell.order >= slot) {
      return { ...node, position: { ...node.position, y: node.position.y + source.data.templateGeometry!.height + 24 },
        data: { ...node.data, learningCell: { ...cell, order: cell.order + 1 } } };
    }
    return node;
  });
  if (!addingColumn) {
    const previous = currentColumn.find(node => node.data.learningCell?.order === slot - 1);
    const y = previous
      ? previous.position.y + previous.data.templateGeometry!.height + 24
      : source.position.y;
    const node = copyTemplateNode(source, { x: source.position.x, y }, groupId);
    node.data.learningCell = { column, order: slot };
    node.data.label = "□ 新增學習項目";
    const heading = currentColumn.find(item => item.data.config?.kind === "shape");
    const color = fillOf(source);
    applyFill(node, heading ? childFill(heading) : color ? pastel(color) : undefined);
    return { members: shifted, added: [node], edges: [] as WorkflowEdge[], removed: [] as string[] };
  }
  const title = currentColumn.find(node => node.data.learningCell?.order === 0);
  const goal = currentColumn.find(node => node.data.learningCell?.order !== 0 && node.data.config?.kind === "shape");
  const notes = currentColumn.filter(node => node.data.config?.kind === "sticky");
  const noteExample = members.find(node => node.data.config?.kind === "sticky");
  const fallbackNote = noteExample ?? { ...source, data: { ...source.data,
    config: { ...source.data.config, kind: "sticky", shapeIndex: undefined } } };
  const pieces = [title ?? goal ?? source, ...(notes.length ? notes : [fallbackNote]), goal ?? title ?? source];
  const stageFill = freshFamily(members);
  let y = columnStart.y - (slot - column) * rise;
  const added = pieces.map((node, index) => {
    const copy = copyTemplateNode(node, { x: columnStart.x + (slot - column) * pitch, y }, groupId);
    y += node.data.templateGeometry!.height + 24;
    copy.data.learningCell = { column: slot, order: index };
    copy.data.label = index === 0 ? "新增階段" : index === pieces.length - 1 ? "階段目標" : "□ 新增學習項目";
    applyFill(copy, index === 0 || index === pieces.length - 1 ? stageFill : pastel(stageFill, 0.42));
    return copy;
  });
  const stage = (index: number) => shifted.find(node => node.data.learningCell?.column === index && node.data.learningCell.order === 0);
  const left = stage(slot - 1), right = stage(slot + 1);
  const removed = links.filter(edge => edge.source === left?.id && edge.target === right?.id).map(edge => edge.id);
  const reference = links[0];
  return { members: shifted, added, removed, edges: [
    ...(left ? [extensionEdge(left, "right", added[0], groupId, reference)] : []),
    ...(right ? [extensionEdge(added[0], "right", right, groupId, reference)] : []),
  ] };
}

export function templateGroupBounds(nodes: WorkflowNode[]): TemplateBounds {
  const left = Math.min(...nodes.map(node => node.position.x));
  const top = Math.min(...nodes.map(node => node.position.y));
  const right = Math.max(...nodes.map(node => node.position.x + node.data.templateGeometry!.width));
  const bottom = Math.max(...nodes.map(node => node.position.y + node.data.templateGeometry!.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function resizeTemplateNode(node: WorkflowNode, size: Size): WorkflowNode {
  return { ...node, ...size, style: { ...node.style, ...size }, data: { ...node.data, templateGeometry: size } };
}

export function transformTemplateGroup(nodes: WorkflowNode[], bounds: TemplateBounds, delta: Point,
  direction?: ResizeDirection, proportionalCorners = true, scaleText = true) {
  if (!direction) {
    return nodes.map(node => ({
      ...node, position: { x: node.position.x + delta.x, y: node.position.y + delta.y },
    }));
  }
  const horizontal = direction.includes("w") ? -1 : direction.includes("e") ? 1 : 0;
  const vertical = direction.includes("n") ? -1 : direction.includes("s") ? 1 : 0;
  const proportional = proportionalCorners && horizontal !== 0 && vertical !== 0;
  const minimumX = Math.max(...nodes.map(node => 24 / node.data.templateGeometry!.width));
  const minimumY = Math.max(...nodes.map(node => 24 / node.data.templateGeometry!.height));
  const fontSizes = nodes.map(node => Number(node.data.config?.fontSize ?? 14));
  let scaleX = Math.max(minimumX, 1 + horizontal * delta.x / bounds.width);
  let scaleY = Math.max(minimumY, 1 + vertical * delta.y / bounds.height);
  if (proportional) {
    const projected = (horizontal * delta.x * bounds.width + vertical * delta.y * bounds.height)
      / (bounds.width ** 2 + bounds.height ** 2);
    const minScale = Math.max(minimumX, minimumY, ...(scaleText ? fontSizes.map(size => 8 / size) : []));
    const maxScale = scaleText ? Math.max(minScale, 96 / Math.max(...fontSizes)) : Infinity;
    scaleX = scaleY = Math.min(maxScale, Math.max(minScale, 1 + projected));
  }
  const anchorX = bounds.x + (horizontal < 0 ? bounds.width : 0);
  const anchorY = bounds.y + (vertical < 0 ? bounds.height : 0);
  return nodes.map((node, index) => {
    const geometry = node.data.templateGeometry!;
    const next = resizeTemplateNode(node, { width: geometry.width * scaleX, height: geometry.height * scaleY });
    return {
      ...next,
      position: {
        x: anchorX + (node.position.x - anchorX) * scaleX,
        y: anchorY + (node.position.y - anchorY) * scaleY,
      },
      data: proportional && scaleText
        ? { ...next.data, templateTextScale: (node.data.templateTextScale ?? 1) * scaleX,
          config: { ...next.data.config, fontSize: fontSizes[index] * scaleX } }
        : next.data,
    };
  });
}

export function templateEndpoint(node: TemplateNode, side: Side): Point {
  const x = side === "left" ? 0 : side === "right" ? 1 : 0.5;
  const y = side === "top" ? 0 : side === "bottom" ? 1 : 0.5;
  return { x: node.x + node.width * x, y: node.y + node.height * y };
}

export function calculateTemplateFit(template: BoardTemplate, dimensions: Partial<Size> = {}) {
  const { width, height } = dimensions;
  for (const value of [width, height]) {
    if (value !== undefined && (!Number.isFinite(value) || value < 1)) {
      throw new RangeError("寬度與長度須為至少 1 px 的有限數值。");
    }
  }
  if (width === undefined && height === undefined) {
    return { scale: 1, size: { width: template.width, height: template.height }, frameSize: undefined };
  }
  const frameSize = {
    width: width ?? height! * (template.width / template.height),
    height: height ?? width! * (template.height / template.width),
  };
  const scale = 0.9 * Math.min(frameSize.width / template.width, frameSize.height / template.height);
  if (!Number.isFinite(frameSize.width) || !Number.isFinite(frameSize.height) ||
    template.nodes.some(node => Math.min(node.width, node.height) * scale < 24 || node.fontSize * scale < 8)) {
    throw new RangeError("指定尺寸無法完整顯示範本，請調整寬度或長度。");
  }
  return { scale, frameSize, size: { width: template.width * scale, height: template.height * scale } };
}

export function instantiateTemplate(template: BoardTemplate, center: Point, dimensions?: Partial<Size>) {
  if (!Number.isFinite(center.x) || !Number.isFinite(center.y)) {
    throw new RangeError("放置座標無效。");
  }
  const { scale, size, frameSize } = calculateTemplateFit(template, dimensions);
  const origin = { x: center.x - size.width / 2, y: center.y - size.height / 2 };
  const ids = new Map<string, string>();
  const nodes = template.nodes.map((item): WorkflowNode => {
    const id = crypto.randomUUID();
    ids.set(item.id, id);
    const geometry = { width: item.width * scale, height: item.height * scale };
    const shapeIndex = item.shape === "note" || item.shape === "text" ? undefined : templateShapeIndex[item.shape];
    return {
      id,
      type: "stickyNote",
      position: { x: origin.x + item.x * scale, y: origin.y + item.y * scale },
      style: { ...geometry },
      data: {
        label: item.label,
        templateGeometry: geometry,
        ...(paidTemplate(template.id) && { templateAccess: { templateId: paidTemplate(template.id)!.id, origin: 'created' as const } }),
        templateTextScale: scale,
        ...(template.id === journeyId && { journeyCell: journeyCell(item.id) }),
        ...(template.id === "learning-map" && { learningCell: learningCell(item.id) }),
        ...(template.id === "mind-map" && item.id === "core" && { mindMapRoot: true }),
        ...(template.id === "timeline" && (item.id.startsWith("milestone-")
          ? { timelineRole: "milestone", timelineStageColor: template.nodes.find(node =>
            node.id === item.id.replace("milestone-", "event-"))?.fill }
          : { timelineRole: "event" })),
        config: {
          kind: item.shape === "note" ? "sticky" : item.shape === "text" ? "text" : "shape",
          shapeIndex,
          backgroundColor: item.fill,
          borderColor: templateBorderColor,
          borderWidth: 1,
          fontSize: item.fontSize * scale,
          color: "#444445",
          textAlign: "center",
        },
      },
    };
  });
  const edges = template.edges.map((item): WorkflowEdge => ({
    id: crypto.randomUUID(),
    type: "overdrive",
    source: ids.get(item.source[0])!,
    target: ids.get(item.target[0])!,
    sourceHandle: templateHandleId("source", item.source[1]),
    targetHandle: templateHandleId("target", item.target[1]),
    label: item.label,
    labelStyle: { fontSize: defaultArrowFontSize },
    style: { stroke: templateLineColor, strokeWidth: 2 },
    data: { arrowPath: item.path, arrowStart: 0, arrowEnd: item.arrow ? 1 : 0 },
  }));
  return {
    nodes, edges, size, frameSize,
    group: { id: crypto.randomUUID(), name: template.name, templateId: template.id,
      nodeIds: nodes.map(node => node.id), edgeIds: edges.map(edge => edge.id) },
  };
}
