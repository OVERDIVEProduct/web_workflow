import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import WorkflowEditor from "../../src/features/workflow/components/WorkflowEditor";
import { createLocalBoard } from "../../src/features/workflow/boards";
import { readLocalDocument } from "../../src/features/workflow/localBoardStore";
import type { WorkflowNode } from "../../src/features/workflow/types/workflow";
import "../../src/styles/global.css";
import "@xyflow/react/dist/style.css";

const id = `local-connections-${crypto.randomUUID()}`;
const nodes: WorkflowNode[] = [
  { id: "note", type: "stickyNote", position: { x: 0, y: 0 }, data: { label: "便利貼", config: { kind: "sticky" } } },
  { id: "text", type: "stickyNote", position: { x: 360, y: 0 }, data: { label: "文字", config: { kind: "text" } } },
  { id: "shape", type: "stickyNote", position: { x: 360, y: 300 }, data: { label: "形狀", config: { kind: "shape", shapeIndex: 3 } } },
  { id: "template", type: "stickyNote", position: { x: 0, y: 300 }, style: { width: 160, height: 160 }, data: { label: "範本便利貼", config: { kind: "sticky" }, templateGeometry: { width: 160, height: 160 } } },
];
const root = createRoot(document.getElementById("root")!);
const render = () => root.render(<MemoryRouter><WorkflowEditor workflowId={id} /></MemoryRouter>);
const delay = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw Error(message); }
async function until(condition: () => unknown, message: string) {
  for (let i = 0; i < 100; i++) { if (condition()) return; await delay(); }
  throw Error(message);
}
function query<T extends Element = HTMLElement>(selector: string) {
  const element = document.querySelector<T>(selector); check(element, `Missing ${selector}`); return element;
}
const port = (node: string, handle: string) => query<HTMLElement>(`[data-id="${node}"] [data-handleid="${handle}"]`);
const center = (element: Element) => { const r = element.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
const mouse = (element: EventTarget, type: string, p: { x: number; y: number }, buttons = 1) =>
  element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, button: 0, buttons, view: window }));
const edgeCount = () => document.querySelectorAll(".react-flow__edge").length;
async function start(source: HTMLElement, target: HTMLElement) {
  const from = center(source), to = center(target);
  mouse(source, "mousedown", from);
  mouse(document, "mousemove", { x: from.x + 8, y: from.y + 5 });
  await delay();
  mouse(document, "mousemove", to);
  await delay();
  return to;
}
async function connect(sourceNode: string, sourceHandle: string, targetNode: string, targetHandle: string) {
  const expected = edgeCount() + 1;
  const p = await start(port(sourceNode, sourceHandle), port(targetNode, targetHandle));
  check(document.querySelector(".react-flow__connection"), "Missing connection preview");
  check(port(targetNode, targetHandle).classList.contains("valid"), `Target not highlighted as valid: ${sourceNode}:${sourceHandle} -> ${targetNode}:${targetHandle}; ${port(targetNode, targetHandle).className}; under pointer: ${document.elementFromPoint(p.x, p.y)?.outerHTML.slice(0, 450)}`);
  mouse(document, "mouseup", p, 0);
  await until(() => edgeCount() === expected, "Connection was not created");
}
function key(value: string, ctrlKey = false) {
  query<HTMLElement>(".editor-wrap").dispatchEvent(new KeyboardEvent("keydown", { key: value, ctrlKey, bubbles: true, cancelable: true }));
}
async function run() {
  window.fetch = async () => Response.json({}, { status: 404 });
  await createLocalBoard({ id, name: "連線測試", owner: "self", ownerName: "測試", storage: "local", createdAt: Date.now() }, { id, nodes, edges: [] });
  render();
  await until(() => document.querySelector('[data-id="note"] .source.connectionindicator'), "Editor not ready");
  await delay(300);
  for (const node of nodes) {
    check(document.querySelectorAll(`[data-id="${node.id}"] .source.connectionindicator`).length === 4, `${node.id} lacks four outgoing sides`);
    check(getComputedStyle(port(node.id, node.id === "template" ? "template-target-left" : "in")).visibility === "hidden", "Overlapping target should be inactive at rest");
  }
  await connect("note", "out", "text", "in");
  await connect("text", "out-bottom", "shape", "in-top");
  await connect("shape", "out-left", "note", "in-bottom");
  await connect("note", "out-bottom", "template", "template-target-top");
  await connect("template", "template-source-right", "shape", "in");

  let p = await start(port("note", "out"), port("text", "in"));
  check(!port("text", "in").classList.contains("valid"), "Duplicate target accepted");
  mouse(document, "mouseup", p, 0); await delay();
  check(edgeCount() === 5, "Duplicate edge added");

  p = await start(port("text", "out-top"), port("template", "template-target-right"));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await delay();
  check(!document.querySelector(".react-flow__connection"), "Esc left preview visible");
  mouse(document, "mouseup", p, 0); await delay();
  check(edgeCount() === 5, "Esc still created an edge on release");

  const source = port("text", "out-top");
  mouse(source, "mousedown", center(source));
  const blank = { x: -40, y: -40 }; // Outside the canvas, independent of the toolbar position.
  mouse(document, "mousemove", blank); mouse(document, "mouseup", blank, 0); await delay();
  check(edgeCount() === 5, "Dropping off canvas created an edge");

  const coloredEdges = [...document.querySelectorAll<SVGGElement>(".react-flow__edge")].map(edge => edge.dataset.id!);
  for (const edgeId of coloredEdges) {
    const edge = query<SVGGElement>(`[data-id="${edgeId}"]`);
    mouse(edge, "click", center(edge), 0);
    await until(() => edge.classList.contains("selected") && document.querySelector('[aria-label="箭頭樣式"]'), "Edge not selected");
    const path = edge.querySelector<SVGPathElement>(".react-flow__edge-path")!;
    const route = path.getAttribute("d");
    query<HTMLButtonElement>('[aria-label="線條顏色 #F3A8AC"]').click();
    await delay();
    check(edge.classList.contains("selected"), "Color change deselected edge");
    check(getComputedStyle(path).filter.includes("rgb(248, 238, 168)"), "Selected edge lacks pale yellow halo");
    check(getComputedStyle(path).stroke === "rgb(243, 168, 172)", "Selected edge hides newly chosen color");
    check(getComputedStyle(edge.querySelector(".overdrive-edge-marker")!).stroke === "rgb(243, 168, 172)", "Selected arrow hides newly chosen color");
    check(path.getAttribute("d") === route, "Color change modified route");
    edge.focus({ preventScroll: true }); await delay();
    check(getComputedStyle(path).stroke === "rgb(243, 168, 172)", "Focused edge overrides chosen color");
    edge.blur();
  }

  const first = query<SVGGElement>(".react-flow__edge");
  mouse(first, "click", center(first), 0);
  await until(() => document.querySelector('[aria-label="箭頭樣式"]'), "Arrow panel did not open");
  query<HTMLButtonElement>('[aria-label="起點：開放箭頭"]').click();
  await delay();
  query<HTMLButtonElement>('[aria-label="終點：三角形"]').click();
  await delay();
  query<HTMLButtonElement>('[aria-label="編輯線條顏色"]').click();
  await delay();
  const hex = query<HTMLInputElement>('[aria-label="HEX 色碼"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(hex, "#1288CC");
  hex.dispatchEvent(new Event("input", { bubbles: true }));
  await delay();
  hex.focus(); hex.blur(); await delay();
  const firstEdge = () => query<SVGGElement>(`[data-id="${coloredEdges[0]}"]`);
  const firstPath = () => firstEdge().querySelector<SVGPathElement>(".react-flow__edge-path")!;
  const checkCustomColor = () => {
    check(getComputedStyle(firstPath()).stroke === "rgb(18, 136, 204)", "Custom color hidden while selected");
    check([...firstEdge().querySelectorAll(".overdrive-edge-marker")].length === 2 &&
      [...firstEdge().querySelectorAll(".overdrive-edge-marker")].every(marker => getComputedStyle(marker).stroke === "rgb(18, 136, 204)"), "Start/end arrows do not match custom color");
  };
  checkCustomColor();
  key("z", true); await delay();
  check(getComputedStyle(firstPath()).stroke === "rgb(243, 168, 172)", `Undo did not restore color: ${getComputedStyle(firstPath()).stroke}`);
  key("y", true); await delay(); checkCustomColor();
  query<HTMLButtonElement>('[aria-label="返回樣式"]').click(); await delay();
  query<HTMLElement>(".react-flow__pane").click(); await delay();
  checkCustomColor();
  firstEdge().blur();
  mouse(query('[data-id="text"] .sticky-note-text'), "click", center(query('[data-id="text"]')), 0);
  await delay();
  check(getComputedStyle(firstPath()).filter === "none", "Deselected edge retains selection halo");
  mouse(firstEdge(), "click", center(firstEdge()), 0); await delay(); checkCustomColor();
  query<HTMLButtonElement>('[aria-label="直線"]').click();
  await delay();
  const width = query<HTMLInputElement>('[aria-label="線寬"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(width, "4");
  width.dispatchEvent(new Event("input", { bubbles: true }));
  await delay();
  key("Delete");
  await until(() => edgeCount() === 4, "Selected edge was not deleted");
  key("z", true);
  await until(() => edgeCount() === 5, "Undo did not restore edge");

  // Delete a node with three incident edges and undo the entire operation.
  mouse(query('[data-id="note"] .sticky-note-text'), "click", center(query('[data-id="note"]')), 0);
  await delay(); key("Delete");
  await until(() => !document.querySelector('[data-id="note"]'), "Node not deleted");
  check(edgeCount() === 2, "Incident edges left after node deletion");
  key("z", true);
  await until(() => edgeCount() === 5 && document.querySelector('[data-id="note"]'), "Undo did not restore node and incident edges");

  await delay(700);
  const saved = await readLocalDocument(id);
  check(saved?.edges.length === 5, "Edges not persisted");
  check(saved.edges.some(edge => edge.style?.strokeWidth === 4 && edge.data?.arrowPath === 2), "Line style not persisted");
  check(saved.edges.every(edge => edge.style?.stroke === (edge.id === coloredEdges[0] ? "#1288CC" : "#F3A8AC")), "Edge colors not persisted");
  root.render(null); await delay(); render();
  await until(() => edgeCount() === 5, "Connections not restored after remount");
  await delay();
  for (const edgeId of coloredEdges) {
    const restored = query<SVGGElement>(`[data-id="${edgeId}"]`);
    check(getComputedStyle(restored.querySelector(".react-flow__edge-path")!).stroke ===
      (edgeId === coloredEdges[0] ? "rgb(18, 136, 204)" : "rgb(243, 168, 172)"), "Reload lost visible edge color");
    check(getComputedStyle(restored.querySelector(".react-flow__edge-path")!).filter === "none", "Reload persisted selection halo");
  }
  document.getElementById("result")!.textContent = JSON.stringify({ passed: true, connections: 5,
    checks: ["all kinds and four sides", "preview and valid target", "cycle and template", "duplicate rejected", "Esc and empty drop", "selected and focused color", "custom color and both arrows", "color undo/redo", "style", "delete/undo", "persistence and reload"] });
}
run().catch(error => { document.getElementById("result")!.textContent = JSON.stringify({ passed: false, error: String(error), stack: error.stack }); });
