import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';

const origin = process.env.S14_GATEWAY_URL || 'http://127.0.0.1:43956';
const password = process.env.S14_SEED_TEST_PASSWORD;
if (!password) throw new Error('S14_SEED_TEST_PASSWORD is required for isolated Seed accounts');
const boardId = 'board-1766000000000-s14seedteamopen';
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
try {
  const users = ['alice', 'bob', 'carol', 'dave'];
  const pages = await Promise.all(users.map(async () => (await browser.newContext()).newPage()));
  for (let index = 0; index < users.length; index++) {
    const page = pages[index];
    await page.goto(`${origin}/login`);
    await page.locator('#registration-email').fill(`s14-seed-${users[index]}@example.test`);
    await page.locator('#registration-password').fill(password);
    await page.getByRole('button', { name: '登入', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '重新進入白板' }).waitFor({ timeout: 15000 });
  }
  const sockets = [];
  for (const page of pages) {
    page.on('websocket', socket => sockets.push(socket.url()));
    page.on('response', response => { if (response.url().includes(`/api/boards/${boardId}`) && response.status() >= 400) void response.json().then(body => console.log('board HTTP:', response.status(), body.error)).catch(() => {}); });
  }
  await Promise.all(pages.map(page => page.goto(`${origin}/workflows/${boardId}`)));
  for (const [index, page] of pages.slice(0, 2).entries()) {
    try { await page.getByText('MySQL 已確認儲存', { exact: false }).waitFor({ timeout: 15000 }); }
    catch (error) { console.log(`${users[index]} board state:`, (await page.locator('body').innerText()).slice(0, 900)); throw error; }
  }
  await pages[2].locator('.react-flow').waitFor();
  await pages[2].getByText('檢視者（唯讀）').waitFor({ timeout: 15000 });
  await pages[3].getByText('無法確認此白板的伺服器讀取權限', { exact: false }).waitFor({ timeout: 15000 });
  for (let index = 0; index < pages.length; index++) {
    const [status, role] = await pages[index].evaluate(async id => { const response = await fetch(`/backend/api/boards/${id}/access`); const body = await response.json(); return [response.status, body.accessRole]; }, boardId);
    assert.equal(status, index === 3 ? 403 : 200);
    if (index < 3) assert.equal(role, ['owner', 'editor', 'viewer'][index]);
  }
  assert.ok(sockets.some(url => url.includes('/collab/')), 'formal board WebSocket missing');
  const [alice, bob, carol] = pages;
  const previousIds = await alice.locator('.react-flow__node').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-id')));
  await alice.getByRole('button', { name: '新增設定資料' }).click();
  let added;
  try { added = await alice.waitForFunction(ids => [...document.querySelectorAll('.react-flow__node')]
    .map(node => node.getAttribute('data-id')).find(id => id && !ids.includes(id)), previousIds); }
  catch (error) { console.log('node add state:', previousIds.length, await alice.locator('.react-flow__node').count(), (await alice.locator('body').innerText()).slice(0, 500)); throw error; }
  const nodeId = await added.jsonValue();
  const node = alice.locator(`.react-flow__node[data-id="${nodeId}"]`);
  await node.waitFor();
  assert.ok(nodeId);
  const bobNode = bob.locator(`.react-flow__node[data-id="${nodeId}"]`);
  const carolNode = carol.locator(`.react-flow__node[data-id="${nodeId}"]`);
  await bobNode.waitFor({ timeout: 15000 });
  await carolNode.waitFor({ timeout: 15000 });
  const before = await bobNode.getAttribute('style');
  const viewerBefore = await carolNode.getAttribute('style');
  const box = await node.boundingBox();
  assert.ok(box);
  await alice.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await alice.mouse.down();
  await alice.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 40, { steps: 8 });
  await alice.mouse.up();
  await bob.waitForFunction(([id, prior]) => document.querySelector(`.react-flow__node[data-id="${id}"]`)?.getAttribute('style') !== prior, [nodeId, before]);
  try { await carol.waitForFunction(([id, prior]) => document.querySelector(`.react-flow__node[data-id="${id}"]`)?.getAttribute('style') !== prior, [nodeId, viewerBefore]); }
  catch (error) { console.log('move styles:', await node.getAttribute('style'), await bobNode.getAttribute('style'), await carolNode.getAttribute('style')); throw error; }
  await alice.getByText('MySQL 已確認儲存', { exact: false }).waitFor({ timeout: 15000 });
  await pages[1].reload();
  await pages[1].getByText('MySQL 已確認儲存', { exact: false }).waitFor({ timeout: 15000 });
  await pages[1].locator(`.react-flow__node[data-id="${nodeId}"]`).waitFor();
  const projectBoardId = 'board-1766000000000-s14seedprojectprivate';
  await Promise.all(pages.map(page => page.goto(`${origin}/workflows/${projectBoardId}`)));
  await pages[0].getByText('MySQL 已確認儲存', { exact: false }).waitFor({ timeout: 15000 });
  for (const page of pages.slice(1)) await page.getByText('無法確認此白板的伺服器讀取權限', { exact: false }).waitFor({ timeout: 15000 });
  await alice.goto(`${origin}/workflows/board-1766000000000-s14seedpersonal`);
  try { await alice.getByText('MySQL 已確認儲存', { exact: false }).waitFor({ timeout: 15000 }); }
  catch (error) { console.log('personal board state:', (await alice.locator('body').innerText()).slice(0, 950)); throw error; }
  assert.equal(await alice.locator('.react-flow__node').count(), 3);
  await alice.getByRole('button', { name: '新增留言' }).click();
  await alice.getByRole('button', { name: '在白板選擇留言位置' }).click({ position: { x: 350, y: 250 } });
  const commentBody = `S14 browser review comment ${randomUUID().slice(0, 8)}`;
  await alice.getByRole('textbox', { name: '輸入留言內容...' }).fill(commentBody);
  await alice.getByRole('button', { name: '送出留言' }).click();
  await alice.getByText(commentBody).waitFor({ timeout: 15000 });
  await alice.reload();
  await alice.getByRole('button', { name: '白板留言' }).click();
  await alice.getByText(commentBody).waitFor({ timeout: 15000 });
  const personalUrl = `${origin}/workflows/board-1766000000000-s14seedpersonal`;
  await Promise.all([bob, carol, pages[3]].map(page => page.goto(personalUrl)));
  await carol.getByText('檢視者（唯讀）').waitFor({ timeout: 15000 });
  for (const page of [bob, pages[3]]) await page.getByText('無法確認此白板的伺服器讀取權限', { exact: false }).waitFor({ timeout: 15000 });
  const started = alice.waitForResponse(response => response.url().includes('/api/boards/board-1766000000000-s14seedpersonal/runs') && response.request().method() === 'POST');
  await alice.getByRole('button', { name: 'Execute Workflow' }).click();
  const execution = await started;
  assert.ok(execution.ok(), `workflow execution HTTP ${execution.status()}`);
  console.log('formal team/private project ACL, node sync, MySQL persistence, comment reload, and seeded workflow execution passed');
} finally {
  await browser.close();
}
