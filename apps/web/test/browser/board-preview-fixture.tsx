import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import BoardPreview from "../../src/features/workflow/preview/BoardPreview";
import { measurePreviewBounds } from "../../src/features/workflow/preview/measurePreviewBounds";
import StickyNoteNode from "../../src/features/workflow/nodes/StickyNoteNode";
import WorkflowNodeCard from "../../src/features/workflow/nodes/WorkflowNodeCard";
import ArrowEdge from "../../src/features/workflow/components/ArrowEdge";
import { instantiateTemplate } from "../../src/features/workflow/templates/instantiate";
import { boardTemplates, templatePreview } from "../../src/features/workflow/templates/catalog";
import { updatePreferences } from "../../src/features/preferences/preferences";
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
function show(renderNodes: WorkflowNode[], renderEdges: WorkflowEdge[]) {
  flushSync(() => root.render(<BoardPreview nodes={renderNodes} edges={renderEdges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
    onClose={() => { closeCount += 1; }} />));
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
const zoom = () => new DOMMatrixReadOnly(element(".react-flow__viewport").style.transform).a;
const frame = () => new Promise<void>(resolve => setTimeout(resolve, 25));
async function waitFor(predicate: () => boolean, description: string) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await frame();
  }
  throw new Error(`Timed out: ${description}, zoom=${zoom()}, percent=${element("output").textContent}`);
}

const control = (name: string) => element<HTMLButtonElement>(`.board-presentation-controls [aria-label="${name}"]`);
async function checkButtons() {
  await waitFor(() => !control("放大").disabled && element("output").textContent === Math.round(zoom() * 100) + "%", "settled fit");
  await frame();
  const initial = zoom();
  control("放大").click();
  await waitFor(() => zoom() > initial, "button zoom in");
  assert(element("output").textContent === Math.round(zoom() * 100) + "%", "zoom percentage");
  control("縮小").click();
  await waitFor(() => Math.abs(zoom() - initial) < 0.00001, "button zoom out");
  control("適應畫面").click();
  await frame();
}

async function run() {
  const key = "overdrive:board-preview:v1:guest";
  const legacy = JSON.stringify({ pageSize: { preset: "A4" }, orientation: "portrait", margins: "normal",
    scale: { mode: "custom", percent: 150 }, showGrid: true, offset: { x: 120, y: 0 } });
  localStorage.setItem(key, legacy);
  show(nodes, edges);
  await waitFor(() => canvas().dataset.ready === "true", "mixed board measurement");
  assert(rootElement.querySelector(".annotation-sticky strong")?.textContent === "預覽文字", "Markdown note");
  assert(getComputedStyle(element(".annotation-sticky .sticky-note-paper")).backgroundColor === "rgb(255, 242, 136)", "note color");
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
  }), "Fit keeps all rendered nodes, paths and labels inside the viewport");
  assert(canvas().inert && getComputedStyle(element(".react-flow__handle")).visibility === "hidden"
    && element(".react-flow__handle").getBoundingClientRect().width > 0, "readonly and measurable handles");
  assert(!canvas().querySelector("button, textarea, .react-flow__minimap, .react-flow__controls, .board-comment-panel, .editor-remote-cursor")
    && getComputedStyle(element(".react-flow__node")).pointerEvents === "none", "editing controls absent or disabled");
  assert(JSON.stringify({ nodes, edges }) === originalGraph, "rendering did not change input graph");

  assert(!rootElement.querySelector(".board-preview-settings, .board-preview-paper, .react-flow__background"),
    "direct presentation ignores legacy paper, grid and scaling preferences");
  await checkButtons();
  const note = () => element('[data-id="note"]').getBoundingClientRect();
  const before = note();
  const priorZoom = zoom();
  document.body.dataset.gesture = "in";
  await waitFor(() => zoom() > priorZoom, "wheel zoom in");
  const after = note();
  assert(Math.abs(after.x + after.width / 2 - before.x - before.width / 2) < 1
    && Math.abs(after.y + after.height / 2 - before.y - before.height / 2) < 1, "wheel anchors pointer");
  document.body.dataset.gesture = "out";
  await waitFor(() => Math.abs(zoom() - priorZoom) < 0.00001, "wheel zoom out");
  document.body.dataset.gesture = "drag";
  await waitFor(() => Math.abs(note().x - before.x - 80) < 1 && Math.abs(note().y - before.y - 40) < 1,
    "drag over note pans viewport");
  const manual = element(".react-flow__viewport").style.transform;
  rootElement.style.width = "760px";
  await waitFor(() => canvas().clientWidth < 760, "manual resize");
  assert(element(".react-flow__viewport").style.transform === manual, "manual view survives resize");
  control("適應畫面").click();
  await waitFor(() => zoom() < priorZoom && canvas().clientWidth < 760, "responsive fit");
  assert(localStorage.getItem(key) === legacy, "old preferences untouched");
  assert(JSON.stringify({ nodes, edges }) === originalGraph, "resize does not write board data");
  const revisedNodes = nodes.map(node => node.id === "note"
    ? { ...node, data: { ...node.data, label: "**更新後的內容**" } } : node);
  show(revisedNodes, edges);
  await waitFor(() => canvas().dataset.ready === "true"
    && rootElement.querySelector(".annotation-sticky strong")?.textContent === "更新後的內容", "new graph props are remeasured");
  assert(JSON.stringify({ nodes, edges }) === originalGraph, "replacing graph props does not change the original board");
  const frameNode: WorkflowNode = {
    id: "frame", type: "stickyNote", position: { x: -1800, y: -500 }, width: 720, height: 520, zIndex: 1,
    data: { label: "", config: { kind: "shape", shapeIndex: 1, backgroundColor: "#eefaff", borderColor: "#316080" } },
  };
  show([frameNode, { ...nodes[0], zIndex: 2 }], []);
  await waitFor(() => canvas().dataset.ready === "true", "framed board");
  const outline = element('[data-id="frame"] .annotation-geometry path');
  assert(outline.getAttribute("fill") === "#eefaff" && outline.getAttribute("stroke") === "#316080",
    "user frame retains fill and border");
  assert(Number(getComputedStyle(element('[data-id="frame"]')).zIndex)
    < Number(getComputedStyle(element('[data-id="note"]')).zIndex), "frame stays behind note");
  await checkButtons();
  for (const preset of boardTemplates) {
    const translated = templatePreview(preset, "en");
    const chinese = instantiateTemplate(templatePreview(preset, "zh-TW"), { x: 0, y: 0 });
    const english = instantiateTemplate(translated, { x: 0, y: 0 });
    assert(chinese.nodes.map(node => node.data.label).join("|") === preset.nodes.map(node => node.label).join("|"), preset.id + " Chinese labels");
    assert(english.nodes.map(node => node.data.label).join("|") === translated.nodes.map(node => node.label).join("|"), preset.id + " English labels");
    assert(english.edges.map(edge => edge.label).join("|") === translated.edges.map(edge => edge.label).join("|"), preset.id + " English edge labels");
    assert(english.nodes.some((node, index) => node.data.label !== chinese.nodes[index].data.label), preset.id + " translated content");
    assert(JSON.stringify(translated.nodes.map(({ label, ...node }) => node)) === JSON.stringify(preset.nodes.map(({ label, ...node }) => node)), preset.id + " layout unchanged");
    assert(JSON.stringify(translated.edges.map(({ label, ...edge }) => edge)) === JSON.stringify(preset.edges.map(({ label, ...edge }) => edge)), preset.id + " connections unchanged");
    english.nodes[0].data.label = "Edited by user";
    flushSync(() => updatePreferences({ language: "en" }));
    flushSync(() => updatePreferences({ language: "zh-TW" }));
    assert(english.nodes[0].data.label === "Edited by user", preset.id + " edited text preserved");
    const board = instantiateTemplate(preset, { x: -400, y: 100 });
    show(board.nodes, board.edges);
    await waitFor(() => canvas().dataset.ready === "true"
      && canvas().querySelectorAll(".react-flow__node").length === board.nodes.length, "template fit " + preset.id);
    await checkButtons();
  }
  const many = Array.from({ length: 250 }, (_, i) => ({
    ...nodes[0], id: String(i), position: { x: i % 25 * 300, y: Math.floor(i / 25) * 300 },
  }));
  show(many, []);
  await waitFor(() => canvas().dataset.ready === "true" && canvas().querySelectorAll(".react-flow__node").length === many.length, "large board");
  await checkButtons();
  show([nodes[0], { ...nodes[0], id: "distant", position: { x: 200000, y: 300 } }], []);
  await waitFor(() => canvas().dataset.ready === "true" && zoom() < 0.01, "fit below minimum");
  const tiny = zoom();
  assert(control("縮小").disabled && element("output").textContent !== "0%", "sub-percent fit");
  control("放大").click();
  await waitFor(() => zoom() > tiny && zoom() < tiny * 1.3, "gradual zoom from distant fit");
  for (let i = 0; i < 45; i++) control("放大").click();
  await waitFor(() => zoom() === 2 && control("放大").disabled, "maximum zoom");
  for (let i = 0; i < 30; i++) control("縮小").click();
  await waitFor(() => Math.abs(zoom() - 0.05) < 1e-7 && element("output").textContent === "5%" && control("縮小").disabled, "minimum zoom");
  control("適應畫面").click();
  await waitFor(() => Math.abs(zoom() - tiny) < 0.00001, "fit after extreme zoom");
  show([], []);
  await waitFor(() => rootElement.textContent!.includes("目前白板尚無可預覽的內容"), "empty board");
  assert(control("放大").disabled && control("縮小").disabled, "empty board");
  control("適應畫面").click();
  flushSync(() => updatePreferences({ language: "en" }));
  assert(element(".board-preview-exit").textContent === "Exit presentation", "English exit button");
  assert(element('[aria-label="Presentation view"]') && control("Zoom in").disabled && control("Zoom out").disabled, "English controls");
  assert(rootElement.textContent!.includes("There is no board content to preview yet"), "English empty state");
  flushSync(() => updatePreferences({ language: "zh-TW" }));
  assert(element(".board-preview-exit").textContent === "退出展示", "Chinese exit button");
  element<HTMLButtonElement>(".board-preview-exit").click();
  assert(closeCount === 1, "close callback");
}

run().then(
  () => { output.textContent = JSON.stringify({ passed: true, cases: ["mixed render and endpoints", "fit and bounds", "read-only", "direct presentation", "frame and layers", "all templates", "250 nodes", "resize", "updated graph props", "empty", "legacy preferences isolated", "wheel anchor", "pan over note", "zoom buttons and percentage", "manual resize and fit", "extreme zoom"] }); },
  error => { output.textContent = JSON.stringify({ passed: false, error: String(error) }); },
);
