import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { MemoryRouter, Route, Routes } from 'react-router';
import BoardCards from '../../src/components/ui/BoardCards';
import { FloatingMenuProvider } from '../../src/components/ui/FloatingMenu';
import TeamProjectsPage from '../../src/pages/TeamProjectsPage';
import TeamsPage from '../../src/pages/TeamsPage';
import { EditorHeaderActions } from '../../src/features/workflow/components/EditorChrome';
import { normalizeServerBoard } from '../../src/features/workflow/boardState';
import '../../src/styles/global.css';
import '../../src/styles/workspacePages.css';

const root = createRoot(document.getElementById('root')!);
const output = document.getElementById('result')!;
const screenshot = location.hash.slice(1);
const accountId = 'test-account';
const teams = Array.from({ length: 102 }, (_, index) => ({
  id: `t${index}`, name: `團隊 ${index}`, owner: '測試會員', ownerUserId: accountId, members: [], canManage: true,
}));
const projects = Array.from({ length: 102 }, (_, index) => ({
  id: `p${index}`, teamId: 't101', name: index === 101 ? `最後專案 ${'長名稱'.repeat(40)}` : `專案 ${index}`,
  canManage: true, canCreateBoard: true, createdAt: index,
}));
projects.push({ id: 'same-name', teamId: 't100', name: '專案 0', canManage: true, canCreateBoard: true, createdAt: 0 });
const board = normalizeServerBoard({ id: 'test-board', name: '測試白板', ownerName: '測試會員', canMove: true });
const previews: Array<{ target: Record<string, string>; respond: (token: string, status?: number) => void }> = [];
const moves: Record<string, string>[] = [];
let invite: Record<string, string> | undefined;
let clipboard = '';
let checks = 0;

localStorage.setItem('overdrive:registered-account-id', accountId);
Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (value: string) => { clipboard = value; } } });
window.fetch = async (input, options) => {
  const pathname = new URL(String(input), location.href).pathname;
  const body = options?.body ? JSON.parse(String(options.body)) : {};
  if (pathname.endsWith('/api/auth/board-session')) return Response.json({ kind: 'member', principalId: accountId, canCreateServer: true, devAvailable: false, personal: true });
  if (pathname.endsWith('/api/teams')) return Response.json({ accountId, teams });
  if (pathname.endsWith('/api/projects')) return Response.json({ accountId, projects });
  if (pathname.endsWith('/api/team-invitations')) return Response.json({ accountId, invitations: [] });
  if (pathname.endsWith('/ownership/preview')) return new Promise(resolve => {
    previews.push({ target: body, respond: (token, status = 200) => resolve(Response.json(status === 200
      ? { token, target: body, canMove: true, conflicts: [], notice: '移動檢查完畢' }
      : { error: '沒有目標白板建立權限。' }, { status })) });
  });
  if (pathname.endsWith('/ownership')) {
    moves.push(body);
    return moves.length === 1 ? Response.json({ error: '歸屬已變更，請重新檢查。' }, { status: 409 }) : Response.json({ ok: true });
  }
  if (pathname.endsWith('/api/boards')) return Response.json({ accountId, boards: [] });
  if (pathname.includes('/denied-board/sharing')) return Response.json({ error: '沒有分享管理權限。' }, { status: 403 });
  if (pathname.endsWith('/sharing')) return Response.json({
    accountId, teamId: null, accessMode: '僅限指定成員', allowedMemberIds: [], memberPermissions: [],
    staleRules: [], members: [], guests: invite ? [{ id: 'invitation', ...invite, status: '待接受', expiresAt: null }] : [],
  });
  if (pathname.endsWith('/guests') && options?.method === 'POST') {
    invite = body;
    return Response.json({ accountId, ok: true });
  }
  throw Error(`Unexpected request: ${pathname}`);
};

const assert = (value: unknown, message: string) => {
  if (!value) throw Error(message);
  checks++;
};
async function until<T>(get: () => T, message: string): Promise<NonNullable<T>> {
  for (let index = 0; index < 100; index++) {
    const value = get();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error(message);
}
const button = (name: string) => Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
  .find(item => item.textContent?.trim() === name || item.getAttribute('aria-label') === name);
const click = async (name: string) => (await until(() => button(name), `Missing button: ${name}`)).click();
function input(field: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}
function mount(children: React.ReactNode, path = '/') {
  flushSync(() => root.render(<MemoryRouter key={path} initialEntries={[path]}>{children}</MemoryRouter>));
}
const searches = () => [...document.querySelectorAll<HTMLInputElement>('input[type="search"]')];
const moveButton = () => [...document.querySelectorAll<HTMLButtonElement>('dialog button[type="submit"]')][0];

async function run() {
  mount(<FloatingMenuProvider><BoardCards boards={[board]} allowOwnership /></FloatingMenuProvider>);
  const card = document.querySelector('.board-card')!;
  assert(card.textContent?.includes('共用白板') && !card.textContent.includes('MySQL') && !card.textContent.includes('共用白板 ·'), 'Card storage label');
  for (const value of ['開房者', '未分類白板', 'n8n', '未設定']) assert(card.textContent?.includes(value), value);
  assert(card.querySelector('img') && card.querySelector('[aria-pressed]'), 'Preserved preview and favorite');
  if (screenshot === 'card') return finish();
  await click('「測試白板」的更多選項');
  await click('移動白板');
  await until(() => document.querySelectorAll('.ownership-options button').length === 102, 'Missing full team list');
  input(searches()[0], '101');
  await until(() => document.querySelectorAll('.ownership-options button').length === 1, 'Team search');
  document.querySelector<HTMLButtonElement>('.ownership-options button')!.click();
  await until(() => document.querySelectorAll('.ownership-options button').length === 104, 'Missing full project list');
  input(searches()[1], '最後專案');
  await until(() => document.querySelectorAll('.ownership-options button').length === 3, 'Project search');
  await click('直接放入團隊');
  await until(() => previews[0], 'Missing automatic direct preview');
  document.querySelectorAll<HTMLButtonElement>('.ownership-options button')[2].click();
  await until(() => previews[1], 'Missing automatic project preview');
  assert(moveButton().disabled && previews[1].target.projectId === 'p101', 'Confirmation disabled while checking selected ID');
  previews[1].respond('current');
  await until(() => !moveButton().disabled, 'Latest preview did not unlock move');
  if (screenshot === 'move') return finish();
  previews[0].respond('stale');
  await click('確認移動');
  await until(() => button('重新檢查'), 'Stale token rejection must keep dialog open');
  assert(moves.length === 1 && moves[0].token === 'current', 'Submit current destination token');
  await click('重新檢查');
  (await until(() => previews[2], 'Missing retry')).respond('denied', 403);
  await until(() => document.querySelector('dialog')?.textContent?.includes('沒有目標白板建立權限'), 'Missing permission reason');
  assert(moveButton().disabled, 'Denied preview blocks submission');
  await click('重新檢查');
  (await until(() => previews[3], 'Missing retry after denial')).respond('fresh');
  const confirm = await until(() => !moveButton().disabled && moveButton(), 'Fresh check did not unlock move');
  confirm.click();
  confirm.click();
  await until(() => !document.querySelector('dialog'), 'Successful move did not close');
  assert(moves.length === 2 && moves[1].token === 'fresh', 'Successful retry with a single commit');

  await click('「測試白板」的更多選項');
  await click('移動白板');
  const selectTeam = async (query: string) => {
    input(searches()[0], query);
    const matchingTeam = await until(() => Array.from(document.querySelectorAll<HTMLButtonElement>('.ownership-columns section:first-child button'))
      .find(item => item.firstChild?.textContent === `團隊 ${query}`), `Missing team ${query}`);
    matchingTeam.click();
  };
  await until(() => !searches()[0]?.disabled && document.querySelector('.ownership-options button'), 'Reload teams');
  await selectTeam('0');
  await until(() => document.querySelector('dialog')?.textContent?.includes('此團隊沒有可移入的專案'), 'Empty team hint');
  assert(!button('直接放入團隊')?.disabled && moveButton().disabled, 'Projectless team offers direct placement');
  await selectTeam('100');
  await click('專案 0');
  await until(() => previews[4], 'First same-name project preview');
  await selectTeam('101');
  await until(() => document.querySelector('.ownership-options button[aria-pressed="true"]')?.textContent?.startsWith('團隊 101'), 'Team selection changes');
  assert(moveButton().disabled && !button('專案 0')?.matches('[aria-pressed="true"]'), 'Switch clears selected project');
  await click('專案 0');
  await until(() => previews[5], 'Second same-name project preview');
  assert(previews[4].target.projectId === 'same-name' && previews[5].target.projectId === 'p0', 'Same-name projects use distinct IDs');
  await click('取消');
  await until(() => !document.querySelector('dialog'), 'Cancel closes with preview pending');
  previews[4].respond('previous-team');
  previews[5].respond('cancelled');
  assert(moves.length === 2, 'Cancel does not submit');

  mount(<Routes><Route path="/:teamId" element={<TeamProjectsPage />} /></Routes>, '/t101');
  const projectMenus = await until(() => {
    const items = [...document.querySelectorAll<HTMLButtonElement>('.team-row-actions > button')];
    return items.length > 1 && items;
  }, 'Missing project menus');
  const [first, second] = projectMenus;
  first.click();
  await until(() => first.getAttribute('aria-expanded') === 'true', 'Open project menu');
  first.click();
  await until(() => first.getAttribute('aria-expanded') === 'false', 'Toggle project menu');
  first.click();
  await until(() => document.querySelector('.team-menu'), 'Open before switching');
  second.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  second.click();
  await until(() => second.getAttribute('aria-expanded') === 'true', 'Switch project menu');
  assert(first.getAttribute('aria-expanded') === 'false', 'Only one active project menu');
  if (screenshot === 'menu') return finish();
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  await until(() => !document.querySelector('.team-menu'), 'Outside closes project menu');
  second.click();
  await until(() => document.querySelector('.team-menu'), 'Open before Escape');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await until(() => !document.querySelector('.team-menu'), 'Escape closes project menu');
  assert(document.activeElement === second, 'Escape returns trigger focus');
  second.click();
  await click('刪除專案');
  await until(() => document.querySelector('dialog')?.textContent?.includes('刪除專案'), 'Original delete confirmation');
  assert(!document.querySelector('.team-menu'), 'Menu action closes menu');

  mount(<TeamsPage />, '/teams');
  const teamDisclosure = await until(() => Array.from(document.querySelectorAll<HTMLButtonElement>('.team-disclosure'))
    .find(item => item.querySelector('strong')?.textContent === '團隊 101'), 'Missing overview team');
  teamDisclosure.click();
  for (const view of ['橫式卡片', '格狀卡片']) {
    await click(view);
    const trigger = await until(() => document.querySelector<HTMLButtonElement>('.team-overview-project .team-row-actions > button'), 'Missing overview project menu');
    trigger.click();
    await until(() => trigger.getAttribute('aria-expanded') === 'true', 'Open overview project menu');
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await until(() => !document.querySelector('.team-menu'), 'Outside closes overview project menu');
    assert(trigger.getAttribute('aria-expanded') === 'false', `Project menu closed in ${view}`);
  }

  const editorProps = { connected: true, ready: true, collaborators: [], connectionStatus: 'connected' as const,
    connectionError: '', roomId: 'test-room', boardName: board.name };
  mount(<EditorHeaderActions {...editorProps} boardId="denied-board" canManageSharing />, '/sharing-denied');
  await new Promise(resolve => setTimeout(resolve, 80));
  assert(!button('分享'), 'Sharing API refusal hides management entry');
  mount(<EditorHeaderActions {...editorProps} boardId={board.id} canManageSharing />, '/sharing');
  await click('分享');
  const email = await until(() => document.querySelector<HTMLInputElement>('input[type="email"]'), 'Personal board invite');
  assert(document.querySelector('dialog')?.textContent?.includes(board.name), 'Sharing displays board name');
  assert(document.querySelectorAll('select option').length === 7, 'Two roles and five invite durations');
  input(email, 'member@example.test');
  await click('邀請正式會員');
  await until(() => document.querySelector('dialog')?.textContent?.includes('member@example.test'), 'Pending invite displayed');
  assert(invite?.duration === '24h' && invite?.expectedAccountId === accountId, 'Invite uses existing account and deadline');
  await click('複製白板連結');
  await until(() => clipboard.endsWith('/workflows/test-board'), 'Copy uses canonical board URL');
  finish();
}
function finish() {
  output.textContent = JSON.stringify({ passed: true, checks });
}
void run().catch(error => { output.textContent = JSON.stringify({ passed: false, error: String(error), checks }); });
