import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { MemoryRouter, Route, Routes } from 'react-router';
import BoardCards from '../../src/components/ui/BoardCards';
import { FloatingMenuProvider } from '../../src/components/ui/FloatingMenu';
import TeamProjectsPage from '../../src/pages/TeamProjectsPage';
import TeamsPage from '../../src/pages/TeamsPage';
import ProjectEditPage from '../../src/pages/ProjectEditPage';
import { refreshTeamData } from '../../src/features/teams/teamStore';
import { EditorHeaderActions } from '../../src/features/workflow/components/EditorChrome';
import BoardSharingDialog from '../../src/features/workflow/components/BoardSharingDialog';
import { metadataChanged } from '../../src/features/workflow/api/metadataEvents';
import { normalizeServerBoard } from '../../src/features/workflow/boardState';
import { updatePreferences } from '../../src/features/preferences/preferences';
import '../../src/styles/global.css';
import '../../src/styles/workspacePages.css';

const root = createRoot(document.getElementById('root')!);
const output = document.getElementById('result')!;
const screenshot = location.hash.slice(1);
const accountId = 'test-account';
const teams = Array.from({ length: 103 }, (_, index) => ({
  id: `t${index}`, name: `團隊 ${index}`, owner: '測試會員', ownerUserId: accountId, members: [], canManage: true,
}));
const projects = Array.from({ length: 102 }, (_, index) => ({
  id: `p${index}`, teamId: 't101', name: index === 101 ? `最後專案 ${'長名稱'.repeat(40)}` : `專案 ${index}`,
  canManage: true, canCreateBoard: true, canDelete: index === 100, createdAt: index,
}));
projects.push({ id: 'same-name', teamId: 't100', name: '專案 0', canManage: true, canCreateBoard: true, canDelete: false, createdAt: 0 });
// Only teams with at least one writable project are valid move destinations.
for (const team of teams.filter(t => t.id !== 't100' && t.id !== 't101')) {
  projects.push({ id: 'project-' + team.id, teamId: team.id, name: '其他專案', canManage: false,
    canCreateBoard: team.id !== 't0', canDelete: false, createdAt: 0 });
}
const board = normalizeServerBoard({ id: 'test-board', name: '測試白板', ownerName: '測試會員', canMove: true, canDelete: true });
const projectUpdates: Record<string, unknown>[] = [];
const previews: Array<{ target: Record<string, string>; respond: (token: string, status?: number, details?: object) => void }> = [];
const moves: Record<string, string>[] = [];
let invite: Record<string, string> | undefined;
let inviteExpiry: string | null = null;
let inviteWrites = 0;
let pendingCheck: AbortSignal | null | undefined;
let failReload = false;
let clipboard = '';
let checks = 0;
const teamOffers = [
  { id: 'review', teamName: '受影響的邀請', role: '檢視者', status: 'pending', joinImpact: 'project,board,removed,lostShare' },
  { id: 'plain', teamName: '一般邀請', role: '編輯者', status: 'pending', joinImpact: '' },
];
const joinReviews: string[] = [];

localStorage.setItem('overdrive:registered-account-id', accountId);
Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (value: string) => { clipboard = value; } } });
window.fetch = async (input, options) => {
  const pathname = new URL(String(input), location.href).pathname;
  const body = options?.body ? JSON.parse(String(options.body)) : {};
  if (pathname.endsWith('/api/auth/board-session')) return Response.json({ kind: 'member', principalId: accountId, canCreateServer: true, devAvailable: false, personal: true });
  if (pathname.endsWith('/api/teams')) return Response.json({ accountId, teams });
  if (pathname.endsWith('/api/projects')) return Response.json({ accountId, projects });
  if (pathname.endsWith('/api/projects/p99') && options?.method === 'PATCH') {
    projectUpdates.push(body);
    return Response.json({ ok: true });
  }
  if (pathname.endsWith('/api/team-invitations')) return Response.json({ accountId, invitations: teamOffers });
  if (pathname.endsWith('/api/project-invitations')) return Response.json({ accountId, invitations: teamOffers.some(i => i.id === 'review')
    ? [{ id: 'child', projectName: '待接受的子專案', email: 'member@example.test', status: 'pending', role: '檢視者' }] : [] });
  if (pathname.includes('/api/team-invitations/') && pathname.endsWith('/accept')) {
    const index = teamOffers.findIndex(i => pathname.endsWith('/' + i.id + '/accept'));
    if (index < 0) return Response.json({}, { status: 404 });
    teamOffers.splice(index, 1);
    joinReviews.push(body.expectedJoinImpact);
    return Response.json({ ok: true });
  }
  if (pathname.endsWith('/ownership/preview')) return new Promise(resolve => {
    previews.push({ target: body, respond: (token, status = 200, details = {}) => resolve(Response.json(status === 200
      ? { token, target: body, canMove: true, conflicts: [], notice: '移動檢查完畢', ...details }
      : { error: '沒有目標白板建立權限。' }, { status })) });
  });
  if (pathname.endsWith('/ownership')) {
    moves.push(body);
    return moves.length === 1 ? Response.json({ error: '歸屬已變更，請重新檢查。' }, { status: 409 }) : Response.json({ ok: true });
  }
  if (pathname.endsWith('/api/boards')) return Response.json({ accountId, boards: [] });
  if (pathname.includes('/denied-board/sharing')) return Response.json({ error: '沒有分享管理權限。' }, { status: 403 });
  if (pathname.endsWith('/email-registration')) {
    if (body.email === 'waiting@example.test') {
      pendingCheck = options?.signal;
      return new Promise<Response>((_, reject) => pendingCheck?.addEventListener('abort', () => reject(new TypeError('aborted'))));
    }
    if (body.email === 'offline@example.test') throw new TypeError('offline');
    return Response.json({ accountId, registered: body.email === 'member@example.test' });
  }
  if (pathname.endsWith('/sharing') && failReload) return Response.json({}, { status: 503 });
  if (pathname.endsWith('/sharing') && screenshot === 'sharing-restrictions') {
    if (options?.method === 'PUT') output.textContent = 'Unexpected permission change';
    return Response.json({
      accountId, teamId: 't0', version: 'initial', accessMode: '僅限指定成員', allowedMemberIds: [accountId],
      memberPermissions: [], staleRules: [], requests: [], guests: [],
      members: [
        { userId: 'owner', email: 'owner@example.test', currentRole: 'owner', role: '擁有者' },
        { userId: accountId, email: 'self@example.test', currentRole: 'editor', role: '編輯者' },
        { userId: 'viewer', email: 'viewer@example.test', currentRole: null, role: '檢視者' },
      ],
    });
  }
  if (pathname.endsWith('/sharing')) return Response.json({
    accountId, teamId: null, accessMode: '僅限指定成員', allowedMemberIds: [], memberPermissions: [],
    staleRules: [], members: [], requests: [], guests: invite ? [{ id: 'invitation', ...invite, status: '待接受', expiresAt: inviteExpiry }] : [],
  });
  if (pathname.endsWith('/guests') && options?.method === 'POST') {
    if (++inviteWrites === 1) return Response.json({ error: 'Internal diagnostic' }, { status: 503 });
    invite = body;
    failReload = true;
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
  flushSync(() => root.render(<MemoryRouter key={path} initialEntries={[path]}><FloatingMenuProvider>{children}</FloatingMenuProvider></MemoryRouter>));
}
const searches = () => [...document.querySelectorAll<HTMLInputElement>('input[type="search"]')];
const moveButton = () => [...document.querySelectorAll<HTMLButtonElement>('dialog button[type="submit"]')][0];

async function run() {
  if (screenshot === 'sharing-restrictions') {
    mount(<BoardSharingDialog boardId={board.id} onClose={() => root.unmount()} />);
    return;
  }
  const projectBoard = normalizeServerBoard({
    id: 'project-card', name: '專案白板', teamName: '設計團隊', projectName: '夏季企劃', isFavorite: true,
    accessRole: 'editor', canDelete: false,
  });
  mount(<BoardCards boards={[board, projectBoard]} allowOwnership />);
  const [card, projectCard] = document.querySelectorAll<HTMLElement>('.board-card');
  const link = card.querySelector('h3 a');
  assert(link?.textContent === board.name && link.getAttribute('href') === '/workflows/test-board', 'Board name and route');
  assert(!card.querySelector('.board-card-text small, .visibility-badge'), 'No affiliation or placeholder on a personal board');
  assert(projectCard.querySelector('.board-card-text small')?.textContent === '設計團隊 / 夏季企劃', 'Team and project affiliation');
  assert(!/MySQL|共用白板|未設定/.test(card.textContent ?? ''), 'Do not expose storage or placeholder labels');
  assert(card.querySelector('img[src*="board-preview"]') && card.querySelector('button[aria-pressed="false"]:enabled'), 'Preview and favorite');
  assert(projectCard.querySelector('button[aria-pressed="true"]:enabled'), 'Favorited project board');
  if (screenshot === 'card') return finish();
  await click('「專案白板」的更多選項');
  await until(() => document.querySelector('[role="menu"]'), 'Board editor menu');
  assert(!button('刪除白板'), 'Editing a board does not grant deletion');
  await click('「測試白板」的更多選項');
  await click('刪除白板');
  await until(() => document.querySelector('dialog'), 'Board owner delete confirmation');
  mount(<BoardCards boards={[{ ...board, canDelete: false }, projectBoard]} allowOwnership />);
  assert(!document.querySelector('dialog'), 'Revocation closes an open board delete confirmation');
  mount(<BoardCards boards={[board, projectBoard]} allowOwnership />);
  assert(!document.querySelector('dialog'), 'Restoring access does not reopen a prior confirmation');
  await click('「測試白板」的更多選項');
  await click('移動白板');
  await until(() => document.querySelectorAll('.ownership-options button').length === 102, 'Missing full team list');
  input(searches()[0], '101');
  await until(() => document.querySelectorAll('.ownership-options button').length === 1, 'Team search');
  document.querySelector<HTMLButtonElement>('.ownership-options button')!.click();
  const projectButtons = () => document.querySelectorAll<HTMLButtonElement>('.ownership-columns section:nth-child(2) button');
  await until(() => projectButtons().length === 102, 'Missing full project list');
  assert(moveButton().disabled && !button('直接放入團隊'), 'A project must be chosen before moving into a team');
  await click('專案 0');
  await until(() => previews[0]?.target.projectId === 'p0', 'Missing first project preview');
  input(searches()[1], '最後專案');
  await until(() => projectButtons().length === 1, 'Project search');
  projectButtons()[0].click();
  await until(() => previews[1], 'Missing automatic project preview');
  assert(moveButton().disabled && previews[1].target.projectId === 'p101', 'Confirmation disabled while checking selected ID');
  previews[1].respond('current');
  await until(() => !moveButton().disabled, 'Latest preview did not unlock move');
  const summary = () => document.querySelector('.ownership-summary[aria-live]')?.textContent ?? '';
  assert(summary().includes('新專案的成員') && !/權限檢查通過|移動檢查完畢/.test(summary()), 'Move explains who will have access');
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
  input(searches()[0], '團隊 0');
  await until(() => document.querySelector('dialog')?.textContent?.includes('找不到符合搜尋的團隊'), 'Exclude teams without writable projects');
  await click('移至未分類');
  await until(() => document.querySelector('dialog')?.textContent?.includes('白板已位於此位置'), 'Already personal');
  assert(moveButton().disabled && previews.length === 4, 'No redundant move or check for the same destination');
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

  mount(<BoardCards boards={[{ ...projectBoard, projectId: 'existing', canMove: true }]} allowOwnership />, '/existing');
  await click('「專案白板」的更多選項');
  await click('移動白板');
  await until(() => document.querySelector('.ownership-options button'), 'Destinations for existing project board');
  await click('移至未分類');
  (await until(() => previews[6], 'Personal preview')).respond('personal', 200, { automation: 'scheduleTrigger' });
  await until(() => summary().includes('個人空間') && summary().includes('排程會停止'), 'Personal move and schedule consequences');
  await click('移至未分類');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert(!moveButton().disabled && previews.length === 7, 'Selecting the current destination again keeps the preview');
  await selectTeam('101');
  await click('專案 0');
  (await until(() => previews[7], 'Project transfer preview')).respond('next', 200, { automation: 'webhookTrigger' });
  await until(() => summary().includes('原本的成員') && summary().includes('Webhook'), 'Cross-project and webhook consequences');
  await click('專案 1');
  (await until(() => previews[8], 'Conflicting preview')).respond('conflict', 200, {
    canMove: false, conflicts: [{ email: 'bob@example.test', code: 'MEMBER_REMOVED', reason: 'Legacy text' }],
  });
  await until(() => summary().includes('bob@example.test') && summary().includes('已從新專案移除'), 'Explain which member is affected');
  assert(moveButton().disabled && !summary().includes('Legacy text'), 'Conflict blocks move and uses localized text');
  updatePreferences({ language: 'en' });
  await until(() => summary().includes('removed from the destination project'), 'English conflict reason');
  await click('專案 2');
  (await until(() => previews[9], 'Restricted preview')).respond('restricted', 200, { restricted: true });
  await until(() => summary().includes('remain restricted') && !moveButton().disabled, 'Restricted boards keep their access limits');
  await click('Cancel');
  updatePreferences({ language: 'zh-TW' });
  await until(() => !document.querySelector('dialog'), 'Close move dialog');

  mount(<Routes><Route path="/:teamId" element={<TeamProjectsPage />} /></Routes>, '/t101');
  const projectMenus = await until(() => {
    const items = [...document.querySelectorAll<HTMLButtonElement>('.team-row-actions > button')];
    return items.length > 1 && items;
  }, 'Missing project menus');
  const [first, second] = projectMenus;
  first.click();
  await until(() => first.getAttribute('aria-expanded') === 'true', 'Open project menu');
  assert(!button('刪除專案') && button('專案編輯'), 'Project editor may edit but cannot delete');
  first.click();
  await until(() => first.getAttribute('aria-expanded') === 'false', 'Toggle project menu');
  first.click();
  await until(() => document.querySelector('[role="menu"]'), 'Open before switching');
  second.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  second.click();
  await until(() => second.getAttribute('aria-expanded') === 'true', 'Switch project menu');
  assert(first.getAttribute('aria-expanded') === 'false', 'Only one active project menu');
  if (screenshot === 'menu') return finish();
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  await until(() => !document.querySelector('[role="menu"]'), 'Outside closes project menu');
  second.click();
  await until(() => document.querySelector('[role="menu"]'), 'Open before Escape');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await until(() => !document.querySelector('[role="menu"]'), 'Escape closes project menu');
  assert(document.activeElement === second, 'Escape returns trigger focus');
  second.click();
  await click('刪除專案');
  await until(() => document.querySelector('dialog')?.textContent?.includes('刪除專案'), 'Original delete confirmation');
  assert(!document.querySelector('[role="menu"]'), 'Menu action closes menu');
  projects[100].canDelete = false;
  await refreshTeamData(true);
  await until(() => !document.querySelector('dialog'), 'Revocation closes the project delete confirmation');

  mount(<TeamsPage />, '/teams');
  await until(() => document.body.textContent?.includes('待接受的子專案') && document.body.textContent.includes('受影響的邀請'), 'Separate team and project invitations');
  await click('接受');
  const review = await until(() => document.querySelector('dialog')?.textContent, 'Review access loss before joining');
  assert(review.includes('無法開啟') && review.includes('專案和白板邀請會取消') && review.includes('不會自動恢復'), 'Review cancellations, lost shares and retained removals');
  await click('取消');
  await until(() => !document.querySelector('dialog'), 'Dismiss team join review');
  assert(!joinReviews.length, 'Cancelling the review preserves both offers');
  await click('接受');
  await click('仍要加入');
  await until(() => !document.body.textContent?.includes('待接受的子專案') && !document.body.textContent?.includes('受影響的邀請'), 'Refresh project inbox after team acceptance');
  assert(joinReviews[0] === 'project,board,removed,lostShare', 'Acceptance binds the reviewed consequences');
  await click('接受');
  await until(() => !document.body.textContent?.includes('一般邀請'), 'An unaffected team invite still takes one click');
  assert(joinReviews[1] === '' && !document.querySelector('dialog'), 'No extra prompt for an unaffected invite');
  const teamDisclosure = await until(() => Array.from(document.querySelectorAll<HTMLButtonElement>('.team-disclosure'))
    .find(item => item.querySelector('strong')?.textContent === '團隊 101'), 'Missing overview team');
  teamDisclosure.click();
  for (const view of ['橫式卡片', '格狀卡片']) {
    await click(view);
    const trigger = await until(() => document.querySelector<HTMLButtonElement>('.team-overview-project .team-row-actions > button'), 'Missing overview project menu');
    trigger.click();
    await until(() => trigger.getAttribute('aria-expanded') === 'true', 'Open overview project menu');
    assert(!button('刪除專案') && button('專案編輯'), 'Overview also protects the project delete action');
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await until(() => !document.querySelector('[role="menu"]'), 'Outside closes overview project menu');
    assert(trigger.getAttribute('aria-expanded') === 'false', `Project menu closed in ${view}`);
  }

  Object.assign(projects[99], { privacy: 'Private', ownerEmail: 'owner@example.test', canManageMembers: true });
  await refreshTeamData(true);
  const editPage = <Routes><Route path="/edit/:projectId" element={<ProjectEditPage />} /><Route path="*" element={<div />} /></Routes>;
  mount(editPage, '/edit/p99');
  const fieldFor = (name: string) => document.querySelector<HTMLSelectElement>(`select[name="${name}"]`);
  assert(fieldFor('teamId')?.disabled && fieldFor('ownerEmail')?.disabled && !fieldFor('privacy'), 'Editor cannot transfer ownership or change legacy access');
  input(document.querySelector<HTMLInputElement>('input[name="name"]')!, '編輯專案名稱');
  document.querySelector<HTMLFormElement>('.project-edit-form')!.requestSubmit();
  await until(() => projectUpdates[0], 'Editor can update project content');
  assert(projectUpdates[0].teamId === 't101' && projectUpdates[0].privacy === 'Private' && !('ownerEmail' in projectUpdates[0]), 'Content edits preserve project ownership and scope');
  await until(() => !document.querySelector('.project-edit-form'), 'Editor save completed');
  projects[99].canDelete = true;
  await refreshTeamData(true);
  mount(editPage, '/edit/p99/');
  assert(fieldFor('teamId')?.disabled === false && fieldFor('privacy')?.disabled === false && fieldFor('ownerEmail')?.value === 'owner@example.test', 'Owner may change project scope');
  fieldFor('privacy')!.value = 'Public';
  document.querySelector<HTMLFormElement>('.project-edit-form')!.requestSubmit();
  await until(() => document.querySelector('dialog'), 'Project scope change requires confirmation');
  projects[99].canDelete = false;
  await refreshTeamData(true);
  await until(() => !document.querySelector('dialog') && !fieldFor('privacy') && fieldFor('ownerEmail')?.disabled, 'Revocation closes confirmation and hides legacy access');
  projects[99].canDelete = true;
  await refreshTeamData(true);
  await until(() => fieldFor('ownerEmail')?.disabled === false, 'Owner may edit again');
  assert(fieldFor('privacy')?.value === 'Private' && projectUpdates.length === 1, 'Revocation discards unconfirmed scope changes');
  const ownerField = fieldFor('ownerEmail')!;
  ownerField.value = '';
  ownerField.dispatchEvent(new Event('change', { bubbles: true }));
  document.querySelector<HTMLFormElement>('.project-edit-form')!.requestSubmit();
  await until(() => projectUpdates[1], 'Owner may explicitly restore team ownership');
  assert(projectUpdates[1].ownerEmail === '', 'Returning ownership to the team sends an explicit empty owner');
  await until(() => !document.querySelector('.project-edit-form'), 'Owner save completed');

  const editorProps = { connected: true, ready: true, collaborators: [], connectionStatus: 'connected' as const,
    connectionError: '', roomId: 'test-room', boardName: board.name };
  mount(<EditorHeaderActions {...editorProps} boardId="denied-board" canManageSharing />, '/sharing-denied');
  await new Promise(resolve => setTimeout(resolve, 80));
  assert(!button('分享'), 'Sharing API refusal hides management entry');
  mount(<EditorHeaderActions {...editorProps} boardId={board.id} canManageSharing />, '/sharing');
  await click('分享');
  await click('邀請會員');
  const email = await until(() => document.querySelector<HTMLInputElement>('.share-invite input'), 'Personal board invite');
  assert(document.querySelector('dialog')?.textContent?.includes(board.name), 'Sharing displays board name');
  assert(document.querySelectorAll('select option').length === 7, 'Two roles and five invite durations');
  input(email, 'member@example.test');
  await until(() => document.getElementById('board-invite-status')?.textContent === '此 Email 已註冊。', 'Registration confirmed');
  await click('發送邀請');
  await until(() => document.querySelector('.share-feedback[role=alert]')?.textContent?.includes('發送邀請失敗'), 'Send failure');
  assert(!document.body.textContent?.includes('Internal diagnostic'), 'Service internals are not shown');
  assert(email.value === 'member@example.test', 'Send failure preserves input');
  await click('發送邀請');
  await until(() => document.querySelector('.share-feedback[role=status]')?.textContent === '已發送邀請', 'Confirmed send remains successful if refresh fails');
  failReload = false;
  await click('重新載入分享設定');
  await click('待接受邀請 · 1');
  await until(() => document.querySelector('.share-row')?.textContent?.includes('member@example.test'), 'Pending invite displayed');
  assert(inviteWrites === 2, 'Reload must not resubmit the invitation');
  assert(invite?.duration === '7d' && invite?.expectedAccountId === accountId, 'Invite uses existing account and seven-day deadline');
  assert(document.querySelector('.share-person img.user-avatar'), 'Share rows use the member avatar');
  inviteExpiry = new Date(Date.now() + 400).toISOString();
  window.dispatchEvent(new Event(metadataChanged));
  await until(() => button('待接受邀請 · 0') && !document.querySelector('.share-row'), 'An open invite list drops an expired invitation');
  await click('複製白板連結');
  await until(() => clipboard.endsWith('/workflows/test-board'), 'Copy uses canonical board URL');
  const status = () => document.getElementById('board-invite-status')?.textContent;
  if (!document.querySelector('.share-invite')) await click('邀請會員');
  updatePreferences({ language: 'en' });
  await until(() => button('Send invitation'), 'English invite form');
  const field = document.querySelector<HTMLInputElement>('.share-invite input')!;
  input(field, 'unknown@example.test');
  await until(() => status()?.includes('not registered'), 'Unregistered address');
  assert(button('Send invitation')?.disabled === false, 'Unknown email still allows feedback');
  await click('Send invitation');
  assert(inviteWrites === 2 && status()?.includes('not registered'), 'Unknown email cannot be invited');
  input(field, 'member@example.test');
  await until(() => status() === 'This email is registered.', 'Registered address');
  input(field, 'offline@example.test');
  await until(() => button('Check again'), 'Registration retry after network failure');
  await click('Send invitation');
  assert(status()?.includes('Unable to check') && inviteWrites === 2, 'Network failure blocks sending');
  input(field, 'waiting@example.test');
  await until(() => pendingCheck, 'Registration in progress');
  await click('Close');
  await until(() => pendingCheck?.aborted, 'Closing aborts the in-flight request');
  assert(inviteWrites === 2, 'Address changes never send invitations');
  finish();
}
function finish() {
  output.textContent = JSON.stringify({ passed: true, checks });
}
void run().catch(error => { output.textContent = JSON.stringify({ passed: false, error: String(error), checks }); });
