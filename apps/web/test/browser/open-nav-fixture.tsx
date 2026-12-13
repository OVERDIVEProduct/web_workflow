import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import AppLayout from "../../src/components/layout/AppLayout";
import "../../src/styles/global.css";
import "../../src/features/workflow/components/editorChrome.css";

// Measure final layout without animation timing in headless virtual time.
const style = document.createElement('style');
style.textContent = '.sidebar { transition: none !important; }';
document.head.append(style);

let navigate = (_: string) => {};
function Navigation() { navigate = useNavigate(); return <span>頁面內容</span>; }
createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={['/dashboard']}>
  <Routes><Route element={<AppLayout />}><Route path="*" element={<Navigation />} /></Route></Routes>
</MemoryRouter>);
const wait = (ms = 80) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string) { if (!value) throw new Error(message); }
async function run() {
  for (let attempt = 0; attempt < 60 && !document.querySelector('.open-nav'); attempt++) await wait();
  const compact = window.matchMedia('(max-width: 650px)').matches;
  check(document.querySelector('.open-nav')!.getAttribute('aria-expanded') === String(!compact), 'Incorrect initial responsive state');
  const routes = ['/dashboard', '/workflows', '/teams', '/projects/test/boards', '/projects/test/members',
    '/projects/test/edit', '/settings', '/profile', '/workflows/test'];
  for (const route of routes) {
    navigate(route);
    await wait();
    const button = document.querySelector<HTMLButtonElement>('.open-nav')!;
    check(button && document.querySelectorAll('.open-nav').length === 1, `Missing or duplicate button: ${route}`);
    const box = button.getBoundingClientRect();
    check(box.width === 24 && box.height === 24 && getComputedStyle(button).borderRadius === '0px', 'Button geometry mismatch');
    const initial = button.getAttribute('aria-expanded') === 'true';
    for (const expanded of [!initial, initial]) {
      button.click();
      await wait();
      check(button.getAttribute('aria-expanded') === String(expanded), `State did not toggle: ${route}`);
      check(button.getAttribute('aria-controls') === 'app-sidebar', 'Missing sidebar association');
      const sidebar = document.getElementById('app-sidebar')!;
      if (route === '/workflows/test') {
        const main = document.querySelector('.main-area')!.getBoundingClientRect();
        check(Math.abs(main.left - sidebar.getBoundingClientRect().right) < 1, 'Whiteboard has a gap beside sidebar');
      }
      check(sidebar.getBoundingClientRect().width === (expanded ? 200 : 76), `Wrong sidebar width: ${route}`);
      check((getComputedStyle(sidebar.querySelector('.nav-item > span')!).display !== 'none') === expanded, `Navigation labels mismatch: ${route}`);
    }
  }
  return { passed: true, pages: routes.length, compact, expandCollapse: true, accessibleState: true };
}
run().then(result => { document.getElementById('result')!.textContent = JSON.stringify(result); })
  .catch(error => { document.getElementById('result')!.textContent = JSON.stringify({ passed: false, error: String(error) }); });
