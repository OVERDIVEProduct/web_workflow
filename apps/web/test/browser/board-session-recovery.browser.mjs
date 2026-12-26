// Run from the repository root with Node, Chrome and MySQL 8.4 installed.
// node apps/web/test/browser/board-session-recovery.browser.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createServer as createVite } from 'vite';
import { schemaChecksum, schemaContract, schemaVersion } from '../../../api/src/schemaContract.js';
import { tools84, withTemporaryMysql } from '../../../../scripts/database/local-backup.mjs';

const host = '127.0.0.1';
const board = 'board-1766000000000-s14seedteamrestricted';
const access = '/backend/api/boards/' + board + '/access';
const timeout = 25_000;

async function freePort() {
  const server = createServer().listen(0, host);
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(done => server.close(done));
  return port;
}

// withTemporaryMysql verifies the private datadir, version and port before calling us.
await withTemporaryMysql(tools84(), async ({ db, options, uuid, scratch }) => {
  const base = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: scratch, TMP: scratch,
    NODE_ENV: 'development', OVERDRIVE_DIAGNOSTICS: '0' };
  for (const table of schemaContract.tables) await db.query(table.ddl);
  await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',
    [schemaVersion, schemaChecksum]);
  const secret = randomUUID() + 'Aa1!';
  const password = 'Aa1' + randomBytes(10).toString('hex');
  try {
    await db.query("CREATE USER 'probe'@'127.0.0.1' IDENTIFIED BY ?", [secret]);
    await db.query("GRANT ALL ON overdrive.* TO 'probe'@'127.0.0.1'");
  } catch { throw Error('Cannot provision isolated API user'); }
  const seed = spawnSync(process.execPath, ['seeds/seed.js', 'seed'], { windowsHide: true, stdio: 'ignore',
    timeout: 30_000, env: { ...base, MYSQL_SEED_HOST: host, MYSQL_SEED_PORT: String(options.port),
      MYSQL_SEED_DATABASE: options.database, MYSQL_SEED_USER: options.user, MYSQL_SEED_PASSWORD: options.password,
      MYSQL_SEED_ISOLATED: 'YES', MYSQL_SEED_SERVER_UUID: uuid, SEED_TEST_PASSWORD: password,
      MYSQL_SEED_SERVER_PUBLIC_KEY_PATH: resolve(scratch, 'data/public_key.pem') } });
  assert.equal(seed.status, 0, 'Isolated seed failed');

  const [api, execution, web] = await Promise.all([freePort(), freePort(), freePort()]);
  const endpoint = port => 'http://' + host + ':' + port;
  const origin = endpoint(web);
  const env = { ...base, MYSQL_HOST: host, MYSQL_PORT: String(options.port), MYSQL_DATABASE: options.database,
    MYSQL_USER: 'probe', MYSQL_PASSWORD: secret, MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL: 'true',
    API_BIND_HOST: host, EXECUTION_BIND_HOST: host, PORT: String(api), API_PORT: String(execution),
    API_CORS_ORIGIN: origin, OVERDRIVE_BOARD_ALLOWED_ORIGINS: origin, EXECUTION_ALLOWED_ORIGINS: origin,
    GOOGLE_COOKIE_SECURE: 'false' };
  const services = [];
  async function start(name, port) {
    const child = spawn(process.execPath, [resolve('apps/api/src/' + name + '.js')], {
      cwd: scratch, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env,
    });
    services.push({ child, exit: once(child, 'exit') });
    let ready = false;
    child.stdout.on('data', data => { if (String(data).includes(endpoint(port))) ready = true; });
    for (let i = 0; !ready && child.exitCode === null && i < 150; i++) await wait(100);
    assert(ready, 'Isolated service did not start: ' + name);
  }
  let vite, browser;
  try {
    await start('server', api);
    await start('executionServer', execution);
    process.env.OVERDRIVE_MAIN_API_PROXY_TARGET = endpoint(api);
    process.env.OVERDRIVE_EXECUTION_API_PROXY_TARGET = endpoint(execution);
    vite = await createVite({ root: resolve('apps/web'), envDir: false, envFile: false,
      configLoader: 'runner', cacheDir: resolve(scratch, 'vite'), logLevel: 'silent',
      server: { host, port: web, strictPort: true, hmr: false, watch: null } });
    await vite.listen();
    browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking',
      '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1'] });
    await verify(browser, origin, password, db);
  } finally {
    for (const { child } of services) if (child.exitCode === null) child.kill();
    await Promise.all([browser?.close(), vite?.close(), ...services.map(({ exit }) => exit)]);
  }
});

async function verify(browser, origin, password, db) {
  async function login(account, context) {
    if (!context) {
      context = await browser.newContext({ locale: 'zh-TW', viewport: { width: 1400, height: 900 } });
      await context.route('**/*', route => route.request().url().startsWith(origin + '/')
        ? route.continue() : route.abort());
    }
    const tab = await context.newPage();
    await tab.goto(origin + '/login');
    await tab.locator('#registration-email').fill('s14-seed-' + account + '@example.test');
    try { await tab.locator('#registration-password').fill(password); }
    catch { throw Error('Cannot fill isolated login form'); }
    const response = tab.waitForResponse(r => r.url().endsWith('/account/verify'));
    await tab.getByRole('button', { name: '登入', exact: true }).click();
    const verified = await response;
    assert.equal(verified.status(), 200);
    await tab.waitForFunction(id => localStorage.getItem('overdrive:registered-account-id') === id,
      (await verified.json()).id);
    return tab;
  }

  const add = page => page.getByRole('button', { name: '新增設定資料' });
  const saved = page => page.locator('.editor-durability-status[data-saved=true]');
  async function editable(page) {
    await expect(saved(page)).toBeVisible({ timeout });
    await expect(add(page)).toBeEnabled({ timeout });
  }
  const owner = await login('alice');
  const editor = await login('bob');
  const runs = [];
  // Disconnect only the run stream to exercise its HTTP fallback without breaking Yjs.
  await owner.addInitScript(() => {
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        if (this.url.endsWith('/run-events')) window.dropRunStream = () => this.close();
      }
    };
  });
  owner.on('websocket', socket => {
    if (socket.url().endsWith('/run-events')) socket.on('framereceived', ({ payload }) => {
      if (JSON.parse(String(payload)).type === 'run.ready') runs.push(socket);
    });
  });
  for (const page of [owner, editor]) {
    await page.goto(origin + '/workflows/' + board);
    await editable(page);
  }
  const activeRuns = () => runs.filter(ws => !ws.isClosed()).length;
  await expect.poll(activeRuns, { timeout }).toBe(1);
  console.log('PASS owner, editor and initial run stream');
  const initial = runs.at(-1);
  let navigations = 0;
  owner.on('framenavigated', frame => { if (frame === owner.mainFrame()) navigations++; });
  await owner.getByRole('button', { name: '新增便條紙', exact: true }).click();
  await owner.locator('.react-flow__pane').click({ position: { x: 500, y: 240 } });
  const note = '.react-flow__node .annotation-sticky';
  await expect(editor.locator(note)).toBeVisible({ timeout });
  await owner.locator(note).dblclick();
  const draft = owner.locator('.sticky-note-input');
  const text = '保留這段尚未送出的便條紙草稿';
  await draft.fill(text);
  await login('alice', owner.context());
  await owner.bringToFront();
  await expect.poll(() => initial.isClosed(), { timeout }).toBe(true);
  await expect.poll(activeRuns, { timeout }).toBe(1);
  await expect(draft).toHaveValue(text);
  await expect(editor.locator(note)).not.toContainText(text);
  await draft.press('Control+Enter');
  await expect(editor.locator(note)).toContainText(text, { timeout });
  console.log('PASS same-account recovery preserves draft until explicit save');
  if (!await add(owner).isVisible()) await owner.getByRole('button', { name: '節點工具', exact: true }).click();
  await editable(owner);
  const before = await owner.locator('.react-flow__node').evaluateAll(nodes => nodes.map(n => n.dataset.id));
  await add(owner).click();
  const id = await owner.waitForFunction(ids => Array.from(document.querySelectorAll('.react-flow__node'),
    n => n.dataset.id).find(id => !ids.includes(id)), before);
  const node = '.react-flow__node[data-id="' + await id.jsonValue() + '"]';
  await expect(editor.locator(node)).toBeVisible({ timeout });
  await editable(owner);
  assert.equal(navigations, 0);
  console.log('PASS same-account sign-in in another tab, run events, persisted peer edit without reload');

  const focus = page => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  async function failOnceOnFocus(page, url, status) {
    let failed = false;
    const restored = page.waitForResponse(r => {
      if (r.url() !== url) return false;
      if (r.status() === status) failed = true;
      return failed && r.ok();
    });
    await page.route(url, route => route.fulfill({ status, json: {} }), { times: 1 });
    await focus(page);
    await restored;
    await editable(page);
  }
  const denied = async page => {
    await expect(page.locator('h2[role=alert]')).toBeVisible({ timeout });
    await expect(add(page)).toHaveCount(0);
    await expect(page.locator('.react-flow__node')).toHaveCount(0);
  };
  const live = origin + '/api/boards/' + board + '/runs/live';
  let rejected = false, checked = false;
  const resumed = owner.waitForResponse(r => {
    if (r.url() === live && r.status() === 403) rejected = true;
    if (rejected && r.url() === origin + access && r.ok()) checked = true;
    return checked && r.url() === live && r.ok();
  });
  await owner.route(live, route => route.fulfill({ status: 403, json: {} }), { times: 1 });
  await owner.evaluate(() => window.dropRunStream());
  await resumed;
  await expect.poll(activeRuns, { timeout }).toBe(1);
  await editable(owner);
  console.log('PASS run stream disconnect and HTTP 403, access and subscription restored');

  for (const status of [401, 403, 404, 503]) {
    await failOnceOnFocus(owner, origin + access, status);
    await expect(owner.locator(node)).toBeVisible();
    assert.equal(navigations, 0);
    console.log('PASS transient access failure', status);
  }

  await owner.route(origin + access, route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await focus(owner);
  const retry = owner.getByRole('status').getByRole('button', { name: '重新確認權限' });
  await expect(retry).toBeVisible();
  await expect(add(owner)).not.toBeEnabled();
  await retry.click();
  await editable(owner);
  assert.equal(navigations, 0);
  console.log('PASS manual retry after 503 restores editing without reload');

  await owner.context().setOffline(true);
  await expect(add(owner)).not.toBeEnabled({ timeout });
  await owner.context().setOffline(false);
  await editable(owner);
  await expect(owner.locator(node)).toBeVisible();
  assert.equal(navigations, 0);
  console.log('PASS offline pauses editing, online resumes with peer data');

  let denials = 0;
  await owner.route(origin + access, route => {
    denials++;
    return route.fulfill({ status: 403, json: {} });
  });
  await focus(owner);
  await denied(owner);
  assert(denials >= 2, 'Persistent denial must be confirmed');
  console.log('PASS persistent denial');
  await owner.unroute(origin + access);
  await owner.reload();
  await editable(owner);
  // Bob can edit this board under his own account, but never through Alice's stale tab.
  const oldCanvas = await owner.locator('.react-flow').first().elementHandle();
  const newRole = owner.waitForResponse(async r => r.url() === origin + access && r.ok()
    && (await r.json()).accessRole === 'editor');
  await login('bob', owner.context());
  await owner.bringToFront();
  await newRole;
  await editable(owner);
  assert.equal(await oldCanvas.evaluate(element => element.isConnected), false);
  console.log('PASS eligible new member gets a fresh editor with own role');

  await login('dave', owner.context());
  await owner.bringToFront();
  await denied(owner);
  assert([403, 404].includes((await owner.request.get(origin + access)).status()));
  console.log('PASS new member without access cannot write through stale tab');

  const [result] = await db.execute(`UPDATE board_member_rules SET is_allowed=0
    WHERE board_id=? AND is_allowed=1 AND user_id=(SELECT id FROM user_accounts WHERE email=?)`,
    [board, 's14-seed-bob@example.test']);
  assert.equal(result.affectedRows, 1);
  await focus(editor);
  await denied(editor);
  assert([403, 404].includes((await editor.request.get(origin + access)).status()));
  console.log('PASS revoked editor lost access');

  const probe = await login('alice');
  await probe.goto(origin + '/workflows/' + board);
  await editable(probe);
  const canvas = await probe.locator('.react-flow').first().elementHandle();
  const session = origin + '/backend/api/auth/board-session';
  await failOnceOnFocus(probe, session, 401);
  assert.equal(await canvas.evaluate(el => el.isConnected), true, 'Focus 401 unmounted the board');
  console.log('PASS transient board-session 401 preserves editor on focus');

  await probe.context().clearCookies();
  await focus(probe);
  await expect(probe.locator('.react-flow')).toHaveCount(0, { timeout });
  await expect(add(probe)).toHaveCount(0);
  assert.equal((await probe.request.get(origin + access)).status(), 401);
  console.log('PASS missing login cookie blocks the editor');
}
