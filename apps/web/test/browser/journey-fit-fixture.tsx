import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import WorkflowEditor from "../../src/features/workflow/components/WorkflowEditor";
import { createLocalBoard } from "../../src/features/workflow/boards";
import { readLocalDocument } from "../../src/features/workflow/localBoardStore";
import { boardTemplates } from "../../src/features/workflow/templates/catalog";
import "../../src/styles/global.css";
import "@xyflow/react/dist/style.css";

const wait = (ms = 80) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw Error(message); }
function query<T extends Element = HTMLElement>(selector: string) { const item = document.querySelector<T>(selector); check(item, `Missing ${selector}`); return item; }
async function until(test: () => unknown) { for (let i = 0; i < 100; i++) { if (test()) return; await wait(); } throw Error('Timed out'); }
async function run() {
  window.fetch = async () => Response.json({}, { status: 404 });
  const id = `local-journey-fit-${crypto.randomUUID()}`;
  await createLocalBoard({ id, name: '旅程圖', owner: 'self', ownerName: '測試', storage: 'local', createdAt: Date.now() },
    { id, nodes: [{ id: 'existing', type: 'stickyNote', position: { x: 9000, y: 9000 }, data: { label: '原有物件' } }], edges: [] });
  createRoot(document.getElementById('root')!).render(<MemoryRouter><WorkflowEditor workflowId={id} /></MemoryRouter>);
  await until(() => document.querySelector('.react-flow__node'));
  query<HTMLButtonElement>('.editor-dock [aria-label="範本"]').click();
  await until(() => document.querySelector('.template-card'));
  const template = boardTemplates.find(item => item.id === 'journey-map')!;
  const card = [...document.querySelectorAll<HTMLButtonElement>('.template-card')].find(item => item.querySelector('span')?.textContent === template.name)!;
  check(card, 'Journey card missing'); card.click(); await wait();
  const pane = query('.react-flow__pane'), rect = pane.getBoundingClientRect();
  pane.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
  await until(() => document.querySelectorAll('.template-annotation').length === template.nodes.length && !document.querySelector('.template-card'));
  await wait(400);
  const canvas = query('.editor-wrap').getBoundingClientRect();
  const overlays = [...document.querySelectorAll('.editor-dock, .editor-durability-status, .react-flow__minimap')].map(item => item.getBoundingClientRect());
  const bottom = Math.min(...overlays.filter(item => item.height).map(item => item.top));
  for (const item of document.querySelectorAll('.template-annotation')) {
    const box = item.getBoundingClientRect();
    check(box.left >= canvas.left + 20 && box.right <= canvas.right - 20 && box.top >= canvas.top + 20 && box.bottom <= bottom - 20,
      `Journey object outside visible canvas: ${JSON.stringify(box.toJSON())}`);
  }
  const viewport = new DOMMatrix(getComputedStyle(query('.react-flow__viewport')).transform);
  check(viewport.a < .5, 'Journey did not zoom out enough');
  await wait(700);
  const saved = await readLocalDocument(id);
  const journey = saved!.nodes.filter(item => item.id !== 'existing');
  check(journey.length === template.nodes.length && journey.filter(item => item.data.config?.kind === 'sticky').every(item => item.data.templateGeometry?.width === 290 && item.data.templateGeometry.height === 290), 'Fit changed original note geometry');
  query<HTMLButtonElement>('.react-flow__controls-zoomin').click(); await wait(300);
  check(new DOMMatrix(getComputedStyle(query('.react-flow__viewport')).transform).a > viewport.a, 'Manual zoom stopped working');
  return { passed: true, entireJourneyVisible: true, overlaysAvoided: true, originalSizesRetained: true, manualZoom: true };
}
run().then(result => { document.getElementById('result')!.textContent = JSON.stringify(result); })
  .catch(error => { document.getElementById('result')!.textContent = JSON.stringify({ passed: false, error: String(error) }); });
