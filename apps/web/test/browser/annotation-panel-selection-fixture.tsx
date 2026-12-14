import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import WorkflowEditor from "../../src/features/workflow/components/WorkflowEditor";
import { createLocalBoard } from "../../src/features/workflow/boards";
import { readLocalDocument } from "../../src/features/workflow/localBoardStore";
import type { WorkflowNode } from "../../src/features/workflow/types/workflow";
import "../../src/styles/global.css";
import "@xyflow/react/dist/style.css";

const id = `local-panel-selection-${crypto.randomUUID()}`;
const nodes: WorkflowNode[] = [
  { id: "a", type: "stickyNote", position: { x: 0, y: 0 }, data: { label: "形狀 A", config: { kind: "shape", backgroundColor: "#FFFFFF", fontSize: 14 } } },
  { id: "b", type: "stickyNote", position: { x: 360, y: 0 }, data: { label: "形狀 B", config: { kind: "shape", backgroundColor: "#B2C8F6", fontSize: 20 } } },
  { id: "c", type: "stickyNote", position: { x: 0, y: 300 }, width: 160, height: 160, style: { width: 160, height: 160 },
    data: { label: "範本形狀", templateGeometry: { width: 160, height: 160 }, config: { kind: "shape" } } },
];
const delay = (ms = 70) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw Error(message); }
async function until(test: () => unknown, message: string) {
  for (let i = 0; i < 100; i++) { if (test()) return; await delay(); }
  throw Error(message);
}
function query<T extends Element = HTMLElement>(selector: string) {
  const value = document.querySelector<T>(selector); check(value, `Missing ${selector}`); return value;
}
const panel = () => query<HTMLElement>('.annotation-panel');
const controls = () => query<HTMLFieldSetElement>('.annotation-edit-controls');
const color = (value: string) => query<HTMLButtonElement>(`.annotation-panel [aria-label="填滿顏色"] button[aria-label="${value}"]`);
async function select(nodeId: string) {
  query(`[data-id="${nodeId}"] .sticky-note-text`).dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await until(() => document.querySelector(`.react-flow__node.selected[data-id="${nodeId}"]`) && !controls().disabled, `Cannot select ${nodeId}`);
  await delay();
}
async function blank() {
  const pane = query<HTMLElement>('.react-flow__pane');
  const capture = pane.setPointerCapture, release = pane.releasePointerCapture;
  // Synthetic PointerEvents do not register native pointer capture; retain all other pane behavior.
  pane.setPointerCapture = () => {}; pane.releasePointerCapture = () => {};
  const rect = pane.getBoundingClientRect();
  const options = { bubbles: true, cancelable: true, button: 0, isPrimary: true, pointerId: 1, pointerType: 'mouse', clientX: rect.x + 8, clientY: rect.y + 8 };
  pane.dispatchEvent(new PointerEvent('pointerdown', { ...options, buttons: 1 }));
  pane.dispatchEvent(new PointerEvent('pointerup', { ...options, buttons: 0 }));
  pane.setPointerCapture = capture; pane.releasePointerCapture = release;
  await delay();
}
async function snapshot() { await delay(650); const saved = await readLocalDocument(id); check(saved, 'No saved board'); return saved; }
function inputValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
async function run() {
  window.fetch = async () => Response.json({}, { status: 404 });
  await createLocalBoard({ id, name: '側欄測試', owner: 'self', ownerName: '測試', storage: 'local', createdAt: Date.now() }, { id, nodes, edges: [] });
  createRoot(document.getElementById('root')!).render(<MemoryRouter><WorkflowEditor workflowId={id} /></MemoryRouter>);
  await until(() => document.querySelectorAll('.react-flow__node').length === 3, 'Editor not ready');
  await delay(300);
  await select('a');
  color('#F3A8AC').click(); await delay();
  query<HTMLButtonElement>('[aria-label="編輯填滿顏色"]').click(); await delay();
  check(document.querySelector('[aria-label="HEX 色碼"]'), 'Color editor not opened');
  await blank();
  await until(() => document.querySelector('.annotation-selection-hint'), 'Missing no-selection hint');
  check(panel().textContent?.includes('請先選取形狀以編輯') && controls().disabled, 'Retained panel not disabled');
  check(!document.querySelector('.annotation-drawer.closing') && !document.querySelector('.annotation-drawer[inert]'), 'Deselect closed or hid panel');
  check(!document.querySelector('.react-flow__node.selected'), 'Blank did not deselect');
  const before = await snapshot();
  color('#F5DF73').click();
  const font = query<HTMLInputElement>('.annotation-panel [aria-label="字級"]');
  check(font.matches(':disabled'), 'Font input remains enabled');
  inputValue(font, '80'); font.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  const after = await snapshot();
  check(JSON.stringify(before) === JSON.stringify(after), 'Disabled panel changed former selection');

  await select('b');
  check(color('#B2C8F6').getAttribute('aria-pressed') === 'true' && query<HTMLInputElement>('[aria-label="字級"]').value === '20', 'New selection did not load its settings');
  color('#AADBC8').click(); await delay();
  await select('a');
  check(color('#F3A8AC').getAttribute('aria-pressed') === 'true', 'Changing B modified A');

  await select('c');
  check(!query<HTMLFieldSetElement>('.template-object-size').disabled, 'Selected template dimensions disabled');
  await blank();
  check(query<HTMLFieldSetElement>('.template-object-size').disabled, 'Unselected template dimensions remain editable');
  const size = query<HTMLInputElement>('.template-object-size input');
  inputValue(size, '400'); size.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  check((await snapshot()).nodes.find(node => node.id === 'c')?.data.templateGeometry?.width === 160, 'Disabled size input modified template');

  await select('a');
  query('.editor-wrap').dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
  await until(() => !document.querySelector('[data-id="a"]'), 'Delete failed');
  check(controls().disabled && document.querySelector('.annotation-selection-hint'), 'Deleting selection left editor active');
  query<HTMLButtonElement>('.editor-dock [aria-label="圖形"]').click(); await delay();
  check(!controls().disabled, 'Draft mode incorrectly disabled');
  color('#97E1EE').click(); await delay();
  await blank();
  await until(() => document.querySelectorAll('.react-flow__node').length === 3, 'Draft did not create shape');
  const saved = await snapshot();
  check(saved.nodes.find(node => !['b', 'c'].includes(node.id))?.data.config?.backgroundColor === '#97E1EE', 'Draft style was not applied');
  check(saved.nodes.find(node => node.id === 'b')?.data.config?.backgroundColor === '#AADBC8', 'Draft changed existing shape');
  await blank();
  check(controls().disabled, 'New shape deselection did not disable panel');
  query<HTMLButtonElement>('.annotation-panel [aria-label="返回畫布"]').click();
  await until(() => !document.querySelector('.annotation-drawer'), 'Explicit close no longer closes panel');
  document.getElementById('result')!.textContent = JSON.stringify({ passed: true, retainedDisabledPanel: true,
    noStaleEdits: true, selectionSwitch: true, disabledTemplateSize: true, deleteSelection: true, draftMode: true, explicitClose: true });
}
run().catch(error => { document.getElementById('result')!.textContent = JSON.stringify({ passed: false, error: String(error), stack: error.stack }); });
