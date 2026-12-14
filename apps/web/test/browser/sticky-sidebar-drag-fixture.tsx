import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import WorkflowEditor from "../../src/features/workflow/components/WorkflowEditor";
import { createLocalBoard } from "../../src/features/workflow/boards";
import { readLocalDocument } from "../../src/features/workflow/localBoardStore";
import type { WorkflowNode } from "../../src/features/workflow/types/workflow";
import "../../src/styles/global.css";
import "@xyflow/react/dist/style.css";

const id = `local-sidebar-drag-${crypto.randomUUID()}`;
const nodes: WorkflowNode[] = [
  { id: "original", type: "stickyNote", position: { x: 0, y: 0 }, width: 200, height: 180, style: { width: 200, height: 180 },
    data: { label: "原有便條紙", config: { kind: "sticky", backgroundColor: "#FFAFA3", fontSize: 18, color: "#444445", bold: true, link: "https://example.com" } } },
  { id: "other", type: "stickyNote", position: { x: 440, y: 0 }, data: { label: "形狀", config: { kind: "shape" } } },
];
const edges = [{ id: "existing", source: "original", target: "other", sourceHandle: "out", targetHandle: "in", type: "overdrive" }];
const delay = (ms = 70) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw Error(message); }
function query<T extends Element = HTMLElement>(selector: string) {
  const item = document.querySelector<T>(selector); check(item, `Missing ${selector}`); return item;
}
async function until(test: () => unknown, message: string) { for (let i = 0; i < 100; i++) { if (test()) return; await delay(); } throw Error(message); }
const center = (element: Element) => { const r = element.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
function pointer(target: EventTarget, type: string, point: { x: number; y: number }) {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: "mouse", isPrimary: true,
    button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: point.x, clientY: point.y }));
}
async function blank() {
  const pane = query<HTMLElement>('.react-flow__pane');
  const oldCapture = pane.setPointerCapture, oldRelease = pane.releasePointerCapture;
  pane.setPointerCapture = () => {}; pane.releasePointerCapture = () => {};
  const r = pane.getBoundingClientRect(), point = { x: r.x + 10, y: r.y + 10 };
  pointer(pane, 'pointerdown', point); pointer(pane, 'pointerup', point);
  pane.setPointerCapture = oldCapture; pane.releasePointerCapture = oldRelease;
  await delay();
}
async function start(point: { x: number; y: number }) {
  const card = query<HTMLButtonElement>('.sticky-drag-card');
  pointer(card, 'pointerdown', center(card));
  pointer(window, 'pointermove', point);
  await until(() => document.querySelector('.sticky-drag-ghost'), 'Drag ghost missing');
}
const nodeCount = () => document.querySelectorAll('.react-flow__node').length;
async function saved() { await delay(650); const value = await readLocalDocument(id); check(value, 'No saved board'); return value; }
async function run() {
  window.fetch = async () => Response.json({}, { status: 404 });
  await createLocalBoard({ id, name: '側欄拖曳', owner: 'self', ownerName: '測試', storage: 'local', createdAt: Date.now() }, { id, nodes, edges });
  const root = createRoot(document.getElementById('root')!);
  const render = () => root.render(<MemoryRouter><WorkflowEditor workflowId={id} /></MemoryRouter>);
  render(); await until(() => nodeCount() === 2, 'Editor not ready'); await delay(300);
  query('[data-id="original"] .sticky-note-text').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await until(() => document.querySelector('.sticky-drag-card'), 'Sidebar preview missing');
  const previewColor = () => getComputedStyle(query('.sticky-drag-card .sticky-note-paper')).backgroundColor;
  check(previewColor() === 'rgb(255, 175, 163)', 'Preview color differs from panel');
  query<HTMLButtonElement>('.annotation-palette [aria-label="#A8DAFF"]').click(); await delay();
  check(previewColor() === 'rgb(168, 218, 255)' && getComputedStyle(query('[data-id="original"] .sticky-note-paper')).backgroundColor === previewColor(), 'Selected color did not update note and preview');
  query<HTMLButtonElement>('.annotation-palette [aria-label="#FFAFA3"]').click(); await delay();
  await blank();
  check(query<HTMLSelectElement>('[aria-label="字型"]').matches(':disabled'), 'Deselect did not disable text controls');
  check(!query<HTMLButtonElement>('.annotation-palette button').matches(':disabled'), 'Deselect disabled preview fill');
  check(!query<HTMLButtonElement>('.sticky-drag-card').disabled, 'Deselect disabled new-note drag source');
  check(query('.sticky-drag-card').getBoundingClientRect().width === 160 && query('.sticky-drag-card').getBoundingClientRect().height === 160, 'Preview is not 160x160');
  check(!query('.sticky-drag-source').textContent?.includes('160 × 160px'), 'Caption still visible');
  query<HTMLButtonElement>('.annotation-palette [aria-label="#A8DAFF"]').click(); await delay();
  check(previewColor() === 'rgb(168, 218, 255)', 'Inactive fill did not update preview');
  check(getComputedStyle(query('[data-id="original"] .sticky-note-paper')).backgroundColor === 'rgb(255, 175, 163)', 'Inactive fill changed source');
  query<HTMLButtonElement>('[aria-label="編輯填滿顏色"]').click(); await delay();
  check(!query<HTMLButtonElement>('.color-editor button').matches(':disabled'), 'Inactive custom colors disabled');
  query<HTMLButtonElement>('.color-editor [aria-label="#B3EFBD"]').click(); await delay();
  query<HTMLButtonElement>('[aria-label="返回樣式"]').click(); await delay();
  check(previewColor() === 'rgb(179, 239, 189)', 'Custom color did not update preview');
  const panel = query('.annotation-panel');
  check(panel.clientHeight < 600 || panel.scrollHeight <= panel.clientHeight + 1, 'Sidebar does not fit normal height');
  if (new URLSearchParams(location.search).has('preview')) {
    document.getElementById('result')!.textContent = JSON.stringify({ passed: true, preview: true });
    return;
  }
  const before = await saved();
  const zoomMode = new URLSearchParams(location.search).get('zoom');
  if (zoomMode) {
    const button = query<HTMLButtonElement>(zoomMode === 'out' ? '.react-flow__controls-zoomout' : '.react-flow__controls-zoomin');
    for (let i = 0; i < 5; i++) { button.click(); await delay(230); }
  }
  const r = query('.react-flow').getBoundingClientRect();
  const drop = { x: r.x + r.width * .48, y: r.y + r.height * .35 };
  const viewport = new DOMMatrix(getComputedStyle(query('.react-flow__viewport')).transform);
  const expected = { x: (drop.x - r.x - viewport.e) / viewport.a - 80, y: (drop.y - r.y - viewport.f) / viewport.d - 80 };
  await start(drop);
  check(query('.sticky-drag-card').getAttribute('data-hold') === 'true', 'Hold appearance missing');
  check(getComputedStyle(query('.sticky-drag-ghost .sticky-note-paper')).clipPath !== 'none', 'Ghost fold missing');
  check(getComputedStyle(query('.sticky-drag-ghost .sticky-note-paper-shadow')).filter.includes('drop-shadow'), 'Ghost contour shadow missing');
  check(query('.sticky-drag-ghost').getAttribute('data-valid') === 'true', 'Canvas drop not recognized');
  const ghostBounds = query('.sticky-drag-ghost').getBoundingClientRect();
  check(Math.abs(ghostBounds.width - 160 * viewport.a) < 1 && Math.abs(ghostBounds.height - 160 * viewport.a) < 1,
    `Ghost is not a 160x160 square at canvas zoom: ${ghostBounds.width}x${ghostBounds.height}, zoom ${viewport.a}`);
  pointer(window, 'pointerup', drop);
  await until(() => nodeCount() === 3 && !document.querySelector('.sticky-drag-ghost'), 'Drop did not create exactly one note');
  check(query('.sticky-drag-card').getAttribute('data-hold') === 'false' && document.body.style.cursor !== 'grabbing', 'Release did not restore hold state');
  let graph = await saved();
  const added = graph.nodes.find(node => !nodes.some(original => original.id === node.id));
  check(added && added.width === 160 && added.height === 160 && added.data.label === '' && added.data.config?.kind === 'sticky', 'Dropped note has wrong size/content/type');
  check(added.data.config.backgroundColor === '#B3EFBD' && added.data.config.fontSize === 18 && added.data.config.bold === true && !added.data.config.link, 'Dropped note style incorrect');
  check(Math.abs(added.position.x - expected.x) < .01 && Math.abs(added.position.y - expected.y) < .01, 'Drop coordinates do not match pointer/zoom');
  check(JSON.stringify(graph.nodes.find(node => node.id === 'original')) === JSON.stringify(before.nodes.find(node => node.id === 'original')), 'Drop modified source note');
  check(JSON.stringify(graph.edges) === JSON.stringify(before.edges), 'Drop added or changed connections');

  await start({ x: 20, y: 20 });
  pointer(window, 'pointermove', center(query('.sticky-drag-card'))); await delay();
  pointer(window, 'pointerup', center(query('.sticky-drag-card'))); await delay();
  check(nodeCount() === 3 && !document.querySelector('.sticky-drag-ghost'), 'Dropping outside canvas created a note');
  await start(drop);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await delay(); pointer(window, 'pointerup', drop); await delay();
  check(nodeCount() === 3 && !document.querySelector('.sticky-drag-ghost'), 'Esc failed to cancel drag');
  await start({ x: drop.x + 60, y: drop.y + 80 });
  pointer(window, 'pointerup', { x: drop.x + 60, y: drop.y + 80 });
  await until(() => nodeCount() === 4, 'Repeated drag failed');
  query('.editor-wrap').dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
  await until(() => nodeCount() === 3, 'Undo did not remove dropped note');
  query('.editor-wrap').dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true }));
  await until(() => nodeCount() === 4, 'Redo did not restore dropped note');
  graph = await saved(); check(graph.edges.length === 1, 'Repeated drop/undo changed connections');
  root.render(null); await delay(); render(); await until(() => nodeCount() === 4, 'Reload lost dropped notes');
  document.getElementById('result')!.textContent = JSON.stringify({ passed: true, size: '160x160', unselectedDrag: true,
    styleAndPosition: true, outsideAndEscCancel: true, repeatedDrag: true, noConnections: true, sourceUnchanged: true, undoRedoAndReload: true });
}
run().catch(error => { document.getElementById('result')!.textContent = JSON.stringify({ passed: false, error: String(error), stack: error.stack }); });
