import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import WorkflowEditor from "../../src/features/workflow/components/WorkflowEditor";
import { createLocalBoard } from "../../src/features/workflow/boards";
import { readLocalDocument } from "../../src/features/workflow/localBoardStore";
import type { WorkflowNode } from "../../src/features/workflow/types/workflow";
import "../../src/styles/global.css";
import "@xyflow/react/dist/style.css";
const id = `local-alignment-${crypto.randomUUID()}`;
const nodes: WorkflowNode[] = [
  { id: 'shape', type: 'stickyNote', position: { x: 0, y: 0 }, width: 160, height: 160, data: { label: '形狀', config: { kind: 'shape' } } },
  { id: 'text', type: 'stickyNote', position: { x: 350, y: 60 }, width: 160, height: 40, data: { label: '文字', config: { kind: 'text' } } },
  { id: 'note', type: 'stickyNote', position: { x: 700, y: 0 }, width: 160, height: 160, data: { label: '便利貼', config: { kind: 'sticky' } } },
  { id: 'template', type: 'stickyNote', position: { x: 1050, y: 0 }, style: { width: 160, height: 160 },
    data: { label: '範本', templateGeometry: { width: 160, height: 160 }, config: { kind: 'shape', shapeIndex: 2 } } },
];
const delay = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw Error(message); }
function query<T extends Element = HTMLElement>(selector: string) {
  const result = document.querySelector<T>(selector); check(result, `Missing ${selector}`); return result;
}
async function until(test: () => unknown, message: string) {
  for (let i = 0; i < 100; i++) { if (test()) return; await delay(); }
  throw Error(message);
}
function mouse(target: EventTarget, type: string, x: number, y: number, buttons = 1, altKey = false) {
  target.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons, view: window, altKey }));
}
const guides = () => document.querySelectorAll('[data-guide-mode="drag"] .board-alignment-line').length;
async function run() {
  window.fetch = async () => Response.json({}, { status: 404 });
  localStorage.setItem('overdrive:alignment-snap', 'false'); // Obsolete preference must not disable default snapping.
  await createLocalBoard({ id, name: '對齊', owner: 'self', ownerName: '測試', storage: 'local', createdAt: Date.now() }, { id, nodes, edges: [] });
  const root = createRoot(document.getElementById('root')!);
  const render = () => root.render(<MemoryRouter><WorkflowEditor workflowId={id} /></MemoryRouter>);
  render();
  await until(() => document.querySelectorAll('.react-flow__node').length === 4, 'Editor not ready');
  await delay(350);
  check(guides() === 0, 'Idle board shows guides');
  check(!document.querySelector('[aria-label="對齊吸附"]'), 'Magnet control remains on toolbar');
  for (const node of nodes) {
    const element = query(`[data-id="${node.id}"] .sticky-note`);
    const rect = element.getBoundingClientRect();
    const zoom = new DOMMatrix(getComputedStyle(query('.react-flow__viewport')).transform).a;
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    mouse(element, 'mousedown', x, y);
    mouse(document, 'mousemove', x + 2, y);
    await delay();
    mouse(document, 'mousemove', x + 22, y);
    await until(() => guides() > 0, `${node.id}: no drag alignment guides`);
    check(getComputedStyle(query('.board-alignment-line')).stroke === 'rgb(33, 150, 243)', 'Guide is not blue');
    check(getComputedStyle(query('.board-alignment-guides')).pointerEvents === 'none', 'Guide intercepts dragging');
    const offsetY = () => query(`[data-id="${node.id}"] .sticky-note`).getBoundingClientRect().y - rect.y;
    mouse(document, 'mousemove', x + 22, y + 5 * zoom);
    await delay(); check(Math.abs(offsetY()) < 1, `${node.id}: did not snap at five pixels`);
    mouse(document, 'mousemove', x + 22, y + 12 * zoom);
    await delay(); check(Math.abs(offsetY() - 12 * zoom) < 1, `${node.id}: snap did not release`);
    mouse(document, 'mousemove', x + 22, y + 5 * zoom, 1, true);
    await delay(); check(Math.abs(offsetY() - 5 * zoom) < 1, `${node.id}: Alt did not bypass snap`);
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', altKey: false, bubbles: true }));
    await delay(); check(Math.abs(offsetY()) < 1, `${node.id}: snap did not resume after Alt`);
    mouse(document, 'mousemove', x + 22, y + 37 * zoom);
    await until(() => guides() === 0, `${node.id}: distant object still shows guides`);
    mouse(document, 'mousemove', x + 22, y + 5 * zoom);
    await until(() => guides() > 0, `${node.id}: alignment did not return`);
    mouse(document, 'mouseup', x + 22, y + 5 * zoom, 0);
    await until(() => guides() === 0, `${node.id}: release left guides visible`);
    await delay(500);
    const saved = await readLocalDocument(id);
    const actual = saved?.nodes.find(item => item.id === node.id);
    check(actual && Math.abs(actual.position.x - node.position.x - 20 / zoom) < 1 &&
      Math.abs(actual.position.y - node.position.y) < 1, `${node.id}: drag position changed or snapped: ${JSON.stringify(actual?.position)}, expected x=${node.position.x + 20 / zoom}, y=${node.position.y}, zoom=${zoom}`);
  }
  query('.editor-wrap').dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
  await delay(600);
  const undone = await readLocalDocument(id);
  check(Math.abs(undone!.nodes.find(node => node.id === 'template')!.position.x - 1050) < 1, 'Undo did not restore unsnapped drag start');
  query('.editor-wrap').dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true }));
  await delay(600);
  const redone = await readLocalDocument(id);
  check(redone!.nodes.find(node => node.id === 'template')!.position.x > 1050 &&
    Math.abs(redone!.nodes.find(node => node.id === 'template')!.position.y) < 1, 'Redo did not restore snapped final position');
  check(!document.querySelector('.template-gap-label'), 'Spacing labels returned');
  root.render(null); await delay(); render();
  await until(() => document.querySelectorAll('.react-flow__node').length === 4, 'Reload failed');
  check(!document.querySelector('[aria-label="對齊吸附"]'), 'Reload restored magnet control');
  document.getElementById('result')!.textContent = JSON.stringify({ passed: true, kinds: 4, blueGuides: true,
    snapping: true, release: true, altBypass: true, noMagnetControl: true, stalePreferenceIgnored: true, cleanup: true });
}
run().catch(error => { document.getElementById('result')!.textContent = JSON.stringify({ passed: false, error: String(error), stack: error.stack }); });
