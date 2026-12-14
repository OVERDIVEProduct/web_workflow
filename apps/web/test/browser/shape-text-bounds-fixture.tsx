import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlow, type Edge, type NodeChangeset } from "@xyflow/react";
import StickyNoteNode from "../../src/features/workflow/nodes/StickyNoteNode";
import ArrowEdge from "../../src/features/workflow/components/ArrowEdge";
import { StickyNoteActionsProvider } from "../../src/features/workflow/nodes/StickyNoteActions";
import { shapes } from "../../src/features/workflow/components/shapeOptions";
import type { WorkflowNode } from "../../src/features/workflow/types/workflow";
import "../../src/styles/global.css";
import "../../src/features/workflow/components/editorChrome.css";
import "@xyflow/react/dist/style.css";

const short = "短文字";
const long = "# 邊界測試\n**長文字**與中文輸入🙂。".repeat(8) +
  "\nhttps://example.com/" + "unbrokenURL0123456789".repeat(8) +
  "\n```\n" + "long_code_token".repeat(20) + "\n```\n| 欄位 | 內容 |\n|---|---|\n| A | 測試資料 |";
const nodes: WorkflowNode[] = Array.from({ length: 40 }, (_, i) => ({
  id: `shape-${i}`, type: "stickyNote", selected: i < 20,
  position: { x: (i % 5) * 600, y: Math.floor(i / 5) * 600 },
  width: 160, height: 160,
  data: { label: short, config: { kind: "shape", shapeIndex: i % 20 },
    ...(i >= 20 ? { templateGeometry: { width: 160, height: 160 } } : {}) },
}));
const nodeTypes = { stickyNote: StickyNoteNode };
const edgeTypes = { overdrive: ArrowEdge };
const portSides = ["left", "right", "top", "bottom"] as const;
const templateConnections = portSides.map((side, index) => ({
  id: `template-port-${side}`, source: "shape-20", target: "shape-21",
  sourceHandle: `template-source-${side}`,
  targetHandle: `template-target-${portSides[index ^ 1]}`,
  type: "overdrive", style: { stroke: "#B1B1B7", strokeWidth: 2 },
  data: { arrowPath: 2, arrowStart: 0, arrowEnd: 0 },
}));
let selectTemplateEdge = (_: boolean) => {};
let updateText = (_: string) => {};
let updateFont = (_: number) => {};
let setManualHeight = (_: number) => {};
let acceptedResize = 0;
function Fixture() {
  const [current, setCurrent] = useState(nodes);
  const [currentEdges, setCurrentEdges] = useState<Edge[]>([
    { id: "test-connection", source: "shape-0", target: "shape-1", sourceHandle: "out", targetHandle: "in" },
    ...templateConnections,
  ]);
  selectTemplateEdge = selected => setCurrentEdges(previous => previous.map(edge =>
    edge.id === "template-port-right" ? { ...edge, selected } : edge));
  updateText = label => setCurrent(previous => previous.map(n => ({ ...n, data: { ...n.data, label } })));
  updateFont = fontSize => setCurrent(previous => previous.map(n => ({ ...n,
    data: { ...n.data, config: { ...n.data.config, fontSize } } })));
  setManualHeight = minimumHeight => setCurrent(previous => previous.map(n => n.id === "shape-1"
    ? { ...n, data: { ...n.data, config: { ...n.data.config, minimumHeight } } } : n));
  return <div className="editor-wrap" style={{ width: 3600, height: 6000 }}>
    <StickyNoteActionsProvider actions={{ canResize: true, stopCapture() {}, onEditingChange() {},
      commitText(id, label) { setCurrent(previous => previous.map(n => n.id === id ? { ...n, data: { ...n.data, label } } : n)); } }}>
      <ReactFlow nodes={current} nodeTypes={nodeTypes} edgeTypes={edgeTypes} edges={currentEdges}
        onNodesChange={(changes: NodeChangeset<WorkflowNode>) => setCurrent(previous => {
          const next = changes.applyTo(previous);
          if (next.some(n => n.resizing)) acceptedResize++;
          return next;
        })} />
    </StickyNoteActionsProvider>
  </div>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
const wait = (ms = 250) => new Promise(resolve => setTimeout(resolve, ms));
const check = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
function inspect(allowScroll: boolean, count = 40) {
  const elements = [...document.querySelectorAll<HTMLElement>(".annotation-shape")].slice(0, count);
  check(elements.length === count, "Missing shape nodes");
  const edge = document.querySelector<SVGPathElement>('[data-id="test-connection"] .react-flow__edge-path');
  check(edge, "Connected edge missing");
  const start = edge!.getPointAtLength(0);
  const screen = new DOMPoint(start.x, start.y).matrixTransform(edge!.getScreenCTM()!);
  const handle = elements[0].querySelector<HTMLElement>(".source.shape-port-right")!.getBoundingClientRect();
  // React Flow anchors a right-facing source at the handle's outside edge.
  check(Math.hypot(screen.x - handle.right, screen.y - handle.y - handle.height / 2) < 3,
    "Connection did not follow actual shape bounds");
  for (const connection of templateConnections) {
    const path = document.querySelector<SVGPathElement>(`[data-id="${connection.id}"] .react-flow__edge-path`)!;
    check(path, `Missing template connection ${connection.id}`);
    for (const [type, nodeId, handleId, distance] of [
      ["source", connection.source, connection.sourceHandle, 0],
      ["target", connection.target, connection.targetHandle, path.getTotalLength()],
    ] as const) {
      const port = document.querySelector<HTMLElement>(`[data-id="${nodeId}"] .${type}[data-handleid="${handleId}"]`)!;
      const rect = port.getBoundingClientRect();
      const side = handleId.split("-").at(-1);
      const expected = { x: side === "left" ? rect.left : side === "right" ? rect.right : rect.left + rect.width / 2,
        y: side === "top" ? rect.top : side === "bottom" ? rect.bottom : rect.top + rect.height / 2 };
      const point = path.getPointAtLength(distance).matrixTransform(path.getScreenCTM()!);
      check(Math.abs(rect.width - 12) < 1 && Math.abs(rect.height - 12) < 1, "Connection anchor must match the 12px dot");
      check(Math.hypot(point.x - expected.x, point.y - expected.y) < 2,
        `Connection misses dot: ${handleId}, actual=${point.x},${point.y}, expected=${expected.x},${expected.y}`);
      check(getComputedStyle(port, "::after").opacity === "0", "Connected dot must remain hidden when idle");
      port.classList.add(type === 'source' ? 'connectingfrom' : 'connectingto');
      check(getComputedStyle(port, "::after").opacity === "1", "Connecting dot must be visible");
      port.classList.remove('connectingfrom', 'connectingto');
      check(getComputedStyle(port, "::after").opacity === "0", "Dot must hide after connecting");
      check(getComputedStyle(port, "::before").left === "-10px", "Keep 32px hit area around dot");
    }
  }
  return elements.map((root, i) => {
    const region = root.querySelector<HTMLElement>(".shape-text-region")!;
    const path = root.querySelector<SVGGeometryElement>(".annotation-geometry path")!;
    const shape = root.getBoundingClientRect(), box = region.getBoundingClientRect();
    check(box.width > 0 && box.height > 0, `Empty region ${i}`);
    // Check every edge against the actual SVG, including the notch/star concavities.
    for (let step = 0; step <= 100; step++) {
      const t = step / 100;
      for (const [x, y] of [[box.left + t * box.width, box.top], [box.left + t * box.width, box.bottom],
        [box.left, box.top + t * box.height], [box.right, box.top + t * box.height]]) {
        check(path.isPointInFill(new DOMPoint((x - shape.left) / shape.width * 100, (y - shape.top) / shape.height * 100)),
          `Region crosses ${shapes[i % 20][0]} outline`);
      }
    }
    if (i < 20) check(region.scrollWidth <= region.clientWidth + 1, `Horizontal overflow ${i}`);
    else check(getComputedStyle(region).overflowX === "auto", `Template must contain scrolling ${i}`);
    if (!allowScroll && i < 20) check(region.scrollHeight <= region.clientHeight + 1,
      `Ordinary text clipped ${i}: scroll=${region.scrollHeight}, available=${region.clientWidth}x${region.clientHeight}, shape=${shape.width}x${shape.height}, body=${root.querySelector('.sticky-note-text, textarea')?.getBoundingClientRect().width}x${root.querySelector('.sticky-note-text, textarea')?.getBoundingClientRect().height}, text=${root.querySelector('.sticky-note-text')?.textContent?.slice(0,20)}`);
    if (i >= 20) check(Math.abs(shape.width - 160) < 1 && Math.abs(shape.height - 160) < 1, `Template resized ${i}`);
    if (i >= 15 && i <= 18) check(Math.abs(shape.width - shape.height) <= 1, `Aspect ratio changed ${i}`);
    return { width: shape.width, height: shape.height };
  });
}
async function run() {
  for (let attempts = 0; attempts < 80 && document.querySelectorAll(".annotation-shape").length !== 40; attempts++) await wait(50);
  await document.fonts.ready;
  await wait();
  inspect(false);
  const stateEdge = document.querySelector<SVGGElement>('[data-id="template-port-right"]')!;
  const statePath = stateEdge.querySelector<SVGPathElement>('.react-flow__edge-path')!;
  const originalPath = statePath.getAttribute('d');
  const checkEdgeState = (color: string) => {
    check(getComputedStyle(statePath).stroke === color, `Unexpected edge state color: ${getComputedStyle(statePath).stroke}`);
    check(getComputedStyle(statePath).strokeWidth === '2px', 'Edge width changed with state');
    check(statePath.getAttribute('d') === originalPath, 'Edge route changed with state');
    check(!statePath.getAttribute('marker-end'), 'Default arrow returned');
  };
  checkEdgeState('rgb(177, 177, 183)');
  check(getComputedStyle(stateEdge).cursor === 'pointer', 'Selectable edge must use pointer cursor');
  selectTemplateEdge(true);
  await wait(100);
  checkEdgeState('rgb(177, 177, 183)');
  selectTemplateEdge(false);
  await wait(100);
  checkEdgeState('rgb(177, 177, 183)');
  stateEdge.focus({ preventScroll: true });
  await wait(100);
  checkEdgeState('rgb(177, 177, 183)');
  stateEdge.blur();
  await wait(100);
  checkEdgeState('rgb(177, 177, 183)');
  updateText(long);
  await wait(700);
  const enlarged = inspect(false);
  check(enlarged[18].width > 160 && enlarged[18].height > 160, "Star did not grow proportionally");
  check(enlarged[1].height > 160, "Rectangle did not grow");
  check(document.querySelectorAll(".shape-resize-control").length === 80, "Resize controls missing");
  const resize = async (dx: number, dy: number) => {
    const control = document.querySelector<HTMLElement>('.shape-resize-control.bottom.right')!;
    const rect = control.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    control.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, view: window, button: 0, buttons: 1, clientX: x, clientY: y }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, view: window, buttons: 1, clientX: x + dx, clientY: y + dy }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, view: window, button: 0, clientX: x + dx, clientY: y + dy }));
    await wait(100);
  };
  const beforeResize = acceptedResize;
  await resize(0, -(enlarged[0].height - 160));
  check(acceptedResize === beforeResize, "Resize accepted a height that clips text");
  await resize(80, 80);
  check(acceptedResize > beforeResize, "Valid enlargement was blocked");
  inspect(false);
  for (const root of [...document.querySelectorAll<HTMLElement>(".annotation-shape")].slice(0, 20)) {
    root.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await wait(80);
    inspect(false);
    const input = root.querySelector<HTMLTextAreaElement>(".shape-text-region textarea");
    check(input, "Editing did not open shape");
    check(root.querySelectorAll(".shape-resize-control").length === 0, "Editing should hide controls");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, short);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
    input!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    await wait(80);
  }
  updateText(short);
  await wait(600);
  const shrunk = inspect(false);
  check(shrunk[18].width < enlarged[18].width, "Star did not shrink after deletion");
  check(shrunk[1].height < enlarged[1].height, "Rectangle did not shrink after deletion");
  updateFont(96);
  updateText("# 大字體🚀");
  await wait(600);
  inspect(false);
  updateFont(14);
  updateText(short);
  setManualHeight(320);
  await wait(500);
  const manual = inspect(false);
  check(manual[1].height >= 320, "Manual height floor lost");
  return { passed: true, shapes: 20, templates: 20, outlineSamplesPerPhase: 16160,
    longText: true, markdown: true, editing: true, proportionalGrowth: true, shrinkAfterDeletion: true,
    largeFont: true, manualHeightFloor: true, resizeProtection: true, connectionFollowsBounds: true,
    edgeSelectedAndFocusStates: true, edgeStatePreservesRoute: true };
}
run().then(result => { document.getElementById("result")!.textContent = JSON.stringify(result); })
  .catch(error => { document.getElementById("result")!.textContent = JSON.stringify({ passed: false, error: String(error) }); });
