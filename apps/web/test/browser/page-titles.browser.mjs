import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const server = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const page = await browser.newPage();
  await page.routeWebSocket(/\/(?:collab|demo-collab)(?:\/|\?|$)|\/api\/.*(?:run-events|health\/ws)/, socket => socket.close());
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const title = async expected => {
    await page.waitForFunction(expected => document.title === expected, expected, { timeout: 10000 }).catch(async error => {
      throw new Error(`${error.message}; expected ${expected}; got ${await page.title()}; page errors: ${errors.join('; ')}`);
    });
    assert.equal(await page.locator('head title').count(), 1);
  };
  await page.goto(`${origin}/test/browser/page-titles.html`);
  await page.waitForFunction(() => window.titleTest);
  const routes = [
    ['/', 'OVERDRIVE｜團隊協作白板與視覺化工作流', 'OVERDRIVE｜Collaborative Whiteboards & Visual Workflows'],
    ['/contact', '聯絡我們', 'Contact Us'], ['/register', '註冊', 'Sign Up'], ['/login', '登入', 'Sign In'],
    ['/forgot-password', '忘記密碼', 'Forgot Password'], ['/reset-password', '重設密碼', 'Reset Password'],
    ['/dashboard', '總覽', 'Overview'], ['/teams', '團隊', 'Teams'],
    ['/teams/a/projects', '專案', 'Projects'], ['/teams/a/members', '成員', 'Members'],
    ['/projects/a/boards', '白板', 'Boards'], ['/projects/a/members', '成員', 'Members'], ['/projects/a/edit', '編輯專案', 'Edit Project'],
    ['/workflows', '白板', 'Boards'], ['/workflows/board-a', '白板', 'Boards'],
    ['/demo', '體驗白板', 'Demo Board'], ['/demo/drafts/demo-draft-a', '本機草稿', 'Local Draft'],
    ['/demo/room-a', '多人協作房間', 'Shared Room'], ['/settings', '設定', 'Settings'],
    ['/profile', '個人資料', 'Profile'], ['/orders', '訂單', 'Orders'], ['/orders/a', '訂單明細', 'Order Details'],
    ['/payment-test', '付款', 'Payment'], ['/missing', '找不到頁面', 'Page Not Found'],
  ];
  for (const [index, language] of ['zh-TW', 'en'].entries()) {
    await page.evaluate(language => window.titleTest.updatePreferences({ language }), language);
    for (const [path, ...labels] of routes) {
      await page.evaluate(path => window.titleTest.navigate(path), path);
      await title(labels[index] + (path === '/' ? '' : '｜OVERDRIVE'));
    }
  }
  for (const [key, zh, en, nameOnly] of [
    ['pageTitleProjects', '專案', 'Projects', false], ['pageTitleMembers', '成員', 'Members', false],
    ['pageTitleBoards', '白板', 'Boards', false], ['pageTitleProjectEdit', '編輯專案', 'Edit Project', false],
    ['pageTitleBoards', '', '', true], ['pageTitleLocalDraft', '本機草稿', 'Local Draft', false],
  ]) {
    await page.evaluate(({ key, nameOnly }) => window.titleTest.setOverride({ key, name: '設計 <Board> & Team', nameOnly }), { key, nameOnly });
    await title(`設計 <Board> & Team${en ? ` · ${en}` : ''}｜OVERDRIVE`);
    await page.evaluate(() => window.titleTest.updatePreferences({ language: 'zh-TW' }));
    await title(`設計 <Board> & Team${zh ? ` · ${zh}` : ''}｜OVERDRIVE`);
    await page.evaluate(({ key, nameOnly }) => window.titleTest.setOverride({ key, name: '新名稱', nameOnly }), { key, nameOnly });
    await title(`新名稱${zh ? ` · ${zh}` : ''}｜OVERDRIVE`);
    await page.evaluate(() => window.titleTest.setOverride(undefined));
    await title('找不到頁面｜OVERDRIVE');
    await page.evaluate(() => window.titleTest.updatePreferences({ language: 'en' }));
  }
  await page.evaluate(() => window.titleTest.setOverride({ key: 'pageTitleBoards', name: 'Previous board', nameOnly: true }));
  await title('Previous board｜OVERDRIVE');
  // The page component may remain mounted during navigation. Old overrides must be scoped to their URL.
  await page.evaluate(() => window.titleTest.navigate('/contact'));
  await page.evaluate(() => window.titleTest.setOverride(undefined));
  await title('Contact Us｜OVERDRIVE');

  // Exercise the real application, including persisted language and a guarded resource 404.
  await page.route(/^https?:\/\/[^/]+\/(?:backend\/)?api\//, route => route.fulfill({ status: 401, json: {} }));
  await page.goto(`${origin}/contact`);
  await title('Contact Us｜OVERDRIVE');
  await page.reload();
  await title('Contact Us｜OVERDRIVE');
  await page.route('**/api/boards/missing/access', route => route.fulfill({ status: 404, json: {} }));
  await page.goto(`${origin}/workflows/missing`);
  await page.locator('.not-found-page').waitFor();
  await title('Page Not Found｜OVERDRIVE');

  let teamName = 'Team Alpha', projectName = 'Project Alpha', boardName = 'Board Alpha';
  const account = { id: 'title-member', email: 'title@example.test', displayName: 'Title Member' };
  const team = () => ({ id: 'team-title', name: teamName, owner: account.email, ownerEmail: account.email, createdAt: 0,
    canManage: true, canDelete: true, accessRole: '擁有者', members: [{ userId: account.id, email: account.email, name: account.displayName, role: '擁有者' }] });
  const project = () => ({ id: 'project-title', teamId: 'team-title', name: projectName, description: '', createdAt: 0, priority: null,
    canManage: true, canManageMembers: true, canDelete: true, accessRole: '擁有者' });
  const board = () => ({ id: 'board-title', name: boardName, accessRole: 'owner', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' });
  await page.route(/^https?:\/\/[^/]+\/(?:backend\/)?api\//, route => {
    const endpoint = new URL(route.request().url()).pathname.replace(/^\/backend/, '');
    let json = { accountId: account.id, invitations: [], items: [] };
    if (endpoint === '/api/account/session') json = account;
    else if (endpoint === '/api/auth/board-session') json = { kind: 'member', principalId: account.id, personal: true, canCreateServer: true, devAvailable: false };
    else if (endpoint === '/api/teams') json = { accountId: account.id, teams: [team()] };
    else if (endpoint === '/api/projects') json = { accountId: account.id, projects: [project()] };
    else if (endpoint === '/api/teams/team-title') json = { accountId: account.id, team: team() };
    else if (endpoint === '/api/projects/project-title') json = { accountId: account.id, project: project() };
    else if (endpoint === '/api/boards') json = { boards: [board()] };
    else if (endpoint === '/api/boards/board-title') json = { board: board(), graph: { nodes: [], edges: [] }, moduleRevisions: { canvas: 0, workflow: 0 } };
    else if (endpoint === '/api/boards/board-title/access') json = { accessRole: 'owner', projectId: null };
    return route.fulfill({ json });
  });
  for (const [path, entity, suffix, zhSuffix] of [
    ['/teams/team-title/projects', 'team', ' · Projects', ' · 專案'], ['/teams/team-title/members', 'team', ' · Members', ' · 成員'],
    ['/projects/project-title/boards', 'project', ' · Boards', ' · 白板'], ['/projects/project-title/members', 'project', ' · Members', ' · 成員'],
    ['/projects/project-title/edit', 'project', ' · Edit Project', ' · 編輯專案'], ['/workflows/board-title', 'board', '', ''],
  ]) {
    teamName = 'Team Alpha'; projectName = 'Project Alpha'; boardName = 'Board Alpha';
    await page.goto(origin + path);
    const name = entity === 'team' ? teamName : entity === 'project' ? projectName : boardName;
    await title(`${name}${suffix}｜OVERDRIVE`);
    teamName = 'Renamed Team'; projectName = 'Renamed Project'; boardName = 'Renamed Board';
    await page.evaluate(() => window.dispatchEvent(new Event('overdrive:metadata-invalidated')));
    const renamed = entity === 'team' ? teamName : entity === 'project' ? projectName : boardName;
    await title(`${renamed}${suffix}｜OVERDRIVE`);
    await page.evaluate(async () => (await import('/src/features/preferences/preferences.ts')).updatePreferences({ language: 'zh-TW' }));
    await title(`${renamed}${zhSuffix}｜OVERDRIVE`);
    await page.evaluate(async () => (await import('/src/features/preferences/preferences.ts')).updatePreferences({ language: 'en' }));
    await title(`${renamed}${suffix}｜OVERDRIVE`);
  }
  const draftId = 'demo-draft-12345678-1234-1234-1234-123456789012';
  await page.evaluate(async id => {
    const { addLocalDocument } = await import('/src/features/workflow/localBoardStore.ts');
    const { saveBoard } = await import('/src/features/workflow/boards.ts');
    await addLocalDocument({ id, nodes: [], edges: [] });
    saveBoard({ id, name: 'Draft Alpha', owner: 'self', createdAt: 0, storage: 'local' });
  }, draftId);
  await page.goto(`${origin}/demo/drafts/${draftId}`);
  await title('Draft Alpha · Local Draft｜OVERDRIVE');
  await page.evaluate(async id => {
    const { getBoards, saveBoard } = await import('/src/features/workflow/boards.ts');
    saveBoard({ ...getBoards().find(board => board.id === id), name: 'Renamed Draft' });
  }, draftId);
  await title('Renamed Draft · Local Draft｜OVERDRIVE');
  await page.evaluate(async () => (await import('/src/features/preferences/preferences.ts')).updatePreferences({ language: 'zh-TW' }));
  await title('Renamed Draft · 本機草稿｜OVERDRIVE');
  await page.reload();
  await title('Renamed Draft · 本機草稿｜OVERDRIVE');
  assert.deepEqual(errors, []);
  console.log('Page titles: all 24 routes, both languages, live renames, navigation, reload, resource 404, six real resource pages and local drafts passed.');
} finally {
  await browser?.close();
  await server.close();
}
