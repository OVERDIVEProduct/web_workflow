type Bounds = { x: number; y: number; width: number; height: number };

const hidden = (element: Element) => {
  const style = getComputedStyle(element);
  return style.display === "none" || style.visibility === "hidden";
};

function markerOutset(path: SVGPathElement, stroke: number) {
  let outset = 0;
  const style = getComputedStyle(path);
  for (const reference of [style.markerStart, style.markerEnd]) {
    const id = reference.match(/#([^"')]+)["']?\)$/)?.[1];
    if (!id) continue;
    const svg = path.closest("svg");
    const marker = Array.from(svg?.querySelectorAll("marker") ?? []).find(item => item.id === id)
      ?? path.ownerDocument.getElementById(id);
    if (!(marker instanceof SVGMarkerElement)) continue;
    const box = marker.viewBox.baseVal;
    const scaleX = box.width ? marker.markerWidth.baseVal.value / box.width : 1;
    const scaleY = box.height ? marker.markerHeight.baseVal.value / box.height : 1;
    const units = marker.getAttribute("markerUnits") === "userSpaceOnUse" ? 1 : stroke;
    const x = Math.max(Math.abs(box.x - marker.refX.baseVal.value), Math.abs(box.x + box.width - marker.refX.baseVal.value));
    const y = Math.max(Math.abs(box.y - marker.refY.baseVal.value), Math.abs(box.y + box.height - marker.refY.baseVal.value));
    // A conservative radius covers markers at arbitrary tangent angles.
    outset = Math.max(outset, Math.hypot(x * scaleX, y * scaleY) * units + 2 * Math.max(scaleX, scaleY) * units);
  }
  return outset;
}

/** Undefined means a renderer or its edge endpoints are still awaiting measurement. */
export function measurePreviewBounds(canvas: HTMLElement, expectedNodes: number, expectedEdges: number): Bounds | null | undefined {
  if (!expectedNodes && !expectedEdges) return null;
  const viewport = canvas.querySelector<HTMLElement>(".react-flow__viewport");
  if (!viewport) return undefined;
  const { a: zoom } = new DOMMatrixReadOnly(viewport.style.transform || getComputedStyle(viewport).transform);
  if (!Number.isFinite(zoom) || zoom <= 0) return undefined;
  const origin = viewport.getBoundingClientRect();
  const nodes = Array.from(viewport.querySelectorAll<HTMLElement>(".react-flow__node")).filter(node => !hidden(node));
  const edges = Array.from(viewport.querySelectorAll<SVGPathElement>("path.react-flow__edge-path")).filter(edge => !hidden(edge));
  if (nodes.length !== expectedNodes || edges.length !== expectedEdges) return undefined;

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  function include(rect: DOMRect, outset = 0) {
    left = Math.min(left, (rect.left - origin.left) / zoom - outset);
    right = Math.max(right, (rect.right - origin.left) / zoom + outset);
    top = Math.min(top, (rect.top - origin.top) / zoom - outset);
    bottom = Math.max(bottom, (rect.bottom - origin.top) / zoom + outset);
  }
  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return undefined;
    include(rect);
    // The visual elements and text can extend beyond the React Flow node box.
    for (const item of node.querySelectorAll(".sticky-note, .workflow-node, .annotation-geometry, .sticky-note-text, .workflow-node-caption, .if-port-label")) {
      if (hidden(item)) continue;
      include(item.getBoundingClientRect());
      if (!item.matches(".sticky-note-text, .workflow-node-caption, .if-port-label")) continue;
      const range = document.createRange();
      range.selectNodeContents(item);
      for (const textRect of range.getClientRects()) include(textRect);
    }
  }
  for (const edge of edges) {
    const stroke = parseFloat(getComputedStyle(edge).strokeWidth) || 0;
    include(edge.getBoundingClientRect(), stroke / 2);
    const marker = markerOutset(edge, stroke);
    if (marker) {
      const matrix = edge.getScreenCTM();
      if (!matrix) return undefined;
      for (const distance of [0, edge.getTotalLength()]) {
        const point = edge.getPointAtLength(distance).matrixTransform(matrix);
        include(new DOMRect(point.x, point.y, 0, 0), marker);
      }
    }
  }
  for (const label of viewport.querySelectorAll(".react-flow__edge-textwrapper, .react-flow__edgelabel-renderer > *")) {
    if (!hidden(label)) include(label.getBoundingClientRect());
  }

  const width = right - left;
  const height = bottom - top;
  if (![left, top, width, height].every(Number.isFinite)) return undefined;
  return { x: left, y: top, width, height };
}
