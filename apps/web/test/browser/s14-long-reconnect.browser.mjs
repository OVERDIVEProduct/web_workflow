import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const origin = process.env.S14_GATEWAY_URL || 'http://127.0.0.1:43956';
const password = process.env.S14_SEED_TEST_PASSWORD;
if (!password) throw Error('S14_SEED_TEST_PASSWORD is required');
const boardId = 'board-1766000000000-s14seedteamopen';
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
try {
  const contexts = await Promise.all([0, 1].map(() => browser.newContext()));
  const pages = await Promise.all(contexts.map(context => context.newPage()));
  const sockets = pages.map(() => []);
  for (const [index, page] of pages.entries()) {
    page.on('websocket', socket => sockets[index].push(socket));
    await page.goto(`${origin}/login`);
    await page.locator('#registration-email').fill(`s14-seed-${['alice', 'bob'][index]}@example.test`);
    await page.locator('#registration-password').fill(password);
    await page.getByRole('button', { name: '登入', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '重新進入白板' }).waitFor({ timeout: 15000 });
    await page.goto(`${origin}/workflows/${boardId}`);
    await page.getByText('MySQL 已確認儲存', { exact: false }).waitFor({ timeout: 15000 });
  }
  const [alice, bob] = pages;
  assert.ok(sockets.every(group => group.some(socket => socket.url().includes('/collab/'))));
  // Nginx's proxy_read_timeout is 90 s. The shorter retry mode is for the restart segment.
  const idleMs = Number(process.env.S14_IDLE_MS ?? 95_000);
  await new Promise(resolve => setTimeout(resolve, idleMs));
  for (const page of pages) await page.getByText('MySQL 已確認儲存', { exact: false }).waitFor({ timeout: 20000 });
  const ids = await alice.locator('.react-flow__node').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-id')));
  await alice.getByRole('button', { name: '新增設定資料' }).click();
  const added = await alice.waitForFunction(prior => [...document.querySelectorAll('.react-flow__node')]
    .map(node => node.getAttribute('data-id')).find(id => id && !prior.includes(id)), ids);
  const nodeId = await added.jsonValue();
  await bob.locator(`.react-flow__node[data-id="${nodeId}"]`).waitFor({ timeout: 15000 });
  await alice.getByText('MySQL 已確認儲存', { exact: false }).waitFor({ timeout: 15000 });
  console.log(`formal board: ${idleMs} ms idle, two editor sync and MySQL save passed`);

  const isolatedContainer = process.env.S14_MAIN_API_CONTAINER;
  assert.match(isolatedContainer || '', /^overdrive-s14-full-audit-\d+-api-1$/);
  const priorSocket = sockets[1].filter(socket => socket.url().includes('/collab/') && !socket.isClosed()).at(-1);
  assert.ok(priorSocket, 'Bob has no active collaboration WebSocket before interruption');
  const closed = new Promise(resolve => priorSocket.once('close', resolve));
  execFileSync('docker', ['stop', isolatedContainer], { stdio: 'ignore', timeout: 30000 });
  try {
    await Promise.race([closed, new Promise((_resolve,reject) => setTimeout(() => reject(Error('WebSocket did not close when isolated Main API stopped')), 30000))]);
  } finally {
    execFileSync('docker', ['start', isolatedContainer], { stdio: 'ignore', timeout: 30000 });
  }
  await bob.getByText('MySQL 已確認儲存', { exact: false }).waitFor({ timeout: 30000 });
  const afterIdle = await alice.locator('.react-flow__node').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-id')));
  await alice.getByRole('button', { name: '新增設定資料' }).click();
  const offlineAdded = await alice.waitForFunction(prior => [...document.querySelectorAll('.react-flow__node')]
    .map(node => node.getAttribute('data-id')).find(id => id && !prior.includes(id)), afterIdle);
  const offlineNodeId = await offlineAdded.jsonValue();
  await alice.getByText('MySQL 已確認儲存', { exact: false }).waitFor({ timeout: 15000 });
  await bob.locator(`.react-flow__node[data-id="${offlineNodeId}"]`).waitFor({ timeout: 30000 });
  await bob.getByText('MySQL 已確認儲存', { exact: false }).waitFor({ timeout: 30000 });
  await bob.reload();
  await bob.locator(`.react-flow__node[data-id="${offlineNodeId}"]`).waitFor({ timeout: 15000 });
  console.log('formal board: isolated Main API restart, WS reconnect, peer update and reload passed');
} finally {
  await browser.close();
}
