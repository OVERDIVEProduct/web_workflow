import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import BoardPreview from "../../src/features/workflow/preview/BoardPreview";
import { measurePreviewBounds } from "../../src/features/workflow/preview/measurePreviewBounds";
import StickyNoteNode from "../../src/features/workflow/nodes/StickyNoteNode";
import WorkflowNodeCard from "../../src/features/workflow/nodes/WorkflowNodeCard";
import ArrowEdge from "../../src/features/workflow/components/ArrowEdge";
import { instantiateTemplate } from "../../src/features/workflow/templates/instantiate";
import { boardTemplates } from "../../src/features/workflow/templates/catalog";
import type { WorkflowNode, WorkflowEdge } from "../../src/features/workflow/types/workflow";
import "../../src/styles/global.css";
import "../../src/features/workflow/components/editorChrome.css";

const rootElement = document.getElementById("root")!;
const root = createRoot(rootElement);
const output = document.getElementById("result")!;
const nodes: WorkflowNode[] = [
  { id: "note", type: "stickyNote", position: { x: -1600, y: -350 }, data: { label: "**預覽文字**", config: { kind: "sticky", backgroundColor: "#fff288" } }, selected: true },
  { id: "text", type: "stickyNote", position: { x: -1200, y: 20 }, style: { rotate: "25deg" }, data: { label: "# 旋轉文字", config: { kind: "text" } } },
  { id: "shape", type: "stickyNote", position: { x: 200, y: 200 }, width: 190, height: 170, data: { label: "圖形", config: { kind: "shape", shapeIndex: 0 } } },
  { id: "trigger", type: "manualTrigger", position: { x: 1300, y: -220 }, data: { label: "Workflow" } },
  { id: "output", type: "output", position: { x: 2200, y: 100 }, data: { label: "Workflow output" } },
];
const template = instantiateTemplate(boardTemplates[0], { x: -240, y: 430 });
nodes.push(...template.nodes);
const edges: WorkflowEdge[] = [
  { id: "arrow", source: "trigger", target: "output", sourceHandle: "main", type: "overdrive", label: "長連線標籤", labelShowBg: true,
    style: { stroke: "#a037bc", strokeWidth: 3 }, data: { arrowStart: 2, arrowEnd: 4, arrowPath: 2 } },
  { id: "line", source: "note", target: "shape", sourceHandle: "out", targetHandle: "in", type: "overdrive", data: { arrowPath: 2 } },
  ...template.edges,
];
const nodeTypes = { stickyNote: StickyNoteNode, manualTrigger: WorkflowNodeCard, output: WorkflowNodeCard };
const edgeTypes = { overdrive: ArrowEdge };
const originalGraph = JSON.stringify({ nodes, edges });
let closeCount = 0;
function show(renderNodes: WorkflowNode[], renderEdges: WorkflowEdge[], accountId = "preview-test") {
  flushSync(() => root.render(<BoardPreview nodes={renderNodes} edges={renderEdges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
    accountId={accountId} onClose={() => { closeCount += 1; }} />));
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function element<T extends HTMLElement = HTMLElement>(selector: string): T {
  const found = rootElement.querySelector<T>(selector);
  assert(found, `Missing ${selector}`);
  return found;
}
const canvas = () => element(".board-preview-flow");
const select = (label: string, value: string) => {
  const field = Array.from(rootElement.querySelectorAll("label")).find(item => item.firstChild?.textContent === label)?.querySelector("select");
  assert(field, `Missing select ${label}`);
  field.value = value;
  flushSync(() => field.dispatchEvent(new Event("change", { bubbles: true })));
};
const input = (label: string, value: string) => {
  const field = Array.from(rootElement.querySelectorAll("label")).find(item => item.firstChild?.textContent === label)?.querySelector("input");
  assert(field, `Missing input ${label}`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
  flushSync(() => field.dispatchEvent(new Event("input", { bubbles: true })));
};
const zoom = () => new DOMMatrixReadOnly(element(".react-flow__viewport").style.transform).a;
const frame = () => new Promise<void>(resolve => setTimeout(resolve, 25));
async function waitFor(predicate: () => boolean, description: string) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await frame();
  }
  throw new Error(`Timed out: ${description}`);
}

async function run() {
  show(nodes, edges);
  await waitFor(() => canvas().dataset.ready === "true", "mixed board measurement");
  assert(rootElement.querySelector(".annotation-sticky strong")?.textContent === "預覽文字", "Markdown note");
  assert(getComputedStyle(element(".annotation-sticky")).backgroundColor === "rgb(255, 242, 136)", "note color");
  assert(element(".annotation-text").textContent?.includes("旋轉文字")
    && getComputedStyle(element('[data-id="text"]')).rotate === "25deg", "rotated text");
  assert(rootElement.querySelector(".annotation-geometry path"), "shape geometry");
  assert(rootElement.querySelectorAll(".template-annotation").length > 1, "template nodes");
  assert(rootElement.querySelectorAll(".workflow-node").length === 2, "workflow nodes");
  const edgePaths = rootElement.querySelectorAll<SVGPathElement>("path.react-flow__edge-path");
  assert(edgePaths.length === edges.length, "all edges rendered");
  assert(Array.from(edgePaths).some(path => getComputedStyle(path).markerEnd.includes("url")), "arrow marker retained");
  assert(rootElement.querySelector(".react-flow__edge-textwrapper")?.textContent === "長連線標籤", "edge label");
  const arrow = rootElement.querySelector<SVGPathElement>('[data-testid="rf__edge-arrow"] .react-flow__edge-path');
  const source = rootElement.querySelector('[data-id="trigger"] .react-flow__handle.source');
  const target = rootElement.querySelector('[data-id="output"] .react-flow__handle.target');
  assert(arrow && source && target, "edge handles present");
  await waitFor(() => [[source, 0], [target, arrow.getTotalLength()]].every(([port, distance]) => {
    const point = arrow.getPointAtLength(distance as number).matrixTransform(arrow.getScreenCTM()!);
    const rect = (port as Element).getBoundingClientRect();
    return Math.abs(point.x - (rect.left + rect.width / 2)) < 4 && Math.abs(point.y - (rect.top + rect.height / 2)) < 4;
  }), "edge terminates at its measured handles");

  const measured = measurePreviewBounds(canvas(), nodes.length, edges.length);
  assert(measured && measured.x < -1500 && measured.width > 3650 && measured.height > 750, "negative, remote and template extents");
  const rendered = Array.from(canvas().querySelectorAll(".react-flow__node, .react-flow__edge-path, .react-flow__edge-textwrapper"));
  await waitFor(() => rendered.every(item => {
    const visible = canvas().getBoundingClientRect();
    const r = item.getBoundingClientRect();
    return r.left >= visible.left - 1 && r.top >= visible.top - 1 && r.right <= visible.right + 1 && r.bottom <= visible.bottom + 1;
  }), "Fit keeps all rendered nodes, paths and labels inside the page clip");
  assert(canvas().inert && getComputedStyle(element(".react-flow__handle")).visibility === "hidden"
    && element(".react-flow__handle").getBoundingClientRect().width > 0, "readonly and measurable handles");
  assert(!canvas().querySelector("button, textarea, .react-flow__minimap, .react-flow__controls, .board-comment-panel, .editor-remote-cursor")
    && getComputedStyle(element(".react-flow__node")).pointerEvents === "none", "editing controls absent or disabled");
  assert(JSON.stringify({ nodes, edges }) === originalGraph, "rendering did not change input graph");

  select("縮放方式", "actual");
  await waitFor(() => element(".board-preview-overflow").textContent!.includes("裁切"), "actual-size clipping");
  const viewport = element(".react-flow__viewport");
  const before = viewport.style.transform;
  input("水平", "120");
  await waitFor(() => viewport.style.transform !== before, "content offset");
  const scaleBefore = zoom();
  select("縮放方式", "custom");
  input("縮放比例（%）", "201");
  assert(element('[role="alert"]').textContent!.includes("200%"), "invalid scale hint");
  assert(Math.abs(zoom() - scaleBefore) < 0.01, "invalid scale retains last valid layout");
  input("縮放比例（%）", "150");
  await waitFor(() => zoom() > scaleBefore * 1.4, "live custom scale");
  select("頁面尺寸", "custom");
  input("寬度（px）", "0");
  assert(element('[role="alert"]').textContent!.includes("寬度"), "invalid dimensions hint");
  input("寬度（px）", "20");
  input("高度（px）", "20");
  assert(element('[role="alert"]').textContent!.includes("邊界"), "margin validation");
  input("寬度（px）", "1000");
  input("高度（px）", "700");
  await waitFor(() => !rootElement.querySelector('[role="alert"]'), "valid dimensions");
  const priorPaper = element(".board-preview-paper").getBoundingClientRect().width;
  rootElement.style.width = "760px";
  await waitFor(() => element(".board-preview-paper").getBoundingClientRect().width < priorPaper, "responsive size");
  const check = element<HTMLInputElement>(".board-preview-checkbox input");
  flushSync(() => check.click());
  await waitFor(() => !!canvas().querySelector(".react-flow__background"), "grid switch");
  assert(JSON.stringify({ nodes, edges }) === originalGraph, "settings do not write board data");
  element<HTMLButtonElement>(".board-preview-close").click();
  assert(closeCount === 1, "close callback");
  const revisedNodes = nodes.map(node => node.id === "note"
    ? { ...node, data: { ...node.data, label: "**更新後的內容**" } } : node);
  show(revisedNodes, edges);
  await waitFor(() => canvas().dataset.ready === "true"
    && rootElement.querySelector(".annotation-sticky strong")?.textContent === "更新後的內容", "new graph props are remeasured");
  assert(JSON.stringify({ nodes, edges }) === originalGraph, "replacing graph props does not change the original board");
  show([], [], "preview-test-other");
  await waitFor(() => rootElement.textContent!.includes("目前白板尚無可預覽的內容"), "empty board");
  assert(!element<HTMLInputElement>(".board-preview-checkbox input").checked, "account defaults isolated");
  show([], [], "preview-test");
  assert(element<HTMLInputElement>(".board-preview-checkbox input").checked, "preferences restored after remount");
  assert(Array.from(rootElement.querySelectorAll("label")).find(label => label.firstChild?.textContent === "水平")
    ?.querySelector("input")?.value === "120", "position preference restored");
}

run().then(
  () => { output.textContent = JSON.stringify({ passed: true, cases: ["mixed render and endpoints", "fit and bounds", "read-only", "live settings and clipping", "validation", "resize", "updated graph props", "empty", "account preferences"] }); },
  error => { output.textContent = JSON.stringify({ passed: false, error: String(error) }); },
);
