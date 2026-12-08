import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import AppLayout from "../../src/components/layout/AppLayout";
import DashboardPage from "../../src/pages/DashboardPage";
import WorkflowsPage from "../../src/pages/WorkflowsPage";
import ProjectBoardsPage from "../../src/pages/ProjectBoardsPage";
import "../../src/styles/global.css";
import "../../src/features/workflow/components/editorChrome.css";

localStorage.setItem('overdrive:boards', JSON.stringify(Array.from({ length: 5 }, (_, i) => ({
  id: `alignment-${i}`, name: i === 0 ? '測試長白板名稱並檢查不同寬度下的自動換行' : `白板 ${i + 1}`,
  owner: 'self', ownerName: '我', createdAt: 100 + i, projectId: 'journey',
}))));
let navigate = (_: string) => {};
function Navigation() { navigate = useNavigate(); return null; }
createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={['/dashboard']}>
  <Navigation /><Routes><Route element={<AppLayout />}>
    <Route path="/dashboard" element={<DashboardPage />} />
    <Route path="/workflows" element={<WorkflowsPage />} />
    <Route path="/projects/:projectId/boards" element={<ProjectBoardsPage />} />
  </Route></Routes>
</MemoryRouter>);
const wait = (ms = 80) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string) { if (!value) throw new Error(message); }
function inspect() {
  const grid = document.querySelector<HTMLElement>('.board-grid')!;
  const bounds = grid.getBoundingClientRect();
  const page = document.querySelector<HTMLElement>('.page-container')!;
  const pageBounds = page.getBoundingClientRect(), style = getComputedStyle(page);
  check(Math.abs(bounds.right - (pageBounds.right - parseFloat(style.paddingRight))) < 1, 'Card area does not fill page content');
  const toggle = document.querySelector('.board-view-toggle');
  if (toggle) check(Math.abs(bounds.right - toggle.getBoundingClientRect().right) < 1, 'Cards do not align with view controls');
  const cards = [...grid.querySelectorAll<HTMLElement>('.board-card')].map(c => c.getBoundingClientRect());
  const firstRow = cards.filter(c => Math.abs(c.top - cards[0].top) < 1);
  check(Math.abs(firstRow.at(-1)!.right - bounds.right) < 1, 'First row leaves extra empty space on right');
  if (!grid.classList.contains('board-grid-list')) {
    check(cards.every(c => Math.abs(c.width - cards[0].width) < 1), 'Last row has inconsistent card widths');
  } else check(cards.every(c => Math.abs(c.right - bounds.right) < 1), 'List row does not fill content width');
  check(page.scrollWidth <= page.clientWidth + 1, 'Page overflows horizontally');
}
async function run() {
  for (let attempt = 0; attempt < 60 && !document.querySelector('.board-grid'); attempt++) await wait();
  let cases = 0;
  for (const route of ['/dashboard', '/workflows', '/projects/journey/boards']) {
    navigate(route); await wait();
    for (let sidebar = 0; sidebar < 2; sidebar++) {
      document.querySelector<HTMLButtonElement>('.open-nav')!.click(); await wait();
      const toggle = document.querySelector('.board-view-toggle');
      if (toggle) for (const label of ['格狀卡片', '橫式卡片']) {
        toggle.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click(); await wait(); inspect(); cases++;
      } else { inspect(); cases++; }
    }
  }
  return { passed: true, viewport: window.innerWidth, pages: 3, cases, alignedRightEdges: true, consistentLastRow: true };
}
run().then(result => { document.getElementById('result')!.textContent = JSON.stringify(result); })
  .catch(error => { document.getElementById('result')!.textContent = JSON.stringify({ passed: false, error: String(error) }); });
