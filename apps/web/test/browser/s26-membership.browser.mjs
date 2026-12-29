import assert from 'node:assert/strict';
import { expect } from 'playwright/test';
import { db, LIVE, runBoardTest } from './board-lock-support.mjs';

// Uses the same ephemeral MySQL and authenticated member fixtures as board-lock-live.
runBoardTest('S26 成員繼承、專案邀請、兩個分享入口與即時撤權', async browser => {
  const seed = db('seed');
  const editor = '編輯者', viewer = '檢視者';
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
  const [owner, bob, carol] = await Promise.all([seed.b, seed.a, seed.guests[1]].map(login));
  const teamId = (await owner.call('teams', 'POST', { name: '協作設計團隊' })).id;
  const { id } = await owner.call('teams/' + teamId + '/invitations', 'POST', { email: bob.email, role: editor });
  await bob.call('team-invitations/' + id + '/accept', 'POST');
  const projectId = (await owner.call('projects', 'POST', { teamId, name: '網站專案' })).id;
  const project = 'projects/' + projectId;
  const { boardId } = await owner.call('boards', 'POST', {
    name: '首頁設計', projectId, graph: { nodes: [], edges: [], groups: [] },
  });
  const board = 'boards/' + boardId;
  const role = async user => (await user.call(board + '/access')).accessRole;
  const denied = user => user.call(board + '/access', 'GET', {}, [403]);
  const page = owner.page;
  const membersPage = LIVE + '/' + project + '/members';
  const change = async (path, method, action) => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === method && r.url().endsWith('/api/' + path)),
      action(),
    ]);
    assert.ok(response.ok(), method + ' ' + path + ' returned ' + response.status());
  };
  const menu = async (row, index) => {
    await row.locator('.s26-member-menu').click();
    await page.locator('.floating-menu[role=menu] button').nth(index).click();
  };
  assert.equal(await role(bob), 'editor');
  await page.goto(membersPage);
  const member = page.locator('.project-member-list li').filter({ hasText: bob.email });
  const inviteButton = page.locator('[data-s26-invite]');
  await inviteButton.click();
  await page.locator('.project-member-add input[type=email]').fill(bob.email);
  await page.locator('.project-member-add .team-toolbar button').click();
  await expect(page.getByRole('alert')).toContainText('已透過團隊取得專案權限');
  await inviteButton.click();
  await expect(page.locator('.project-member-page-form > .primary-button')).toHaveCount(0);
  await menu(member, 0);
  await expect(member.getByRole('button', {name:'儲存'})).toBeDisabled();
  await member.locator('select').selectOption(viewer);
  await member.getByRole('button', {name:'取消'}).click();
  await expect(member.locator('.s26-member-role')).toHaveText(editor);
  assert.equal(await role(bob), 'editor');
  await menu(member, 0);
  await member.locator('select').selectOption(viewer);
  const save = action => change(project + '/members', 'PATCH', action);
  await save(() => member.getByRole('button', {name:'儲存'}).click());
  await expect(member.locator('.s26-member-role')).toHaveText(viewer);
  await expect(page).toHaveURL(membersPage);
  assert.equal(await role(bob), 'viewer');
  await bob.call(board + '/export', 'GET', {}, [403]);
  await carol.page.goto(LIVE + '/teams');
  await page.goto(membersPage);
  await page.locator('[data-s26-invite]').click();
  await page.locator('.project-member-add input[type=email]').fill(carol.email);
  await expect(page.locator('.project-member-add')).toContainText('此 Email 已註冊。');
  const inviteForm = page.locator('.project-member-add');
  await expect(inviteForm.locator('select').last()).toHaveValue('7d');
  await inviteForm.locator('select').last().selectOption('30d');
  await change(project + '/invitations', 'POST', () => page.locator('.project-member-add .team-toolbar button').click());
  await expect(page.locator('.project-member-list')).toContainText(carol.email);
  await inviteButton.click();
  await expect(inviteForm.locator('input[type=email]')).toHaveValue('');
  await expect(inviteForm.locator('select').first()).toHaveValue(viewer);
  await expect(inviteForm.locator('select').last()).toHaveValue('7d');
  await inviteButton.click();
  await denied(carol);
  const inviteRow = page.locator('.project-member-list li').filter({ hasText: carol.email });
  const pending = async () => (await owner.call(project + '/invitations')).invitations.find(i => i.email === carol.email);
  const original = await pending();
  assert.ok(original);
  for (const role of [editor, viewer]) {
    await menu(inviteRow, 0);
    await inviteRow.locator('select').selectOption(role);
    await change(project + '/invitations/' + original.id, 'PATCH', () => inviteRow.locator('.s26-member-edit button').first().click());
    await expect(inviteRow.locator('.s26-member-role')).toHaveText(role);
    await expect(carol.page.locator('.s26-project-inbox')).toContainText(role);
    const edited = await pending();
    assert.equal(edited.expiresAt, original.expiresAt);
    assert.equal(edited.role, role);
    await denied(carol);
  }
  const accepted = carol.page.waitForResponse(r => r.request().method() === 'POST' &&
    r.url().includes('/project-invitations/') && r.url().endsWith('/accept'));
  await carol.page.locator('.s26-project-inbox').getByRole('button', { name: '接受', exact: true }).click();
  assert.equal((await accepted).status(), 200);
  assert.equal(await role(carol), 'guest-viewer');
  await carol.call(board + '/export', 'GET', {}, [403]);
  await expect(carol.page.locator('.team-overview-unassigned')).toContainText('網站專案');
  await expect(carol.page.locator('.s26-project-inbox button')).toHaveCount(0);
  assert.ok(!(await carol.call('teams')).teams.some(team => team.id === teamId));
  await expect(page.locator('.project-member-list')).toHaveCount(0);
  await page.getByRole('tab').first().click();
  await expect(page.locator('[data-group=outside]')).toContainText(carol.email);
  await expect(page.locator('[data-group=team]')).toContainText(bob.email);
  await page.goto(LIVE + '/' + project + '/boards');
  await page.getByRole('button', { name: '「首頁設計」的更多選項' }).click();
  await page.getByText('分享設定', { exact: true }).click();
  const dialog = page.locator('.board-sharing-dialog');
  const row = dialog.locator('.share-row').filter({ hasText: bob.email });
  await expect(dialog.locator('[data-group=outside]')).toContainText(carol.email);
  await expect(dialog.locator('[data-group=team]')).toContainText(bob.email);
  await expect(row.locator('.s26-role-source')).toContainText('沿用專案');
  await menu(row, 0);
  await expect(row.getByRole('button', {name:'儲存'})).toBeDisabled();
  await row.locator('select').selectOption(editor);
  assert.equal(await role(bob), 'viewer');
  await change(board + '/sharing', 'PUT', () => row.getByRole('button', {name:'儲存'}).click());
  assert.equal(await role(bob), 'editor');
  await bob.call(board + '/export');
  const boardUrl = LIVE + '/workflows/' + boardId;
  await page.goto(boardUrl);
  await page.getByRole('button', { name: '分享', exact: true }).click();
  await expect(dialog).toContainText(carol.email);
  await expect(row.locator('.s26-member-role')).toHaveText(editor);
  await expect(row.locator('.s26-role-source')).toContainText('個別設定');
  await menu(row, 1);
  await change(board + '/sharing', 'PUT', () => dialog.getByRole('dialog').getByRole('button', { name: '移除成員', exact: true }).click());
  await denied(bob);
  await bob.call(project);
  await dialog.getByRole('button', { name: '查看與恢復' }).click();
  await menu(row, 0);
  await expect(dialog.getByRole('dialog')).toContainText('檢視者');
  await denied(bob);
  await change(board + '/sharing', 'PUT', () => dialog.getByRole('dialog').getByRole('button', { name: '恢復成員' }).click());
  assert.equal(await role(bob), 'viewer');
  const connected = bob.page.waitForEvent('websocket', { predicate: ws => ws.url().includes('/collab/') && ws.url().includes(boardId) });
  await bob.page.goto(boardUrl);
  const socket = await connected;
  await bob.page.getByRole('button', { name: '唯讀 · 申請編輯權限' }).waitFor();
  await page.goto(membersPage);
  await menu(member, 1);
  assert.equal(socket.isClosed(), false);
  await Promise.all([socket.waitForEvent('close'), save(() =>
    page.getByRole('dialog').getByRole('button', { name: '移除成員', exact: true }).click())]);
  await denied(bob);
  await bob.call(project, 'GET', {}, [404]);
  assert.equal(await role(carol), 'guest-viewer');
  await owner.call(board + '/guests', 'POST', { email: bob.email, permission: editor }, [409]);
  // A saved link must explain a project exclusion without offering a board-only bypass.
  await bob.page.goto(boardUrl);
  await expect(bob.page.getByText('請先聯絡專案管理者恢復專案權限，再申請白板存取。', { exact: true })).toBeVisible();
  await expect(bob.page.getByRole('button', { name: /^申請(檢視|編輯)權限$/ })).toHaveCount(0);
  await bob.call(board + '/access-requests', 'POST', { permission: viewer }, [403]);
  assert.equal((await bob.call(board + '/access-requests')).request, null);

  // The project owner selector must not offer a member excluded from this project.
  const projectEdit = LIVE + '/' + project + '/edit';
  const ownerSelector = page.locator('select[name=ownerEmail]');
  const ownerOption = email => ownerSelector.locator('option[value="' + email + '"]');
  await page.goto(projectEdit);
  await expect(ownerOption(owner.email)).toHaveCount(1);
  await expect(ownerOption(bob.email)).toHaveCount(0);
  await owner.call(project, 'PATCH', { teamId, name: '網站專案', ownerEmail: bob.email }, [409]);

  // Removing the same member from the team hides the restore action. A fresh
  // invitation must not unlock the project or appear in both lists.
  const restore = page.getByRole('button', { name: '查看與恢復' });
  await page.goto(membersPage);
  await restore.click();
  await expect(member).toContainText('已從此專案移除');
  await owner.call('teams/' + teamId + '/members/' + bob.userId, 'DELETE');
  await expect(page.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
  await expect(restore).toHaveCount(0);
  await expect(member).toHaveCount(0);
  await inviteButton.click();
  const recipient = inviteForm.locator('input[type=email]');
  const sendInvitation = inviteForm.locator('.team-toolbar button');
  await recipient.fill(bob.email);
  await expect(inviteForm).toContainText('此 Email 已註冊。');
  await change(project + '/invitations', 'POST', () => sendInvitation.click());
  await expect(page.getByRole('tab').last()).toHaveAttribute('aria-selected', 'true');
  await expect(member).toBeVisible();
  await page.getByRole('tab').first().click();
  await expect(restore).toHaveCount(0);
  await expect(member).toHaveCount(0);
  await inviteButton.click();
  await recipient.fill(bob.email.toUpperCase());
  await expect(inviteForm.getByRole('status')).toContainText('已有待接受的專案邀請');
  await expect(sendInvitation).toBeDisabled();
  await recipient.press('Enter');
  const pendingForBob = async () => (await bob.call('project-invitations')).invitations.filter(i => i.projectId === projectId);
  assert.equal((await pendingForBob()).length, 1);
  await bob.call(project, 'GET', {}, [404]);
  await denied(bob);

  // Rejoining the team cancels the pending invitation but keeps the exclusion
  // until the owner explicitly restores the inherited role.
  const rejoin = await owner.call('teams/' + teamId + '/invitations', 'POST', { email: bob.email, role: editor });
  await bob.call('team-invitations/' + rejoin.id + '/accept', 'POST');
  assert.equal((await pendingForBob()).length, 0);
  await bob.call(project, 'GET', {}, [404]);
  await page.goto(membersPage);
  await restore.click();
  await menu(member, 0);
  await denied(bob);
  await save(() => page.getByRole('dialog').getByRole('button', { name: '恢復成員' }).click());
  assert.equal(await role(bob), 'editor');
  await page.goto(projectEdit);
  await expect(ownerOption(bob.email)).toHaveCount(1);

  const last = db('s26-roster', teamId, owner.userId);
  const checkRoster = async (surface, expanded) => {
    const group = surface.locator('.s26-member-group[data-group=team]');
    const toggle = group.locator('.s26-group-toggle');
    const list = group.locator('.s26-group-body');
    const search = surface.locator('.s26-member-search');
    await expect(toggle).toContainText('80');
    await expect(toggle).toHaveAttribute('aria-expanded', String(expanded));
    if (!expanded) await toggle.click();
    await expect(list).toBeVisible();
    assert.ok(await list.evaluate(node => node.scrollHeight > node.clientHeight), 'Roster must scroll within the group');
    await list.evaluate(node => { node.scrollTop = node.scrollHeight; });
    assert.ok(await list.evaluate(node => node.scrollTop > 0));
    await toggle.click();
    await expect(list).toBeHidden();
    for (const value of [last.name, last.email.toUpperCase()]) {
      await search.fill(value);
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(list).toContainText(last.email);
      await expect(list).not.toContainText(bob.email);
    }
    await search.clear();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  };
  await page.goto(membersPage);
  await checkRoster(page.locator('.project-member-page-form'), false);
  await page.goto(boardUrl);
  await page.getByRole('button', { name: '分享', exact: true }).click();
  await checkRoster(dialog, false);
  await expect(dialog.locator('[data-group=outside]')).toContainText(carol.email);
  const teamMembersUrl = LIVE + '/teams/' + teamId + '/members';
  const overview = LIVE + '/teams?q=' + encodeURIComponent('協作');
  await page.goto(overview);
  const teamFilter = page.getByRole('combobox', { name: '選擇團隊' });
  await teamFilter.selectOption(teamId);
  await page.getByRole('button', { name: '協作設計團隊更多選項' }).click();
  await page.getByRole('menu').getByText('成員管理', { exact: true }).click();
  await expect(page).toHaveURL(teamMembersUrl);
  await expect(page.getByRole('heading', { level: 1, name: '團隊成員管理' })).toBeVisible();
  await expect(page.locator('.page-heading')).toContainText('協作設計團隊');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const teamForm = page.locator('.team-member-page-form.project-member-page-form');
  const ownerRow = teamForm.getByRole('listitem').filter({ hasText: owner.email });
  await expect(ownerRow.locator('.s26-member-role')).toHaveText('擁有者');
  await expect(ownerRow.locator('.s26-member-menu')).toHaveCount(0);
  await checkRoster(teamForm, true);
  await page.reload();
  await expect(teamForm).toContainText(bob.email);
  await page.getByRole('link', { name: '返回團隊管理' }).click();
  await expect(page).toHaveURL(overview);
  await expect(teamFilter).toHaveValue(teamId);
  // An editor and a project-only invitee cannot manage a team via a copied URL.
  for (const [user, reason] of [[bob, '你沒有管理這個團隊成員的權限。'], [carol, '找不到此團隊。']]) {
    await user.page.goto(teamMembersUrl);
    await expect(user.page.getByRole('alert')).toHaveText(reason);
    await expect(user.page.getByRole('link', { name: '返回團隊管理' })).toBeVisible();
    await expect(user.page.locator('.team-member-page-form, [data-s26-invite]')).toHaveCount(0);
    await expect(user.page.getByText(last.email, { exact: true })).toHaveCount(0);
  }
  // A board exclusion remains in the database after the member is also removed
  // from the project. The owner can move that board without granting access.
  const moveTeam = (await owner.call('teams', 'POST', { name: '白板移動驗證團隊' })).id;
  const invite = await owner.call('teams/' + moveTeam + '/invitations', 'POST', { email: bob.email, role: editor });
  await bob.call('team-invitations/' + invite.id + '/accept', 'POST');
  const first = (await owner.call('projects', 'POST', { teamId: moveTeam, name: '移動前' })).id;
  const second = (await owner.call('projects', 'POST', { teamId: moveTeam, name: '移動後' })).id;
  const moving = 'boards/' + (await owner.call('boards', 'POST', {
    name: '移除成員後移回個人空間', projectId: first, graph: { nodes: [], edges: [], groups: [] },
  })).boardId;
  const sharing = await owner.call(moving + '/sharing');
  await owner.call(moving + '/sharing', 'PUT', {
    version: sharing.version, accessMode: sharing.accessMode, allowedMemberIds: [],
    memberPermissions: [{ userId: bob.userId, permission: 'blocked' }],
  });
  await bob.call(moving + '/access', 'GET', {}, [403]);
  const { membershipVersion } = (await owner.call('teams/' + moveTeam + '/members')).members.find(m => m.userId === bob.userId);
  await owner.call('projects/' + first + '/members', 'PATCH', {
    teamId: moveTeam, changes: [{ userId: bob.userId, email: bob.email, membershipVersion, expected: null, role: null }],
  });
  await bob.call('projects/' + first, 'GET', {}, [404]);
  await bob.call('projects/' + second);
  for (const target of [{ kind: 'personal' }, { kind: 'project', teamId: moveTeam, projectId: second }]) {
    const preview = await owner.call(moving + '/ownership/preview', 'POST', target);
    assert.equal(preview.canMove, true);
    await owner.call(moving + '/ownership', 'PATCH', { ...target, token: preview.token });
    assert.equal((await owner.call(moving + '/access')).projectId, target.projectId ?? null);
    await bob.call(moving + '/access', 'GET', {}, [403]);
  }
  // Typing an address must not silently create a team without the invitation.
  await page.goto(LIVE + '/teams');
  await page.getByRole('button', {name:'新增團隊', exact:true}).click();
  const creation = page.getByRole('dialog', {name:'建立新團隊'});
  await creation.locator('input[name=name]').fill('團隊邀請驗證');
  await creation.locator('select[name=inviteRole]').selectOption(editor);
  const address = creation.getByLabel('會員 Email', {exact:true});
  const create = creation.getByRole('button', {name:'建立', exact:true});
  await address.fill(carol.email);
  await expect(create).toBeDisabled();
  await expect(creation).toContainText('Email 未加入邀請名單');
  await address.clear();
  await expect(create).toBeEnabled();
  await address.fill(carol.email);
  await creation.getByRole('button', {name:'新增成員', exact:true}).click();
  await expect(address).toHaveValue('');
  await expect(create).toBeEnabled();
  const created = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/teams'));
  await create.click();
  const response = await created;
  assert.equal(response.status(), 201);
  const invitations = await owner.call('teams/' + (await response.json()).id + '/invitations');
  assert.deepEqual(invitations.invitations.map(i => [i.email, i.role]), [[carol.email, editor]]);
  assert.deepEqual(errors, []);
});
