import { annotationNodeSize } from "./shapeExpansion";
import { arrowFontSize } from "./arrowLabelStyle";
import { resizedShape } from "./nodes/ShapeResizeControls";
import type { WorkflowNode, WorkflowEdge } from "./types/workflow";
import type { ResizeDirection } from "./templates/instantiate";
import { getTemplateTextPadding } from "./templates/catalog";

export function annotationSelectionBounds(nodes: WorkflowNode[]) {
  const x = Math.min(...nodes.map(node => node.position.x));
  const y = Math.min(...nodes.map(node => node.position.y));
  return { x, y,
    width: Math.max(...nodes.map(node => node.position.x + annotationNodeSize(node).width)) - x,
    height: Math.max(...nodes.map(node => node.position.y + annotationNodeSize(node).height)) - y };
}

function nodeFontSize(node: WorkflowNode) {
  const value = Number(node.data.config?.fontSize ?? 14);
  return Number.isFinite(value) && value > 0 ? value : 14;
}

export function transformAnnotationSelection(nodes: WorkflowNode[], edges: WorkflowEdge[],
  direction: ResizeDirection, dx: number, dy: number, proportional: boolean) {
  const bounds = annotationSelectionBounds(nodes);
  const proposed = resizedShape(bounds, direction, dx, dy, proportional, 0);
  const sizes = nodes.map(annotationNodeSize);
  const minimums = nodes.map(node => node.data.templateGeometry ? [24, 24] :
    node.data.config?.kind === "shape" ? [24, 24] : node.data.config?.kind === "text" ? [160, 40] : [96, 96]);
  const minX = Math.max(...sizes.map((size, index) => minimums[index][0] / size.width));
  const minY = Math.max(...sizes.map((size, index) => minimums[index][1] / size.height));
  let scaleX = Math.max(minX, proposed.width / bounds.width);
  let scaleY = Math.max(minY, proposed.height / bounds.height);
  if (proportional) {
    const fonts = [...nodes.map(nodeFontSize), ...edges.map(arrowFontSize)];
    const min = Math.max(minX, minY, ...fonts.map(size => Math.min(1, 8 / size)));
    const max = Math.min(...fonts.map(size => Math.max(1, 96 / size)));
    scaleX = scaleY = Math.min(max, Math.max(min, scaleX, scaleY));
  }
  const horizontal = direction.includes("w") ? -1 : direction.includes("e") ? 1 : 0;
  const vertical = direction.includes("n") ? -1 : direction.includes("s") ? 1 : 0;
  const width = bounds.width * scaleX, height = bounds.height * scaleY;
  const x = bounds.x + (bounds.width - width) * (horizontal < 0 ? 1 : horizontal > 0 ? 0 : 0.5);
  const y = bounds.y + (bounds.height - height) * (vertical < 0 ? 1 : vertical > 0 ? 0 : 0.5);
  return {
    nodes: nodes.map((node, index) => {
      const size = { width: sizes[index].width * scaleX, height: sizes[index].height * scaleY };
      return { ...node, ...size, measured: { ...node.measured, ...size }, style: { ...node.style, ...size },
        position: { x: x + (node.position.x - bounds.x) * scaleX, y: y + (node.position.y - bounds.y) * scaleY },
        data: { ...node.data,
          ...(node.data.templateGeometry && { templateGeometry: size,
            ...(proportional && { templateTextScale: (node.data.templateTextScale ?? 1) * scaleX }) }),
          config: { ...node.data.config,
            ...(node.data.config?.kind === "text" && !node.data.templateGeometry && { minimumHeight: size.height }),
            ...(proportional && { fontSize: nodeFontSize(node) * scaleX }) } },
      };
    }),
    edges: edges.map(edge => ({ ...edge, labelStyle: proportional
      ? { ...edge.labelStyle, fontSize: arrowFontSize(edge) * scaleX } : edge.labelStyle })),
  };
}

/** Measure a detached visual copy; never move the live textarea or change selection. */
export function selectionTextFits(node: WorkflowNode, canvas: HTMLElement) {
  if (!node.data.label && !node.data.config?.link) return true;
  const live = canvas.querySelector<HTMLElement>(`[data-id="${CSS.escape(node.id)}"] > .sticky-note`);
  if (!live?.parentElement) return false;
  const clone = live.cloneNode(true) as HTMLElement;
  const size = node.data.templateGeometry ?? { width: node.width!, height: node.height! };
  Object.assign(clone.style, { position: "fixed", left: "-100000px", top: "0", visibility: "hidden",
    width: `${size.width}px`, height: `${size.height}px`, minHeight: "0", minWidth: "0",
    fontSize: `${nodeFontSize(node)}px`, pointerEvents: "none" });
  clone.setAttribute("aria-hidden", "true");
  clone.querySelectorAll("[id]").forEach(element => element.removeAttribute("id"));
  clone.querySelectorAll(".react-flow__handle, button, .shape-text-limit").forEach(element => element.remove());
  const body = clone.querySelector<HTMLElement>(".sticky-note-text");
  if (!body) return false;
  Object.assign(body.style, { height: "auto", minHeight: "0", maxHeight: "none", overflow: "visible" });
  live.parentElement.appendChild(clone);
  try {
    const region = clone.querySelector<HTMLElement>(".shape-text-region");
    if (region && node.data.templateGeometry && node.data.config?.kind !== "shape") {
      const [top, right, bottom, left] = getTemplateTextPadding(node.data.config?.kind === "text" ? "text" : "note",
        node.data.templateTextScale ?? 1, node.data.timelineRole === "milestone");
      Object.assign(region.style, {
        top: `${Math.min((size.height - 2) / 2, top)}px`, bottom: `${Math.min((size.height - 2) / 2, bottom)}px`,
        right: `${Math.min((size.width - 2) / 2, right)}px`, left: `${Math.min((size.width - 2) / 2, left)}px`,
      });
    }
    const style = getComputedStyle(clone);
    const availableWidth = region?.clientWidth ?? clone.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const availableHeight = region?.clientHeight ?? clone.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (body.scrollWidth > availableWidth + 0.5 || body.scrollHeight > availableHeight + 0.5) return false;
    if (node.data.config?.kind === "shape") {
      const raw = document.createElement("textarea");
      raw.className = "sticky-note-input";
      raw.value = node.data.label;
      Object.assign(raw.style, { position: "absolute", width: `${availableWidth}px`, height: "0", minHeight: "0", padding: "0", overflow: "hidden" });
      (region ?? clone).appendChild(raw);
      return raw.scrollWidth <= availableWidth + 0.5 && raw.scrollHeight <= availableHeight + 0.5;
    }
    return true;
  } finally { clone.remove(); }
}
