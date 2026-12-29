import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Shared by the isolated S22 scenario and the local DB-backed acceptance run.
export async function checkProjectMembers({ origin, users, readGrants, shot = async () => {} }) {
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  const { A, B, C, D, M } = users;
  const viewer = '檢視者', editor = '編輯者';
  const teamId = (await A.call('teams', 'POST', { name: 'Project ACL ' + randomUUID().slice(0, 6) })).id;
  async function join(user, role) {
    const { id } = await A.call(`teams/${teamId}/invitations`, 'POST', { email: user.email, role });
    await user.call(`team-invitations/${id}/accept`, 'POST');
  }
  await join(B, editor);
  await join(C, viewer);
  await join(M, viewer);
  const metadata = { name: 'Project members', teamId, privacy: 'Private' };
  const projectId = (await A.call('projects', 'POST', metadata)).id;
  const path = `projects/${projectId}/members`;
  const members = async () => (await A.call(path)).members;
  const patch = (changes, expected = [200]) => A.call(path, 'PATCH', { teamId, changes }, expected);
  const roster = (await A.call(`teams/${teamId}/members`)).members;
  function add(user, role) {
    const { userId, membershipVersion } = roster.find(row => row.userId === user.id);
    return { email: user.email, userId, membershipVersion, expected: null, role };
  }
  function change(grant, role) {
    const { userId, role: old, source, membershipVersion } = grant;
    return { userId, role, expected: { role: old, source, membershipVersion } };
  }
  async function verify(expected) {
    const view = rows => rows.filter(({ role }) => role !== 'blocked').map(({ userId, role, source }) => [userId, role, source]).sort();
    const wanted = expected.map(([u, role]) => [u.id, role, u === D ? 'external' : 'team']).sort();
    assert.deepEqual(view(await members()), wanted);
    assert.deepEqual(view(await readGrants(projectId)), wanted);
  }

  await patch([add(B, viewer), add(C, viewer), add(M, editor)]);
  await A.call(path, 'PUT', { members: [] }, [405]);
  await A.call(path, 'PATCH', { teamId, members: [] }, [400]);
  await verify([[B, viewer], [C, viewer], [M, editor]]);
  const a = await A.context.newPage(), b = await A.context.newPage(), m = await M.context.newPage();
  const errors = [];
  for (const page of [a, b, m]) page.on('pageerror', error => errors.push(error.message));
  const row = (page, user) => page.locator('.project-member-list li').filter({ hasText: user.email });
  const role = (page, user) => ({
    waitFor: () => row(page, user).waitFor(),
    selectOption: async value => {
      await page.getByRole('tab').first().click();
      await row(page, user).locator('.s26-member-menu').click();
      await page.locator('.s26-member-menu-items button').first().click();
      await row(page, user).locator('.s26-member-edit select').selectOption(value);
    },
    inputValue: async () => {
      const label = (await row(page, user).locator('.s26-member-role').textContent())?.trim();
      return label === 'Viewer' ? viewer : label === 'Editor' ? editor : label;
    },
  });
  const open = async page => {
    await page.goto(origin + '/' + path);
    await role(page, C).waitFor();
  };
  async function prepareRemoval(page, user) {
    await page.getByRole('tab').first().click();
    await row(page, user).locator('.s26-member-menu').click();
    await page.locator('.s26-member-menu-items button').last().click();
    await page.locator('dialog[open] .primary-button').waitFor();
  }
  const confirmRemoval = (page, statuses) => save(page, statuses, page.locator('dialog[open] .primary-button'));
  const addButton = page => page.locator('.project-member-add .team-toolbar > button').first();
  async function inviteExternal(page) {
    await page.locator('[data-s26-invite]').click();
    await page.locator('.project-member-add input').fill(D.email);
    await page.getByText(/此 Email 已註冊。|This email is registered\./).waitFor();
    const sent = page.waitForResponse(r =>
      r.request().method() === 'POST' && r.url().endsWith('/api/projects/' + projectId + '/invitations'));
    await addButton(page).click();
    assert.equal((await sent).status(), 201);
    const pending = (await A.call(`projects/${projectId}/invitations`)).invitations.find(item => item.email === D.email && item.status === 'pending');
    assert.ok(pending, 'Non-team member receives a pending invitation');
    await D.call(`project-invitations/${pending.id}/accept`, 'POST');
  }
  async function prepareRejoin(page, user) {
    await page.locator('.s26-removed-link button').click();
    await row(page, user).locator('.s26-member-menu').click();
    await page.locator('.s26-member-menu-items button').first().click();
    assert.equal(await page.locator('.project-member-add input').inputValue(), user.email);
  }
  async function save(page, allowed = [200], trigger = page.locator('.s26-member-edit button').first()) {
    const request = page.waitForResponse(response => response.url().endsWith('/api/' + path) &&
      response.request().method() === 'PATCH');
    await trigger.click();
    const response = await request;
    assert.ok(allowed.includes(response.status()), 'Unexpected PATCH status ' + response.status());
    if (response.status() === 200) {
      await page.locator('.project-member-page-form > [role=status]').waitFor();
      assert.equal(page.url(), origin + '/' + path);
    }
    if (response.status() === 409) await page.locator('.project-member-conflict [role=alert]').waitFor();
    assert.equal(response.request().postDataJSON().changes.length, 1);
    return { status: response.status(), changes: response.request().postDataJSON().changes };
  }
  async function viewport(page, prefix) {
    const original = page.viewportSize();
    for (const width of [1440, 800, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.locator('.project-member-page-form').waitFor();
      // Measure the settled layout, after the responsive sidebar transition.
      await page.locator('.sidebar').evaluate(async sidebar => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await Promise.allSettled(sidebar.getAnimations().map(animation => animation.finished));
      });
      if (await page.locator('.project-member-conflict').count()) {
        await page.locator('.project-member-conflict').scrollIntoViewIfNeeded();
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, 'Project page overflow ' + overflow + ' at ' + width);
      await shot(page, prefix + '-' + width);
    }
    if (original) await page.setViewportSize(original);
  }
  try {
    const inheritedProject = (await A.call('projects', 'POST', { teamId, name: 'Inherited roles', ownerEmail: C.email })).id;
    await a.goto(origin + '/projects/' + inheritedProject + '/members');
    await role(a, C).waitFor();
    assert.equal(await row(a, C).locator('.s26-member-menu').count(), 0);
    await a.locator('[data-s26-invite]').click();
    for (const [user, message] of [[C, /專案擁有者|owns the project/], [B, /透過團隊|through the team/]]) {
      await a.locator('.project-member-add input').fill(user.email);
      await addButton(a).click();
      await a.locator('.project-member-page-form [role=alert]').filter({ hasText: message }).waitFor();
    }
    assert.deepEqual((await A.call('projects/' + inheritedProject + '/members')).members, []);
    console.log('PASS #207 owner and inherited editor cannot be added as viewers');

    await Promise.all([open(a), open(b)]);
    await viewport(a, '01-project-members');
    await role(a, B).selectOption(editor);
    await row(a, B).locator('.s26-member-edit button').last().click();
    assert.equal(await role(a, B).inputValue(), viewer);
    await role(a, B).selectOption(editor);
    await inviteExternal(b);
    await open(b);
    assert.equal(await role(b, B).inputValue(), viewer);
    assert.equal(await b.locator('.project-member-page-form > .primary-button').count(), 0);
    await a.bringToFront();
    assert.equal(await row(a, B).locator('.s26-member-edit select').inputValue(), editor);
    const first = await save(a);
    assert.equal(first.changes.length, 1);
    assert.equal(first.changes[0].userId, B.id);
    await verify([[B, editor], [C, viewer], [D, viewer], [M, editor]]);
    // Exercise an actual editor operation and deny it to an external viewer.
    await B.call('projects/' + projectId, 'PATCH', { ...metadata, description: 'Saved by Bob' });
    await D.call('projects/' + projectId, 'PATCH', metadata, [403]);
    console.log('PASS 01 A/B/G/J same-account tabs, add + update + no-op and actual project writes');

    await Promise.all([open(a), open(m)]);
    await role(a, B).selectOption(viewer);
    await role(m, C).selectOption(editor);
    await Promise.all([save(a), save(m)]);
    await verify([[B, viewer], [C, editor], [D, viewer], [M, editor]]);
    await B.call('projects/' + projectId, 'PATCH', metadata, [403]);
    await C.call('projects/' + projectId, 'PATCH', { ...metadata, description: 'Saved by Carol' });
    console.log('PASS 01 C/H/J two managers commit disjoint changes concurrently');

    await Promise.all([open(a), open(m)]);
    await prepareRemoval(m, B);
    await role(a, B).selectOption(editor);
    await save(a);
    // Refetch while the draft is dirty. Neither it nor the expected state may change.
    const focus = m.waitForResponse(r => r.url().endsWith('/api/projects') && r.request().method() === 'GET');
    await m.evaluate(() => window.dispatchEvent(new Event('focus')));
    await focus;
    await confirmRemoval(m, [409]);
    assert.equal(await role(m, B).inputValue(), viewer);
    await verify([[B, editor], [C, editor], [D, viewer], [M, editor]]);
    await viewport(m, '01-project-conflict');
    const reload = m.locator('.project-member-conflict button');
    await reload.click();
    await m.locator('dialog[open] .team-secondary').click();
    assert.equal(await role(m, B).inputValue(), viewer);
    await m.route('**/api/projects', route => route.fulfill({ status: 503, json: {} }));
    await reload.click();
    await m.locator('dialog[open] .primary-button').click();
    await m.getByText('無法載入最新成員，已保留您的變更。請稍後重試。').waitFor();
    assert.equal(await role(m, B).inputValue(), viewer);
    await m.unroute('**/api/projects');
    await reload.click();
    await m.locator('dialog[open] .primary-button').click();
    await reload.waitFor({ state: 'hidden' });
    assert.equal(await role(m, B).inputValue(), editor);
    assert.equal(await role(m, C).inputValue(), editor);
    console.log('PASS 01 D stale removal denied, preserved snapshot and confirmed reload');

    const previous = await m.evaluate(() => {
      const value = localStorage.getItem('overdrive:preferences');
      localStorage.setItem('overdrive:preferences', JSON.stringify({ language: 'en' }));
      return value;
    });
    await Promise.all([open(a), open(m)]);
    await prepareRemoval(a, B);
    await role(m, B).selectOption(viewer);
    await confirmRemoval(a);
    await row(a, B).waitFor({ state: 'hidden' });
    await save(m, [409]);
    assert.equal(await row(m, B).locator('.s26-member-edit select').inputValue(), viewer);
    await m.getByText('Member permissions have changed. Review the latest list before saving.').waitFor();
    await m.getByRole('button', { name: 'Reload members' }).waitFor();
    await shot(m, '01-project-conflict-en');
    await m.evaluate(value => {
      if (value == null) localStorage.removeItem('overdrive:preferences');
      else localStorage.setItem('overdrive:preferences', value);
    }, previous);
    await verify([[C, editor], [D, viewer], [M, editor]]);
    assert.equal((await readGrants(projectId)).find(item => item.userId === B.id)?.role, 'blocked');
    await B.call('projects/' + projectId, 'GET', {}, [404]);
    console.log('PASS 01 E stale edit cannot recreate revoked grant');

    await Promise.all([open(a), open(m)]);
    await Promise.all([prepareRejoin(a, B), prepareRejoin(m, B)]);
    const results = await Promise.all([a, m].map(page => save(page, [200, 409], addButton(page))));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    await verify([[B, viewer], [C, editor], [D, viewer], [M, editor]]);
    console.log('PASS 01 F simultaneous additions yield one row and one conflict');

    await open(m);
    await role(m, B).selectOption(editor);
    const grants = await members();
    // Hold the in-flight PATCH until the second manager loses permission.
    const { promise: blocked, resolve: block } = Promise.withResolvers();
    const { promise: resume, resolve: release } = Promise.withResolvers();
    await m.route('**/api/' + path, async route => {
      block();
      await resume;
      await route.continue();
    });
    const delayed = save(m, [403]);
    try {
      await Promise.race([blocked, delayed]);
      await patch([change(grants.find(g => g.userId === M.id), viewer)]);
    } finally { release(); }
    await delayed;
    await verify([[B, viewer], [C, editor], [D, viewer], [M, viewer]]);
    console.log('PASS 01 I pending save denied after manager revocation');

    const old = grants.find(g => g.userId === B.id);
    await A.call(`teams/${teamId}/members/${B.id}`, 'DELETE');
    await join(B, viewer);
    await patch([change(old, editor)], [409]);
    await patch([add(B, editor)], [409]);
    await verify([[C, editor], [D, viewer], [M, viewer]]);
    assert.deepEqual(errors, []);
    console.log('PASS 01/03 stale addition and edit denied after rejoin');
  } finally {
    await Promise.all([a.close(), b.close(), m.close()]);
  }
}
