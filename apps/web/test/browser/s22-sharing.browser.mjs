import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { runBoardTest, LIVE, db } from './board-lock-support.mjs';

// Reuse the existing isolated MySQL 8.4 launcher. No arbitrary database or remote URL.
runBoardTest('S22 四會員分享、即時撤權、通知與申請審核', async (browser) => {
  db('s22-ready');
  await checkSharing({
    browser,
    origin: LIVE,
    legacy: (id, userId) => db('s22-rule', id, userId),
    expire: (id) => db('s22-expire', id),
  });
});
async function checkSharing({ browser, origin, legacy, expire, pic = async () => {} }) {
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  const errors = [];
  const pass = (...ids) => console.log('PASS', ...ids);
  const viewer = '檢視者',
    editor = '編輯者';
  const wait = (ms) => new Promise((res) => setTimeout(res, ms));
  const btn = (p, name) => p.getByRole('button', { name, exact: true });
  const feedback = (container, message, role = 'status') =>
    container.getByRole(role).filter({ hasText: message }).first().waitFor();
  async function reviewNotice(page, boardName, index = 0) {
    const startUrl = page.url();
    await page.locator('.comment-bell > button').click();
    const inbox = page.locator('.comment-inbox');
    await btn(inbox, '存取申請').click();
    await inbox.locator('.notice-body').filter({ hasText: '收到白板存取申請' })
      .filter({ hasText: boardName }).nth(index).click();
    const review = page.locator('.board-sharing-dialog');
    await review.getByRole('heading', { name: '分享 · ' + boardName, exact: true }).waitFor();
    await review.getByText(/待審核存取申請/).waitFor();
    assert.equal(page.url(), startUrl);
    assert.equal(await inbox.count(), 0);
    return review;
  }
  const register = async (name, index) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-TW' });
    context.setDefaultTimeout(11000);
    const page = await context.newPage();
    page.on('pageerror', (err) => {
      errors.push(err.message);
      console.log('pageerror', err.message.slice(0, 140));
    });
    page.on('response', (r) => {
      if (r.status() >= 500) console.log('server', r.status(), r.url().split('?')[0]);
    });
    const email = 'member' + index + '@example.com';
    await page.goto(origin + '/register');
    await page.locator('#registration-email').fill(email);
    const password = randomUUID().slice(0, 10) + '9!Ab';
    await page.locator('#registration-password').fill(password);
    await page.locator('#registration-name').fill(name);
    await btn(page, '註冊').click();
    await page.getByRole('status').filter({ hasText: '重新進入白板' }).waitFor();
    const id = await page.evaluate(() => localStorage.getItem('overdrive:registered-account-id'));
    assert.ok(id);
    const call = async (path, method = 'GET', data = {}, expected = [200, 201]) => {
      const response = await context.request.fetch(origin + '/backend/api/' + path, {
        method,
        headers: { Origin: origin },
        ...(method === 'GET' ? {} : { data: { expectedAccountId: id, ...data } }),
      });
      const result = await response.json().catch(() => ({}));
      if (!expected.includes(response.status()))
        throw Error([name, method, path, response.status(), result.error].join(' '));
      return { ...result, http: response.status() };
    };
    return { name, id, email, page, context, call, password };
  };
  const [A, B, C, D] = await Promise.all(['王小明', '李雅婷', '陳小華', '林美玲'].map(register));
  const a = A.page,
    b = B.page,
    c = C.page,
    d = D.page;
  pass('01');
  const team = (await A.call('teams', 'POST', { name: '產品設計團隊' })).id;
  const ti = await A.call('teams/' + team + '/invitations', 'POST', { email: B.email, role: editor });
  const notices = (x, q = '') => x.call('notifications?account=' + x.id + q);
  assert.ok((await notices(B)).items.some((i) => i.kind === 'team.invited'));
  await b.goto(origin + '/teams');
  assert.equal((await B.call('team-invitations')).invitations[0].id, ti.id);
  await btn(b, '接受').click();
  await feedback(b, '已接受邀請');
  await a.goto(origin + '/teams');
  const manageTeam = async () => {
    await btn(a, '產品設計團隊更多選項').click();
    await a.getByRole('menu').getByText('成員管理', { exact: true }).click();
    return a.getByRole('dialog', { name: '產品設計團隊 · 成員管理' });
  };
  const members = await manageTeam();
  await members.getByRole('textbox', { name: '邀請會員 Email' }).fill(D.email);
  await btn(members, '發送邀請').click();
  await feedback(a, '已發送邀請');
  await manageTeam();
  await btn(members, '撤銷').click();
  await btn(members.getByRole('dialog'), '撤銷').click();
  await feedback(members, '已撤銷邀請');
  assert.equal((await D.call('team-invitations')).invitations.length, 0);
  await btn(members, '關閉').click();
  console.log('PASS team invite, accept and revoke feedback');
  pass('02');
  const projectId = (await A.call('projects', 'POST', { name: '夏季產品企劃', teamId: team })).id;
  const external = (role) =>
    A.call('projects/' + projectId + '/members', 'PUT', { members: [{ email: D.email, role }] });
  await external(viewer);
  pass('04');
  await external(editor);
  pass('05');
  await A.call('projects/' + projectId + '/members', 'PUT', { members: [] });
  const graph = {
    nodes: [
      {
        id: 'trigger',
        type: 'manualTrigger',
        position: { x: 80, y: 80 },
        data: { label: '手動觸發', config: { initialItems: [{ result: '完整共享結果' }] } },
      },
      { id: 'output', type: 'output', position: { x: 450, y: 80 }, data: { label: '輸出', config: {} } },
    ],
    edges: [{ id: 'wire', source: 'trigger', target: 'output' }],
    groups: [],
  };
  const board = (await A.call('boards', 'POST', { name: '產品規劃白板', projectId, graph })).boardId;
  const base = 'boards/' + board,
    url = origin + '/workflows/' + board;
  const role = async (x, value) =>
    assert.equal((await x.call(base + '/access', 'GET', {}, value ? [200] : [403])).accessRole, value);
  const share = () => A.call(base + '/sharing');
  const rules = (allow, permission) =>
    A.call(base + '/sharing', 'PUT', {
      accessMode: '僅限指定成員',
      allowedMemberIds: allow ? [B.id] : [],
      memberPermissions: [{ userId: B.id, permission }],
    });
  const initial = await share();
  await rules(true, editor);
  await role(B, 'editor');
  pass('06');
  await A.call(base + '/sharing', 'PUT', { ...initial, allowedMemberIds: [], memberPermissions: [] }, [409]);
  await rules(false, editor);
  await role(B);
  assert.equal((await share()).memberPermissions.length, 0);
  pass('07');
  await legacy(board, B.id);
  await role(B);
  pass('08');
  await rules(true, editor);
  await Promise.all([a.goto(url), b.goto(url), c.goto(origin + '/workflows'), d.goto(origin + '/workflows')]);
  await btn(a, '分享').click();
  const dialog = a.locator('.board-sharing-dialog');
  const search = dialog.getByRole('textbox', { name: '搜尋會員' });
  await btn(dialog, '邀請會員').waitFor();
  await search.fill('查無此姓名');
  await dialog.getByText('找不到符合的會員，請輸入完整姓名或 Email。').waitFor();
  // Reading the same session in a second tab must not dismiss an in-progress share.
  const anotherTab = await A.context.newPage();
  try {
    anotherTab.setDefaultTimeout(11000);
    await anotherTab.goto(origin + '/teams');
    await btn(anotherTab, '產品設計團隊更多選項').waitFor();
    assert.ok(await dialog.isVisible(), 'Loading the same account in another tab closed the sharing dialog');
    assert.equal(await search.inputValue(), '查無此姓名');
  } finally {
    await anotherTab.close();
  }
  console.log('PASS same-account tab keeps the sharing dialog and draft open');
  await search.fill('none@example.com');
  await dialog.getByText('此 Email 尚未註冊。').waitFor();
  assert.ok(await btn(dialog, '請對方先完成註冊').isDisabled());
  await search.fill(B.name);
  await dialog.getByText('團隊成員 · 直接設定').waitFor();
  await btn(dialog, '設定權限').waitFor();
  await search.fill(C.name);
  await dialog.getByText('非團隊成員 · 站內邀請').waitFor();
  await btn(dialog, '發送邀請').waitFor();
  await dialog.locator('.share-search select').first().selectOption(editor);
  await btn(dialog, '發送邀請').click();
  await feedback(dialog, '已發送邀請');
  await dialog.getByText(C.email, { exact: true }).waitFor();
  await search.fill(C.name);
  await btn(dialog, '更新邀請權限').waitFor();
  const invite = (await C.call('board-guest-invitations')).invitations[0];
  assert.equal(invite.inviterName, A.name);
  assert.equal(invite.permission, editor);
  await btn(c, '接受並開啟白板').waitFor();
  await pic(c, 'invited');
  pass('09', '27');
  const send = (email, expected) =>
    A.call(base + '/guests', 'POST', { email, permission: viewer, duration: '7d' }, expected);
  await send(C.email, [409]);
  pass('14');
  await send(A.email, [400]);
  pass('15');
  await send('none@example.com', [400, 404]);
  pass('16');
  const modify = (id, permission) => A.call(base + '/guests/' + id, permission ? 'PUT' : 'DELETE', { permission });
  const respond = (x, id, action = 'accept', body = {}, expected) =>
    x.call('board-guest-invitations/' + id + '/' + action, 'POST', body, expected);
  await respond(D, invite.id, 'accept', { expectedAccountId: C.id }, [409]);
  await respond(D, invite.id, 'accept', {}, [404]);
  // Keep the invitation page open while another tab changes the signed-in account cookie.
  const stale = await browser.newContext({ storageState: await C.context.storageState() });
  try {
    const oldPage = await stale.newPage();
    await oldPage.goto(origin + '/workflows');
    const accept = btn(oldPage, '接受並開啟白板');
    await accept.waitFor();
    await stale.addCookies(await D.context.cookies(origin));
    // The old tab may discard the invitation before dispatch. Explicitly submit its stale payload.
    const denied = await oldPage.evaluate(
      async ({ account, id }) => {
        const response = await fetch('/backend/api/board-guest-invitations/' + id + '/accept', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expectedAccountId: account }),
        });
        return response.status;
      },
      { account: C.id, id: invite.id },
    );
    assert.equal(denied, 409);
    assert.notEqual(oldPage.url(), url);
    await role(D);
  } finally {
    await stale.close();
  }
  pass('26');
  await modify(invite.id, viewer);
  await respond(C, invite.id, 'accept', { expectedRole: editor }, [409]);
  await modify(invite.id, editor);
  await c.getByText(/編輯者 · 邀請時間/).waitFor();
  await c.evaluate(() => (window.__stillHere = true));
  await btn(c, '接受並開啟白板').click();
  await c.waitForURL(url);
  await feedback(c, '已接受邀請');
  assert.equal(await c.evaluate(() => window.__stillHere), true);
  await role(C, 'guest-editor');
  await btn(dialog, '更新權限').waitFor();
  await search.clear();
  pass('03', '10');
  await A.call(base + '/guests/' + invite.id, 'DELETE', { expectedStatus: '待接受' }, [409]);
  await role(C, 'guest-editor');
  await C.call(base + '/sharing', 'GET', {}, [403]);
  await D.call(base + '/member-search', 'POST', { term: C.email }, [403]);
  pass('35', '36');
  await btn(b, '分享').waitFor();
  await rules(true, viewer);
  await b.getByText('你的權限已變更', { exact: true }).waitFor();
  await pic(b, 'downgrade');
  await btn(b, '我知道了').click();
  await btn(b, '唯讀 · 申請編輯權限').waitFor();
  await role(B, 'viewer');
  await B.call(base + '/sharing', 'GET', {}, [403]);
  assert.equal(await btn(b, '分享').count(), 0);
  pass('17');
  await rules(true, editor);
  await b.getByText('你已取得編輯權限').waitFor();
  await btn(b, '我知道了').click();
  await btn(b, '分享').waitFor();
  pass('18');
  const second = await C.context.newPage();
  await second.goto(url);
  await second.locator('.react-flow').first().waitFor();
  const secondBell = second.locator('.comment-bell > button');
  await secondBell.locator('b').waitFor();
  await c.locator('.comment-bell > button').click();
  await c.locator('.comment-inbox article').first().waitFor();
  await pic(c, 'notifications');
  await btn(c, '全部標為已讀').click();
  await secondBell.locator('b').waitFor({ state: 'hidden' });
  assert.equal((await notices(C)).unread, 0);
  pass('29');
  await c.locator('.comment-bell > button').click();
  await c.locator('.editor-durability-status[data-saved=true]').waitFor();
  const [started] = await Promise.all([
    c.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/' + base + '/runs')),
    btn(c, '執行工作流程').first().click(),
  ]);
  assert.ok(started.ok(), String(started.status()));
  const runId = (await started.json()).runId;
  await wait(1500);
  const result = (x) => x.context.request.get(origin + '/api/' + base + '/runs/' + runId);
  const run = await (await result(C)).json();
  assert.equal(run.status, 'success');
  assert.ok(JSON.stringify(run).includes('完整共享結果'));
  assert.equal((await (await result(B)).json()).id, runId);
  pass('38');
  await c.locator('.execution-columns aside button').first().click();
  const output = c.locator('.execution-columns').getByText('完整共享結果', { exact: false }).first();
  await output.waitFor();
  const node = second.locator('.react-flow__node[data-id="output"]');
  const before = await node.evaluate((el) => el.style.transform);
  const bounds = await node.boundingBox();
  assert.ok(bounds);
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await second.mouse.move(x, y);
  await second.mouse.down();
  try {
    await second.mouse.move(x + 52, y + 36, { steps: 8 });
    await second.waitForFunction(
      (old) => document.querySelector('.react-flow__node[data-id="output"]')?.style.transform !== old,
      before,
      { timeout: 5000 },
    );
    assert.ok(await output.isVisible());
    await modify(invite.id);
    await second.getByText('你已無法存取此白板', { exact: true }).waitFor();
  } finally {
    await second.mouse.up();
  }
  await c.getByText('你已無法存取此白板', { exact: true }).waitFor();
  assert.equal(await c.locator('.execution-panel').count(), 0);
  assert.equal(await c.getByText('完整共享結果', { exact: false }).count(), 0);
  for (const p of [c, second]) {
    await p.getByText('你已無法存取此白板', { exact: true }).waitFor();
    assert.equal(await p.locator('.react-flow').count(), 0);
  }
  await pic(c, 'removed');
  await role(C);
  pass('19', '23');
  assert.ok([403, 404].includes((await result(C)).status()));
  assert.ok((await result(B)).ok());
  pass('20');
  await role(B, 'editor');
  await btn(b, '分享').waitFor();
  pass('37');
  await C.context.setOffline(true);
  await wait(400);
  await C.context.setOffline(false);
  await role(C);
  assert.equal(await second.locator('.react-flow').count(), 0);
  pass('21');
  const requests = base + '/access-requests';
  const lookup = '**/api/' + requests;
  const retryLookup = btn(c, '重新查詢申請狀態');
  let releaseLookup;
  const held = new Promise(resolve => { releaseLookup = resolve; });
  const failLookup = async route => {
    if (route.request().method() !== 'GET') return route.continue();
    await held;
    await route.fulfill({ status: 503, json: {} });
  };
  await c.route(lookup, failLookup);
  try {
    await c.reload({ waitUntil: 'domcontentloaded' });
    await c.getByText('正在查詢申請狀態…', { exact: true }).waitFor();
    assert.equal(await btn(c, '申請檢視權限').count(), 0);
  } finally {
    releaseLookup();
  }
  await retryLookup.waitFor();
  await c.unroute(lookup, failLookup);
  await retryLookup.click();
  await btn(c, '申請檢視權限').waitFor();
  await role(C);
  assert.equal(await c.getByText('產品規劃白板').count(), 0);
  pass('22');
  await c.locator('textarea').fill('協助檢視設計進度');
  await c.route(lookup, failLookup);
  await c.evaluate(() => window.dispatchEvent(new Event('overdrive:metadata-invalidated')));
  await retryLookup.waitFor();
  assert.equal(await btn(c, '申請檢視權限').count(), 0);
  await c.unroute(lookup, failLookup);
  await retryLookup.click();
  assert.equal(await c.locator('textarea').inputValue(), '協助檢視設計進度');
  assert.equal((await C.call(requests)).request, null);
  console.log('PASS access request loading, 503, retry and draft retention');
  const otherRequest = await D.call(requests, 'POST', { permission: viewer, reason: '另一筆待審申請' });
  await btn(c, '申請檢視權限').click();
  await btn(c, '取消申請').waitFor();
  await feedback(c, '已送出申請');
  const own = async (x) => (await x.call(requests)).request;
  const decide = (x, id, decision, expected) => x.call(requests + '/' + id, 'POST', { decision }, expected);
  const r = await own(C);
  assert.equal(r.permission, viewer);
  await role(C);
  pass('30');
  await C.call(requests, 'POST', { permission: viewer }, [409]);
  const reviewer = await B.context.newPage();
  reviewer.setDefaultTimeout(11000);
  await reviewer.setViewportSize({ width: 390, height: 844 });
  await reviewer.goto(origin + '/workflows');
  const review = await reviewNotice(reviewer, '產品規劃白板');
  await review.locator('.share-row:focus').filter({ hasText: C.email }).waitFor();
  assert.equal(await btn(review, '核准').count(), 2);
  assert.ok(await review.locator('.share-row:focus').evaluate((el) => {
    const box = el.getBoundingClientRect(), dialog = el.closest('dialog').getBoundingClientRect();
    return box.top >= dialog.top && box.bottom <= dialog.bottom;
  }));
  const firstNotice = (await notices(B, '&filter=requests')).items.find(i => i.requestId === r.id);
  assert.equal(Number(firstNotice.isRead), 1);
  await decide(D, otherRequest.id, 'cancel');
  await btn(review, '關閉').click();
  console.log('PASS focused the selected pending request on mobile without navigating or reviewing another user');
  await dialog.getByText(/協助檢視設計進度/).waitFor();
  await pic(a, 'after');
  for (const [width, height] of [
    [390, 844],
    [820, 1024],
    [1440, 900],
  ]) {
    await a.setViewportSize({ width, height });
    await wait(270);
    await pic(a, 'share-' + width);
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  }
  pass('39');
  const approvals = await Promise.all([A, B].map((x) => decide(x, r.id, 'approve', [200, 409])));
  assert.deepEqual(approvals.map((x) => x.http).sort(), [200, 409]);
  await role(C, 'guest-viewer');
  pass('32', '34');
  assert.equal((await (await result(C)).json()).id, runId);
  assert.ok(JSON.stringify(await (await result(C)).json()).includes('完整共享結果'));
  await btn(c, '重新確認權限').click();
  await btn(c, '唯讀 · 申請編輯權限').click();
  const form = c.getByRole('dialog');
  await btn(form, '申請編輯權限').click();
  await btn(form, '取消申請').waitFor();
  const request = await own(C);
  assert.equal(request.permission, editor);
  await role(C, 'guest-viewer');
  pass('31');
  await reviewNotice(reviewer, '產品規劃白板', 1);
  await feedback(review, '這筆申請已處理或已取消');
  assert.equal(await review.locator('.share-row:focus').count(), 0);
  await btn(review, '關閉').click();
  await reviewNotice(reviewer, '產品規劃白板');
  await btn(review.locator('.share-row:focus'), '拒絕').click();
  await btn(review.getByRole('dialog'), '取消').click();
  assert.equal((await own(C)).id, request.id);
  await btn(review, '拒絕').click();
  await btn(review.getByRole('dialog'), '拒絕').click();
  await feedback(review, '已拒絕存取申請');
  assert.equal(await own(C), null);
  await btn(review, '關閉').click();
  await role(C, 'guest-viewer');
  pass('33');
  await btn(form, '我知道了').click();
  const req = (await C.call(requests, 'POST', { permission: editor })).id;
  await reviewNotice(reviewer, '產品規劃白板');
  assert.equal((await notices(B, '&filter=requests')).items[0].requestId, req);
  await btn(review.locator('.share-row:focus'), '核准').click();
  await feedback(review, '已核准存取申請');
  console.log('PASS processed notification, cancellation, rejection and approval from the review area');
  await role(C, 'guest-editor');
  await c.getByText('你已取得編輯權限').waitFor();
  await btn(c, '我知道了').click();
  await B.context.setOffline(true);
  await b.getByText('網路連線中斷，正在重新連線。', { exact: true }).first().waitFor();
  assert.ok(await btn(b, '執行工作流程').first().isDisabled());
  await B.context.setOffline(false);
  await b.getByText('網路連線中斷，正在重新連線。', { exact: true }).first().waitFor({ state: 'hidden' });
  await role(B, 'editor');
  pass('24');
  const recheck = '**/api/' + base + '/access';
  await b.route(recheck, (route) => route.fulfill({ status: 503, json: {} }));
  await b.evaluate(() => window.dispatchEvent(new Event('overdrive:metadata-invalidated')));
  const temporary = b.getByText('暫時無法確認白板權限，請稍後重試。', { exact: true });
  await temporary.waitFor();
  assert.ok(await btn(b, '執行工作流程').first().isDisabled());
  await b.unroute(recheck);
  await b.evaluate(() => window.dispatchEvent(new Event('overdrive:metadata-invalidated')));
  await temporary.waitFor({ state: 'hidden' });
  await b.locator('.editor-run-button:enabled').waitFor();
  console.log('PASS temporary 503 and recovery');
  const confirmRevoke = async (invitationId, status) => {
    const [response] = await Promise.all([
      a.waitForResponse(res => res.request().method() === 'DELETE' && res.url().includes('/guests/')),
      btn(dialog.getByRole('dialog'), '撤銷邀請').click(),
    ]);
    assert.ok(response.url().endsWith('/guests/' + invitationId));
    assert.equal(response.status(), status);
  };
  const decline = await send(D.email);
  // The recipient declines while a manager still has the original confirmation open.
  await btn(dialog, '撤銷邀請').click();
  await btn(d, '拒絕').click();
  await btn(d.getByRole('dialog'), '取消').click();
  assert.equal((await D.call('board-guest-invitations')).invitations[0].id, decline.id);
  await btn(d, '拒絕').click();
  await btn(d.getByRole('dialog'), '拒絕').click();
  await d.getByText('已拒絕邀請').waitFor();
  await confirmRevoke(decline.id, 409);
  await feedback(dialog, '撤銷邀請失敗。授權狀態已變更，請重新確認。', 'alert');
  await btn(dialog, '撤銷邀請').waitFor({ state: 'hidden' });
  await role(D);
  pass('11');
  const revoked = await send(D.email);
  await btn(dialog, '撤銷邀請').click();
  await confirmRevoke(revoked.id, 200);
  await feedback(dialog, '已撤銷邀請');
  assert.equal(await dialog.locator('.share-feedback[role="alert"]').count(), 0);
  await btn(dialog, '關閉').click();
  await respond(D, revoked.id, 'accept', {}, [404]);
  pass('12');
  const expired = await send(D.email);
  await expire(expired.id);
  await respond(D, expired.id, 'accept', {}, [404]);
  await role(D);
  assert.equal((await D.call('board-guest-invitations')).invitations.some(i => i.id === expired.id), false);
  assert.equal((await D.call(requests)).invitationId, null);
  for (let j = 0; j < 2; j++)
    assert.equal((await notices(D)).items.filter((i) => i.kind === 'board.expired').length, 1);
  pass('13');
  const status = async (x) => (await notices(x)).items.map((i) => i.kind);
  console.log('notices', ...(await Promise.all([A, B, C, D].map(status))).map((x) => x.join(',')));
  for (const kind of ['permission.removed', 'request.approved', 'request.rejected', 'board.invited'])
    assert.ok((await status(C)).includes(kind), kind);
  const cancel = (await D.call(requests, 'POST', { permission: viewer })).id;
  await decide(D, cancel, 'cancel');
  assert.equal(await own(D), null);
  const privateId = (await A.call('projects', 'POST', { name: '私密專案', teamId: team, privacy: 'Private' })).id;
  const restrictedBoard = (await A.call('boards', 'POST', { name: '私人白板', projectId: privateId })).boardId;
  const privatePath = 'boards/' + restrictedBoard + '/access-requests';
  const privReq = await D.call(privatePath, 'POST', { permission: editor });
  // Review a different board from the editor, then return to its normal Share action.
  const privateReview = await reviewNotice(a, '私人白板');
  await btn(privateReview, '核准').click();
  await feedback(privateReview, '核准存取申請失敗。請先確認申請人的私人專案存取資格。', 'alert');
  assert.equal((await D.call(privatePath)).request.id, privReq.id);
  await btn(privateReview, '關閉').click();
  await a.locator('.comment-bell > button:focus').waitFor();
  assert.equal(a.url(), url);
  await A.call(privatePath + '/' + privReq.id, 'POST', { decision: 'approve' }, [403]);
  await D.call('boards/' + restrictedBoard + '/access', 'GET', {}, [403]);
  await btn(a, '分享').click();
  await dialog.getByRole('heading', { name: '分享 · 產品規劃白板', exact: true }).waitFor();
  const box = dialog.getByRole('checkbox', { name: B.email });
  const member = dialog.locator('.share-row').filter({ hasText: B.email });
  assert.equal(await box.isChecked(), true);
  await box.click();
  await btn(dialog.getByRole('dialog'), '取消').click();
  await role(B, 'editor');
  await box.click();
  await btn(dialog.getByRole('dialog'), '移除權限').click();
  await b.getByText('你已無法存取此白板', { exact: true }).waitFor();
  await feedback(review, /管理分享|沒有存取權限|找不到白板/, 'alert');
  assert.equal(await review.locator('.share-row').count(), 0);
  assert.equal(await review.getByText(/產品規劃白板/).count(), 0);
  const removedNotices = (await notices(B, '&filter=requests')).items.filter(i => i.resourceId === board);
  assert.ok(removedNotices.length && removedNotices.every(i => !i.requestId && !i.boardName));
  await btn(review, '關閉').click();
  await reviewer.locator('.comment-bell > button').click();
  await btn(reviewer.locator('.comment-inbox'), '存取申請').click();
  await reviewer.locator('.notice-body').filter({ hasText: '收到白板存取申請' }).first().click();
  await feedback(reviewer.locator('.comment-inbox'), '你目前無法審核', 'alert');
  assert.equal(await review.count(), 0);
  await reviewer.close();
  console.log('PASS private review denial and revoked reviewer cannot read the review area');
  await member.locator('select:disabled').waitFor();
  assert.equal(await member.locator('select').inputValue(), '');
  await box.click();
  await member.locator('select:enabled').waitFor();
  assert.equal(await box.isChecked(), true);
  await role(B, 'editor');
  await b.reload();
  await btn(b, '分享').waitFor();
  console.log('PASS private ACL and cancel/confirm/uncheck');
  await D.call('auth/logout', 'POST');
  await d.goto(origin + '/login');
  const offline = await send(D.email);
  const loginD = async () => {
    await d.locator('#registration-email').fill(D.email);
    await d.locator('#registration-password').fill(D.password);
    await btn(d, '登入').click();
    await d.getByRole('status').filter({ hasText: '重新進入白板' }).waitFor();
  };
  await loginD();
  await d.goto(origin + '/workflows');
  await btn(d, '接受並開啟白板').waitFor();
  await d.locator('.comment-bell > button').click();
  await d
    .getByText(/收到白板邀請/)
    .first()
    .waitFor();
  pass('28');
  // Two tabs race to accept. The second response must not create another grant.
  const otherTab = await D.context.newPage();
  await otherTab.goto(origin + '/workflows');
  await btn(otherTab, '接受並開啟白板').waitFor();
  const both = await Promise.all(
    [d, otherTab].map((page) =>
      page.evaluate(
        async ({ account, id }) => {
          const response = await fetch('/backend/api/board-guest-invitations/' + id + '/accept', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ expectedAccountId: account }),
          });
          return { http: response.status };
        },
        { account: D.id, id: offline.id },
      ),
    ),
  );
  assert.ok(both.every((r) => [200, 404, 409].includes(r.http)));
  assert.equal(both.filter((x) => x.http === 200).length, 1);
  await role(D, 'guest-viewer');
  await modify(offline.id);
  await role(D);
  const reqB = (await B.call('notifications?account=' + B.id + '&filter=permissions')).items;
  assert.ok(reqB.every((i) => i.kind.startsWith('permission.')));
  assert.ok(reqB.some((i) => i.kind === 'permission.viewer'));
  assert.ok(reqB.some((i) => i.kind === 'permission.editor'));
  console.log('PASS simultaneous acceptance and filters');
  await B.call('auth/logout', 'POST');
  await b.getByText('登入已過期，請重新登入。', { exact: true }).first().waitFor();
  pass('25');

  // Project and individual grants are independent. Only the final loss should remove access.
  await A.call(base + '/sharing', 'PUT', {
    accessMode: '團隊成員皆可存取',
    allowedMemberIds: [],
    memberPermissions: [],
  });
  await external(viewer);
  await role(D, 'guest-viewer');
  const direct = await send(D.email);
  assert.equal((await D.call('board-guest-invitations')).invitations[0].projectName, '夏季產品企劃');
  await respond(D, direct.id);
  await modify(direct.id, editor);
  await role(D, 'guest-editor');
  await modify(direct.id);
  await role(D, 'guest-viewer');
  assert.equal((await status(D))[0], 'permission.viewer');
  await A.call('projects/' + projectId + '/members', 'PUT', { members: [] });
  await role(D);
  assert.equal((await status(D))[0], 'permission.removed');
  console.log('PASS surviving project grant and final inherited revocation');
  await D.call('auth/logout', 'POST');
  await d.goto(origin + '/login');
  await loginD();
  await d.goto(url);
  await btn(d, '申請檢視權限').waitFor();
  await role(D);
  assert.equal(await d.locator('.react-flow').count(), 0);
  assert.ok([403,404].includes((await result(D)).status()));
  console.log('PASS no restored board or run access on re-login after final revocation');

  // A real account switch in another tab must still clear the old manager's UI.
  const switched = await browser.newContext({ storageState: await A.context.storageState() });
  try {
    switched.setDefaultTimeout(11000);
    const original = await switched.newPage();
    await original.goto(url);
    await btn(original, '分享').click();
    await original.locator('.board-sharing-dialog .share-row').first().waitFor();
    await switched.addCookies(await D.context.cookies(origin));
    const changed = await switched.newPage();
    await changed.goto(origin + '/workflows');
    await original.waitForFunction(id => localStorage.getItem('overdrive:registered-account-id') === id, D.id);
    await original.locator('.board-sharing-dialog').waitFor({ state: 'detached' });
    await original.locator('.react-flow').first().waitFor({ state: 'hidden' });
    assert.equal(await btn(original, '分享').count(), 0);
  } finally {
    await switched.close();
  }
  console.log('PASS switching accounts in another tab removes the previous manager’s dialog and canvas');

  assert.deepEqual(errors, []);
}
