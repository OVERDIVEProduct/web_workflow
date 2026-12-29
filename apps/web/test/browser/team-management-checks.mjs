import assert from 'node:assert/strict';

// Changing an existing member's role must preserve the pending invite draft.
export async function checkTeamDraft({ page, form, team, member, invitee, shot = async () => {} }) {
  const rolePath = '/api/teams/' + team + '/members/' + member.id;
  const writes = [];
  const record = request => {
    if (request.url().includes('/api/teams/' + team + '/') && request.method() !== 'GET') writes.push(request.method());
  };
  await form.locator('[data-s26-invite]').click();
  const email = form.locator('input[type=email]');
  const role = form.locator('.s26-member-invite label select').first();
  const duration = form.locator('.s26-member-invite label select').last();
  const memberRow = () => form.locator('li').filter({ hasText: member.email });
  const editRole = async value => {
    await form.getByRole('tab').first().click();
    await memberRow().locator('.s26-member-menu').click();
    await page.getByRole('menuitem', { name: '修改權限', exact: true }).click();
    await memberRow().locator('select').selectOption(value);
    await memberRow().getByRole('button', { name: '儲存' }).click();
  };
  const assertDraft = async () => {
    assert.ok(await form.isVisible());
    assert.equal(await email.inputValue(), invitee.email);
    assert.equal(await role.inputValue(), '編輯者');
    assert.equal(await duration.inputValue(), '30d');
  };
  const projects = '**/api/projects';
  // Background metadata refreshes may run while Playwright scrolls to Retry.
  // Keep returning 503 until the actual click, including during actionability checks.
  const unavailable = async route => {
    if (route.request().method() !== 'GET' || await page.evaluate(() => window.teamRetryClicked)) return route.fallback();
    return route.fulfill({ status: 503, json: {} });
  };
  page.on('request', record);
  await page.route(projects, unavailable);
  try {
    await email.fill(invitee.email);
    await role.selectOption('編輯者');
    await duration.selectOption('30d');
    // Searching while the invite form is open must not send the invite.
    const search = form.getByRole('searchbox');
    await search.fill(member.email);
    await search.press('Enter');
    await assertDraft();
    await search.clear();
    const result = page.waitForResponse(r => r.url().endsWith(rolePath) && r.request().method() === 'PATCH');
    await editRole('檢視者');
    assert.equal((await result).status(), 200);
    await form.getByRole('alert').filter({ hasText: '變更已儲存' }).waitFor();
    await assertDraft();
    await shot(page, '09-draft-projects-503');
    const retry = form.getByRole('button', { name: '重試' });
    await retry.evaluate(button => button.addEventListener('click', () => {
      window.teamRetryClicked = true;
    }, { once: true, capture: true }));
    const recovered = page.waitForResponse(r => r.url().endsWith('/api/projects') && r.status() === 200);
    await retry.click();
    await recovered;
    await form.getByRole('alert').waitFor({ state: 'hidden' });
    await memberRow().getByText('檢視者', { exact: true }).waitFor();
    await assertDraft();
    assert.deepEqual(writes, ['PATCH']);
  } finally {
    await page.unroute(projects, unavailable);
    await page.evaluate(() => { delete window.teamRetryClicked; });
    page.off('request', record);
  }
  await editRole('編輯者');
  await memberRow().getByText('編輯者', { exact: true }).waitFor();
  await assertDraft();
}
