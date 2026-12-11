import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import WorkflowEditor from "../../src/features/workflow/components/WorkflowEditor";
import { createLocalBoard } from "../../src/features/workflow/boards";
import { readLocalDocument } from "../../src/features/workflow/localBoardStore";
import { annotationHandleId, annotationSides } from "../../src/features/workflow/annotationConnections";
import type { WorkflowNode } from "../../src/features/workflow/types/workflow";
import "../../src/styles/global.css";
import "@xyflow/react/dist/style.css";

const id = `local-shape-expansion-${crypto.randomUUID()}`;
const stickyMode = new URLSearchParams(location.search).has("sticky");
const foldMode = new URLSearchParams(location.search).has("fold");
const count = foldMode ? 1 : stickyMode ? 4 : 20;
const edgeCount = stickyMode ? 0 : count;
const nodes: WorkflowNode[] = Array.from({ length: count }, (_, shapeIndex) => ({
  id: `shape-${shapeIndex}`, type: "stickyNote", position: { x: shapeIndex % 5 * 900, y: Math.floor(shapeIndex / 5) * 850 },
  width: stickyMode ? 120 + shapeIndex * 20 : 320, height: stickyMode ? 100 + shapeIndex * 20 : 280,
  style: { width: stickyMode ? 120 + shapeIndex * 20 : 320, height: stickyMode ? 100 + shapeIndex * 20 : 280 },
  data: { label: "原始內容", config: { kind: stickyMode ? "sticky" : "shape", ...(stickyMode ? {} : { shapeIndex, minimumHeight: 280 }), backgroundColor: "#B3F4EF",
    borderColor: "#123456", borderWidth: 2, color: "#444445", fontSize: 14, textAlign: "center", bold: true } },
}));
const root = createRoot(document.getElementById("root")!);
const delay = (ms = 35) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw Error(message); }
async function until(test: () => unknown, message: string) {
  for (let i = 0; i < 100; i++) { if (test()) return; await delay(); }
  throw Error(message);
}
function query<T extends Element = HTMLElement>(selector: string) {
  const element = document.querySelector<T>(selector); check(element, `Missing ${selector}`); return element;
}
const plans: { source: WorkflowNode; side: typeof annotationSides[number]; addedId: string; x: number; y: number; width: number; height: number }[] = [];
async function run() {
  window.fetch = async () => Response.json({}, { status: 404 });
  await createLocalBoard({ id, name: "形狀測試", owner: "self", ownerName: "測試", storage: "local", createdAt: Date.now() }, { id, nodes, edges: [] });
  root.render(<MemoryRouter><WorkflowEditor workflowId={id} /></MemoryRouter>);
  await until(() => document.querySelectorAll(".react-flow__node").length === count, "Objects not loaded");
  await delay(300);
  if (foldMode) {
    const wrapper = query('[data-id="shape-0"]');
    wrapper.classList.add("dragging");
    (wrapper as HTMLElement).style.backgroundColor = "#FFA8DB";
    const note = query<HTMLElement>('[data-id="shape-0"] .annotation-sticky');
    const paper = query<HTMLElement>('[data-id="shape-0"] .sticky-note-paper');
    check(getComputedStyle(note).backgroundColor === "rgba(0, 0, 0, 0)", "Sticky root covers cutout");
    check(getComputedStyle(paper).clipPath.startsWith("polygon"), "Paper corner not cut out");
    check(getComputedStyle(note).boxShadow === "none", "Rectangular shadow remains on sticky root");
    check(getComputedStyle(query('[data-id="shape-0"] .sticky-note-paper-shadow')).filter.includes("drop-shadow"), "Paper outline shadow missing");
    check(getComputedStyle(note, "::after").backgroundColor === "rgba(0, 0, 0, 0)", "Fold has opaque background");
    check(getComputedStyle(note, "::after").backgroundImage.includes("rgba(0, 0, 0, 0)"), "Fold triangle still has solid fill");
    document.getElementById("result")!.textContent = JSON.stringify({ passed: true, transparentFold: true });
    return;
  }
  for (const [index, source] of nodes.entries()) {
    query(`[data-id="${source.id}"] .sticky-note-text`).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await until(() => document.querySelectorAll(`.template-expand-button[data-node-id="${source.id}"]`).length === 4, `Shape ${index} lacks four controls`);
    for (const side of annotationSides) {
      const button = query<HTMLButtonElement>(`.template-expand-button[data-node-id="${source.id}"][data-side="${side}"]`);
      button.focus({ preventScroll: true });
      await until(() => document.querySelector(".template-expansion-preview-object"), `Shape ${index}/${side} lacks preview`);
      const rect = query(`[data-id="${source.id}"]`).getBoundingClientRect(), dot = button.getBoundingClientRect();
      check(Math.abs(side === "left" || side === "right" ? rect.y + rect.height / 2 - dot.y - dot.height / 2
        : rect.x + rect.width / 2 - dot.x - dot.width / 2) < 1, `Shape ${index}/${side} control not centered`);
      check(Boolean(document.querySelector(".template-expansion-preview-link")) === !stickyMode, "Unexpected preview connection");
      const guide = query<SVGLineElement>('[data-guide-mode="preview"] .board-alignment-line');
      check(getComputedStyle(guide).stroke === "rgb(33, 150, 243)", "Preview alignment line is not blue");
      button.blur(); await delay();
      check(!document.querySelector(".template-expansion-preview-object"), "Blur left preview visible");
      check(!document.querySelector('[data-guide-mode="preview"]'), "Blur left alignment guides visible");
    }
    const side = annotationSides[index % 4];
    const button = query<HTMLButtonElement>(`.template-expand-button[data-node-id="${source.id}"][data-side="${side}"]`);
    button.focus({ preventScroll: true });
    await until(() => document.querySelector(".template-expansion-preview-object"), "Preview did not return");
    const preview = query<SVGGElement>(".template-expansion-preview-object");
    const expected = { source, side, addedId: preview.dataset.previewId!, x: Number(preview.dataset.previewX),
      y: Number(preview.dataset.previewY), width: Number(preview.dataset.previewWidth), height: Number(preview.dataset.previewHeight) };
    button.click();
    await until(() => document.querySelector(`[data-id="${expected.addedId}"] textarea`), "New shape not created/editable");
    const input = query<HTMLTextAreaElement>(`[data-id="${expected.addedId}"] textarea`);
    check(input.value === "", "Source text was copied into new shape");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    await until(() => !document.querySelector(`[data-id="${expected.addedId}"] textarea`), "Could not finish editing");
    await delay();
    const actual = query(`[data-id="${expected.addedId}"] .sticky-note`).getBoundingClientRect();
    const original = query(`[data-id="${source.id}"] .sticky-note`).getBoundingClientRect();
    check(Math.abs(actual.width - original.width) < 1 && Math.abs(actual.height - original.height) < 1, `Shape ${index} changed size`);
    plans.push(expected);
  }
  await delay(700);
  const saved = await readLocalDocument(id);
  check(saved?.nodes.length === count * 2 && saved.edges.length === edgeCount, "Nodes/edges not saved");
  for (const plan of plans) {
    const node = saved.nodes.find(item => item.id === plan.addedId)!;
    check(node && node.position.x === plan.x && node.position.y === plan.y, "Preview placement differs");
    check(node.data.label === "" && !node.data.templateGeometry && !node.data.templateLayout, "New shape became a template or retained text");
    for (const field of ["shapeIndex", "backgroundColor", "borderColor", "borderWidth", "fontSize", "color", "textAlign", "bold"])
      check(node.data.config?.[field] === plan.source.data.config?.[field], `Style ${field} not copied`);
    if (!stickyMode) {
      const edge = saved.edges.find(item => item.target === node.id)!;
      check(edge?.source === plan.source.id && edge.sourceHandle === annotationHandleId(plan.source, "source", plan.side), "Wrong connection endpoints");
    }
  }
  const key = (key: string, ctrlKey = true) => query(".editor-wrap").dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true }));
  key("z"); await until(() => document.querySelectorAll(".react-flow__node").length === count * 2 - 1, "Undo did not remove added node");
  await until(() => document.querySelectorAll(".react-flow__edge").length === (stickyMode ? 0 : edgeCount - 1), "Undo left incorrect connections");
  key("y"); await until(() => document.querySelectorAll(".react-flow__node").length === count * 2, "Redo did not restore node");
  await until(() => document.querySelectorAll(".react-flow__edge").length === edgeCount, "Redo restored incorrect connections");
  document.getElementById("result")!.textContent = JSON.stringify({ passed: true, kind: stickyMode ? "sticky" : "shape", count, previewDirections: count * 4, savedConnections: edgeCount, undoRedo: true });
}
run().catch(error => { document.getElementById("result")!.textContent = JSON.stringify({ passed: false, error: String(error), stack: error.stack }); });
