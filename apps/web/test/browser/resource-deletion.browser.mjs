import assert from 'node:assert/strict';
import { expect } from 'playwright/test';
import { db, LIVE, runBoardTest } from './board-lock-support.mjs';

// Uses the same ephemeral MySQL and authenticated member fixtures as board-lock-live.
runBoardTest('專案擁有者移交前後的刪除選單與伺服器權限一致', async browser => {
  const seed = db('seed');
  const editor = '編輯者';
  const errors = [];
  async function login({ token, userId, email }) {
    const context = await browser.newContext({ locale: 'zh-TW', viewport: { width: 1440, height: 900 } });
    await context.route('**/*', route => route.request().url().startsWith(LIVE + '/') ? route.continue() : route.abort());
    await context.addCookies([{ url: LIVE, name: 'overdrive_account_session', value: token }]);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(12000);
    async function call(path, method = 'GET', data = {}, expected = [200, 201]) {
      const response = await context.request.fetch(LIVE + '/backend/api/' + path, {
        method, headers: { Origin: LIVE },
        ...(method === 'GET' ? {} : { data: { ...data, expectedAccountId: userId } }),
      });
      assert.ok(expected.includes(response.status()), method + ' ' + path + ' returned ' + response.status());
      return response.json();
    }
    return { page, userId, email, call };
  }
  const [owner, bob] = await Promise.all([seed.b, seed.a].map(login));
  const teamId = (await owner.call('teams', 'POST', { name: '協作設計團隊' })).id;
  const { id } = await owner.call('teams/' + teamId + '/invitations', 'POST', { email: bob.email, role: editor });
  await bob.call('team-invitations/' + id + '/accept', 'POST');
  const projectId = (await owner.call('projects', 'POST', { teamId, name: '網站專案', privacy: 'Public' })).id;
  const project = 'projects/' + projectId;
  const { boardId } = await owner.call('boards', 'POST', {
    name: '首頁設計', projectId, graph: { nodes: [], edges: [], groups: [] },
  });
  const board = 'boards/' + boardId;

  const projectMenu = async () => {
    await bob.page.goto(LIVE + '/teams/' + teamId + '/projects');
    await bob.page.getByRole('button', { name: '網站專案更多選項' }).click();
    const menu = bob.page.getByRole('menu');
    await expect(menu).toBeVisible();
    return menu;
  };
  await expect(await projectMenu()).not.toContainText('刪除專案');
  await bob.call(project, 'DELETE', {}, [403]);

  // The same user can edit before and after transfer. Only the owner may
  // delete this board, and that permission must not grant move access.
  const boardMenu = async () => {
    await bob.page.goto(LIVE + '/' + project + '/boards');
    await bob.page.getByRole('button', { name: '「首頁設計」的更多選項' }).click();
    const menu = bob.page.getByRole('menu');
    await expect(menu).toBeVisible();
    return menu;
  };
  await expect(await boardMenu()).not.toContainText('刪除白板');
  await bob.call(board, 'DELETE', {}, [403]);
  await bob.call(project, 'PATCH', { teamId, name: '網站專案', ownerEmail: bob.email }, [403]);
  await owner.call(project, 'PATCH', { teamId, name: '網站專案', ownerEmail: bob.email });
  await bob.call(project, 'DELETE', {}, [409]);
  const actions = await boardMenu();
  await expect(actions).not.toContainText('移動白板');
  await actions.getByText('刪除白板', { exact: true }).click();
  const [deleted] = await Promise.all([
    bob.page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().endsWith('/api/' + board)),
    bob.page.getByRole('dialog').getByRole('button', { name: '確認刪除' }).click(),
  ]);
  assert.equal(deleted.status(), 200);
  const menu = await projectMenu();
  await menu.getByText('刪除專案', { exact: true }).click();
  const [removed] = await Promise.all([
    bob.page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().endsWith('/api/' + project)),
    bob.page.getByRole('dialog').getByRole('button', { name: '確認刪除' }).click(),
  ]);
  assert.equal(removed.status(), 200);
  assert.deepEqual(errors, []);
});
