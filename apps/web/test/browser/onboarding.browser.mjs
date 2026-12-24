import { transport } from "./board-lock-support.mjs";
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.BASE_URL ?? 'http://localhost:5195';
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
let stage = 'home', failed = false, submissions = 0;
const user = { id: 'ab588a01-751e-4875-b847-228682793457', displayName: 'Tour', email: 'tour@example.org' };
async function open(context, path = '/dashboard') {
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror', e => console.error(e.message));
  await page.route('**/backend/**', async route => {
    const req = route.request(), url = new URL(req.url()).pathname;
    let json = {};
    const role = path.split("-").pop(), id = 'board-' + role;
    if (url.endsWith('/boards/'+id)) json = {board:{id,name:'Test',accessRole:role,
      metadata:{creationMode:role==='owner'?'n8n':'心智圖'}},graph:{nodes:[],edges:[]},moduleRevisions:{canvas:0,workflow:0}};
    if (url.endsWith('/access')) json = {accountId:user.id,boardId:id,accessRole:role,projectId:null,directTeamId:null};
    if (url.endsWith('/sharing')) json = {accountId:user.id};
    if (url.endsWith('/account/session')) json = user;
    if (url.endsWith('/board-session')) json = {kind:'member', principalId:user.id, canCreateServer:true, personal:true};
    if (url.endsWith('/boards')) {
      if (req.method() === 'POST') {
        submissions++;
        assert.equal(req.postDataJSON().metadata.creationMode,'n8n');
        return route.fulfill({status:500,json:{}});
      }
      json = {boards:[]};
    }
    if (url.endsWith('/account/onboarding')) {
      if (req.method() === 'PUT') {
        if (failed) return route.fulfill({status:500,json:{}});
        stage = {home:'create',create:'waiting',editor:stage === 'skip_editor' ? 'home_skip_done' : 'done',skip_home:'home_skip_wait',skip_editor:stage === 'skip_editor' ? 'home_skip_no' : 'editor_skipped'}[req.postDataJSON().action];
      }
      json = {stage};
    }
    await route.fulfill({json});
  });
  await page.goto(base + path);
  return page;
}
async function finish(page, count) {
  const card = page.locator('.tour-card');
  for (let i=1;i<=count;i++) {
    await card.waitFor();
    assert.equal(await card.locator('strong').textContent(), i+' / '+count);
    const box = await card.boundingBox(), size = page.viewportSize();
    assert.ok(box.x>=0 && box.y>=0 && box.x+box.width<=size.width && box.y+box.height<=size.height);
    if (await page.locator('.tour-ring').isVisible()) {
      const r = await page.locator('.tour-ring').boundingBox();
      assert.ok(box.x+box.width<=r.x || box.x>=r.x+r.width || box.y+box.height<=r.y || box.y>=r.y+r.height, await card.innerText());
    }
    await card.getByText(i===count?'完成':'下一步',{exact:true}).click();
  }
  await card.waitFor({state:'hidden'});
}
try {
  const editorContext = await browser.newContext({viewport:{width:1440,height:900}});
  await editorContext.route('**/src/features/workflow/collaboration/useCollaborativeWorkflow.ts*', transport);
  await editorContext.addInitScript(() => {
    sessionStorage.setItem('seed', JSON.stringify({nodes:[],edges:[]}));
    sessionStorage.setItem('mockReceipts','1');
  });
  for (const role of ['owner','editor','viewer']) {
    stage = 'editor';
    const editor = await open(editorContext, '/workflows/board-' + role);
    const tour = editor.locator('.tour-card');
    await tour.waitFor();
    const version = await editor.evaluate(() => window.documentVersion());
    const titles = [];
    while (titles.length < 11) {
      titles.push(await tour.locator('h2').innerText());
      if (titles.length === 2) {
        await editor.locator(".editor-dock").evaluate(node => node.style.translate = "0 -24px");
        await editor.waitForTimeout(350);
        const target = await editor.locator(".editor-dock").boundingBox();
        const ring = await editor.locator(".tour-ring").boundingBox();
        assert.ok(Math.abs(target.y - ring.y - 4) < 2);
      }
      if (await tour.getByText('完成').count()) break;
      await tour.getByText('下一步').click();
    }
    console.log(role, titles);
    assert.equal(titles.includes('Execute Workflow'), role === 'owner');
    assert.equal(titles.includes('範本'), role === 'editor');
    assert.equal(titles.includes('留言'), role !== 'viewer');
    assert.equal(titles.includes('分享'), role !== 'viewer');
    assert.ok(titles.includes('預覽'));
    await tour.getByText('完成').click();
    await tour.waitFor({state:'hidden'});
    assert.equal(stage,'done');
    assert.deepEqual(await editor.evaluate(() => window.documentVersion()),version);
    await editor.close();
  }
  stage = "home";
  const context = await browser.newContext();
  const page = await open(context);
  const card = page.locator('.tour-card');
  await card.getByText('下一步').click();
  await card.getByText('上一步').click();
  await page.reload();
  await page.setViewportSize({width:390,height:844});
  await finish(page,7);
  assert.equal(stage,'create');
  assert.equal(page.url(),base+'/dashboard');
  assert.equal(await page.locator('.board-dialog').count(),0);
  await page.locator('.nav-create').click();
  await card.waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.board-dialog .section-heading button').click();
  assert.equal(stage,'create');
  await page.locator('.nav-create').click();
  await finish(page,4);
  assert.equal(stage,'waiting');
  assert.equal(submissions,0);
  const name = page.locator('.board-form input[name=name]');
  assert.equal(await name.inputValue(),'');
  await name.fill('Test');
  await page.locator('.board-form [type=submit]').click();
  await page.getByText(/HTTP 500/).waitFor();
  assert.equal(stage,'waiting');
  assert.equal(await name.inputValue(),'Test');
  await page.close();
  stage = 'home';
  const invited = await open(editorContext, '/workflows/board-viewer');
  await invited.locator('.editor-dock').waitFor();
  await invited.waitForTimeout(1400);
  assert.equal(await invited.locator('.tour-card').count(),0);
  assert.equal(stage,'home');
  await invited.close();
  const disconnected = await browser.newContext();
  await disconnected.route('**/src/features/workflow/collaboration/useCollaborativeWorkflow.ts*', transport);
  await disconnected.addInitScript(() => sessionStorage.setItem('seed', JSON.stringify({nodes:[],edges:[]})));
  stage = 'editor';
  const offline = await open(disconnected, '/workflows/board-owner');
  await offline.locator('.editor-dock').waitFor();
  await offline.waitForTimeout(1500);
  assert.equal(await offline.locator('.tour-layer').count(),0);
  assert.equal(stage,'editor');
  await disconnected.close();
  console.log('PASS disconnected editor retains pending stage');
  stage = "home";
  const retry = await open(context);
  await retry.locator('.tour-card').waitFor();
  await retry.locator('[data-tour=navDashboard]').evaluate(node => node.style.display = 'none');
  await retry.locator('.tour-card').getByText('下一步').click();
  await retry.locator('.tour-card h2').getByText('白板清單').waitFor();
  failed = true;
  const warning = retry.waitForEvent('dialog');
  const click = retry.getByText('Skip 跳過此組導覽').click();
  const dialog = await warning;
  assert.match(dialog.message(), /無法確認/);
  await dialog.accept();
  await click;
  assert.equal(stage,'home');
  failed = false;
  await retry.close();
  console.log('PASS invited route, missing target, save failure');
  console.log('PASS dashboard, navigation, refresh, create, pause, failed submission');
  stage = 'home';
  const a = await open(context), b = await open(context);
  await a.locator('.tour-card').waitFor();
  await b.locator('.tour-card').waitFor();
  await a.getByText('Skip 跳過此組導覽').click();
  await b.locator('.tour-card').waitFor({state:'hidden'});
  assert.equal(stage,'home_skip_wait');
  for (const value of ['skipped',null]) {
    stage = value;
    const fresh = await open(await browser.newContext());
    await fresh.locator('.comment-bell').waitFor();
    await fresh.waitForTimeout(1500);
    assert.equal(await fresh.locator('.tour-layer').count(),0);
    await fresh.close();
  }
  console.log('PASS multi-tab skip, independent session, legacy account');
} finally { await browser.close(); }
