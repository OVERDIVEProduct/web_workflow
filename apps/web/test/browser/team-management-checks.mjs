import assert from 'node:assert/strict';

// The caller provides an open management dialog in the isolated browser suite.
export async function checkTeamDraft({ page, dialog, team, member, invitee, shot = async () => {} }) {
  const rolePath = '/api/teams/' + team + '/members/' + member.id;
  const writes = [];
  const record = request => {
    if (request.url().includes('/api/teams/' + team + '/') && request.method() !== 'GET') writes.push(request.method());
  };
  await dialog.getByRole('button', { name: '邀請會員', exact: true }).click();
  const email = dialog.locator('input[type=email]');
  const role = dialog.locator('.s26-member-invite label select').first();
  const duration = dialog.locator('.s26-member-invite label select').last();
  const memberRow = () => dialog.locator('li').filter({ hasText: member.email });
  const editRole = async value => {
    await dialog.getByRole('tab', { name: /目前團隊成員/ }).click();
    await memberRow().locator('summary').click();
    await memberRow().getByRole('button', { name: '編輯權限' }).click();
    await memberRow().locator('select').selectOption(value);
    await memberRow().getByRole('button', { name: '儲存' }).click();
  };
  const assertDraft = async () => {
    assert.ok(await dialog.isVisible());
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
    const result = page.waitForResponse(r => r.url().endsWith(rolePath) && r.request().method() === 'PATCH');
    await editRole('檢視者');
    assert.equal((await result).status(), 200);
    await dialog.getByRole('alert').filter({ hasText: '變更已儲存' }).waitFor();
    await assertDraft();
    await shot(page, '09-draft-projects-503');
    const retry = dialog.getByRole('button', { name: '重試' });
    await retry.evaluate(button => button.addEventListener('click', () => {
      window.teamRetryClicked = true;
    }, { once: true, capture: true }));
    const recovered = page.waitForResponse(r => r.url().endsWith('/api/projects') && r.status() === 200);
    await retry.click();
    await recovered;
    await dialog.getByRole('alert').waitFor({ state: 'hidden' });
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
