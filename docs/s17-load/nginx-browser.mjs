import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { setTimeout as delay } from 'node:timers/promises';

const origin = 'http://127.0.0.1:44877';
const boardId = 'board-1766000000000-s14seedteamrestricted';
const runPath = '/api/boards/' + boardId + '/runs';
const password = process.env.S17_BROWSER_PASSWORD;
assert(password);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
try {
  const contexts = await Promise.all(Array.from({ length: 3 }, () => browser.newContext()));
  const pages = await Promise.all(contexts.map(context => context.newPage()));
  const events = pages.map(() => []);
  const requests = pages.map(() => []);
  let viewerSocket;
  let blockViewer = false;
  await pages[2].routeWebSocket('**/run-events', socket => {
    if (blockViewer) { socket.close({code:1013}); return; }
    viewerSocket = socket;
    socket.connectToServer();
  });
  await Promise.all(pages.map(async (page, i) => {
    page.on('websocket', socket => {
      const path = new URL(socket.url()).pathname;
      events[i].push(['open', path]);
      socket.on('framereceived', frame => {
        if (path.endsWith('/run-events')) events[i].push([JSON.parse(frame.payload.toString()).type, path]);
      });
      socket.on('close', () => events[i].push(['close', path]));
    });
    page.on('request', req => { if (new URL(req.url()).pathname === runPath + '/live') requests[i].push(Date.now()); });
    await page.goto(origin + '/login');
    await page.locator('#registration-email').fill('s14-seed-' + ['alice','bob','carol'][i] + '@example.test');
    await page.locator('#registration-password').fill(password);
    await page.getByRole('button', { name: '登入', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '重新進入白板' }).waitFor();
    await page.goto(origin + '/workflows/' + boardId);
    await page.getByText('MySQL 已確認儲存', { exact: false }).waitFor();
  }));
  const [a,b,c] = pages;
  const nodes = page => page.locator('.react-flow__node').evaluateAll(all => all.map(n => n.getAttribute('data-id')));
  async function addNode(page, name) {
    const before = await nodes(page);
    await page.getByRole('button', { name, exact: true }).click();
    const id = await (await page.waitForFunction(prior => [...document.querySelectorAll('.react-flow__node')]
      .map(node => node.getAttribute('data-id')).find(id => !prior.includes(id)), before)).jsonValue();
    for (const peer of pages) await peer.locator('.react-flow__node[data-id="' + id + '"]').waitFor();
    await page.getByText('MySQL 已確認儲存', { exact: false }).waitFor();
    return id;
  }
  const existing = await (await a.request.get(origin + "/backend/api/boards/" + boardId)).json(); const triggerId = existing.graph.nodes.find(node => node.type === "manualTrigger")?.id ?? await addNode(a, "新增手動觸發節點");
  async function run(page, expected) {
    const state = await (await page.request.get(origin + "/backend/api/boards/" + boardId)).json(); const expectedVersion = { boardRevision: state.board.revision, workflowRevision: state.moduleRevisions.workflow }; const response = await page.request.post(origin + runPath, { headers: { origin }, data: { triggerId, expectedVersion } });
    assert.equal(response.status(), expected, await response.text());
    return response.json();
  }
  const first = await run(a, 202);
  await addNode(b, '新增設定資料');
  const second = await run(b, 202);
  await run(c, 403);
  for (const {runId} of [first, second]) {
    await c.waitForFunction(async url => (await (await fetch(url)).json()).status === 'success', runPath + '/' + runId);
    const result = await c.request.get(origin + runPath + '/' + runId);
    assert.equal(result.status(), 200);
    assert((await result.json()).nodeRuns.length > 0);
  }
  console.log('three members: two execute, viewer forbidden to execute, shared results and MySQL-backed peer edits');
  // Let the final run invalidation fetch settle before measuring idle polling.
  await delay(6000);
  const beforeIdle = requests.map(r => r.length);
  await delay(95_000);
  const idlePolls = requests.map((r,i) => r.length - beforeIdle[i]);
  assert(events.every(log => log.some(([event]) => event === 'run.heartbeat')));
  assert(events.every(log => !log.some(([event, path]) => event === 'close' && path.includes('/collab/'))));
  assert.deepEqual(idlePolls, [0,0,0]);
  console.log('95 s Nginx idle: all heartbeats received, Yjs remained open, fixed REST polls', idlePolls);
  blockViewer = true;
  assert(viewerSocket);
  viewerSocket.close({code:1013});
  const beforeFallback = requests[2].length;
  await delay(6500);
  assert(requests[2].length > beforeFallback);
  assert(await addNode(b, '新增設定資料'));
  blockViewer = false;
  const deadline = Date.now() + 45_000;
  while (events[2].filter(([event]) => event === 'run.ready').length < 2 && Date.now() < deadline) await delay(250);
  assert(events[2].filter(([event]) => event === 'run.ready').length >= 2);
  await c.reload();
  await c.getByText('MySQL 已確認儲存', { exact: false }).waitFor();
  console.log('viewer run-event disconnect: REST fallback, Yjs edits, run stream reconnect and reload verified');
} finally {
  await browser.close();
}
