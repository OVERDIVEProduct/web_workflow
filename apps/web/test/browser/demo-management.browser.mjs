import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {createServer as vite} from 'vite';
import {chromium} from 'playwright';
import {attachDemoRooms} from '../../../api/src/demoRooms.js';

// Real room service on loopback. Member sessions and imports are simulated, with no database.
let web, rooms, browser, signedIn = false;
const imports = [];
const api = createServer(async (req,res)=>{
  const url = new URL(req.url,'http://localhost');
  if (await rooms.handleHttp(req,res,url)) return;
  res.setHeader('content-type','application/json');
  if (url.pathname === '/api/auth/board-session') return res.end(JSON.stringify({
    kind:signedIn?'member':'local',principalId:signedIn?'fixture-member':null,
    canCreateServer:signedIn, personal:true, devAvailable:false,
  }));
  if (url.pathname === '/api/boards/import' && signedIn) {
    let body = '';
    for await (const chunk of req) body += chunk;
    imports.push(JSON.parse(body));
    // A name conflict must keep the draft open and allow a retry.
    res.statusCode = imports.length===1 ? 409 : 201;
    return res.end(JSON.stringify(imports.length===1 ? {code:'DUPLICATE_RESOURCE_NAME'} : {boardId:'board-demo-copy'}));
  }
  res.statusCode=404;
  res.end('{}');
});
try {
  api.listen(0,'127.0.0.1');
  await once(api,'listening');
  process.env.OVERDRIVE_MAIN_API_PROXY_TARGET = 'http://127.0.0.1:'+api.address().port;
  web=await vite({root:fileURLToPath(new URL('../../',import.meta.url)),envDir:false,
    cacheDir:'node_modules/.vite-demo-management',server:{host:'127.0.0.1',port:0,watch:null,hmr:false}});
  await web.listen();
  const origin=web.resolvedUrls.local[0].replace(/\/$/,'');
  rooms=attachDemoRooms(api,{allowedOrigins:[origin]});
  browser=await chromium.launch({headless:true,...process.env.CHROME_PATH&&{executablePath:process.env.CHROME_PATH}});
  const context=await browser.newContext({permissions:['clipboard-read','clipboard-write']});
  await context.route('**/*',route=>new URL(route.request().url()).origin === origin &&
    !new URL(route.request().url()).pathname.startsWith('/api/') ? route.continue() : route.abort());
  const page=await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('dialog',dialog=>{
    assert.notEqual(dialog.type(),'confirm','Unexpected browser confirmation: '+dialog.message());
    void dialog.accept();
  });
  const acceptConfirmation=()=>page.getByRole('dialog',{name:'確認操作',exact:true}).getByRole('button',{name:'確定',exact:true}).click();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const button=(name,root=page)=>root.getByRole('button',{name,exact:true});
  const dialog=page.getByRole('dialog');
  const library=async()=>button(/管理白板與房間/).click();
  const close=async()=>button('關閉',dialog).click();
  const waitForSave=async()=>page.locator('.editor-durability-status[data-saved=true]').waitFor();
  await page.goto(origin+'/demo');
  await waitForSave();
  await page.locator('.demo-intro button').click();
  await page.reload();
  await waitForSave();
  assert.equal(await page.locator('.demo-intro').count(),0);
  await library();
  const reset=button('恢復預設');
  await reset.click();
  const confirmation=page.getByRole('dialog',{name:'確認操作',exact:true});
  assert.match(await confirmation.innerText(),/先另存本機副本/);
  assert.equal(await confirmation.getByRole('button',{name:'取消',exact:true}).evaluate(el=>el===document.activeElement),true);
  await page.keyboard.press('Escape');
  await confirmation.waitFor({state:'hidden'});
  assert.equal(await reset.evaluate(el=>el===document.activeElement),true);
  await page.evaluate(async()=>{
    const {updatePreferences}=await import('/src/features/preferences/preferences.ts');
    updatePreferences({language:'en'});
  });
  await button('Restore defaults').click();
  const englishConfirmation=page.getByRole('dialog',{name:'Confirm action',exact:true});
  assert.match(await englishConfirmation.innerText(),/local copy of the current canvas/);
  await englishConfirmation.getByRole('button',{name:'Cancel',exact:true}).click();
  await englishConfirmation.waitFor({state:'hidden'});
  await page.evaluate(async()=>{
    const {updatePreferences}=await import('/src/features/preferences/preferences.ts');
    updatePreferences({language:'zh-TW'});
  });
  await reset.click();
  await acceptConfirmation();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await library();
  await dialog.getByRole('button',{name:/^恢復預設前的白板/}).waitFor();
  await button('建立空白白板').click();
  await dialog.getByLabel('白板名稱').fill('草稿 A');
  await button('儲存',dialog).click();
  await page.waitForURL('**/demo/drafts/*');
  const original=page.url();
  await waitForSave();
  assert.equal(await page.locator('.react-flow__node').count(),0);
  await library();
  await button('重新命名 · 草稿 A').click();
  await dialog.getByLabel('白板名稱').fill('這是原稿');
  await button('儲存',dialog).click();
  await button('複製 · 這是原稿').click();
  assert.match(await page.title(),/^這是原稿 · 本機草稿/);
  await dialog.getByLabel('白板名稱').fill('草稿 B');
  await button('儲存',dialog).click();
  await page.waitForURL(url=>url.href!==original);
  await waitForSave();
  await library();
  await button('刪除白板 · 草稿 B').click();
  await acceptConfirmation();
  await page.waitForURL(origin+'/demo');
  await waitForSave();
  await library();
  assert.equal(await button('複製 · 草稿 B').count(),0);
  await button('複製 · 這是原稿').waitFor();
  await close();

  async function createRoom(name){
    await button('分享').click();
    await dialog.getByLabel('房間名稱').fill(name);
    const created=page.waitForResponse(r=>r.url().endsWith('/api/demo/rooms')&&r.request().method()==='POST');
    await button('建立多人協作房間').click();
    const room=await (await created).json();
    await button('複製檢視網址').waitFor();
    assert.equal(new URL(page.url()).search,'?as=owner');
    await button('複製檢視網址').click();
    await dialog.getByRole('status').waitFor();
    const link=new URL(await page.evaluate(()=>navigator.clipboard.readText()));
    assert.equal(link.searchParams.get('token'),room.viewerToken);
    assert.ok(!link.href.includes(room.ownerToken));
    await waitForSave();
    return room;
  }
  const first=await createRoom('房間 A');
  // All three roles use the same browser storage. Removing one must preserve the others.
  const hostUrl=page.url();
  const roomUrl=origin+'/demo/'+first.id;
  async function joinGuest(role,token){
    await page.goto(roomUrl+'?token='+token);
    await page.waitForURL(roomUrl+'?as='+role);
    await page.locator('.demo-countdown').waitFor();
    return page.url();
  }
  const editorUrl=await joinGuest('editor',first.editorToken);
  const viewerUrl=await joinGuest('viewer',first.viewerToken);
  await page.goto(hostUrl);
  await waitForSave();
  await button('分享').click();
  await dialog.getByText(/^房間成員/).click();
  const viewer=dialog.getByRole('listitem').filter({hasText:'檢視者'});
  await button('移除',viewer).click();
  await acceptConfirmation();
  await viewer.waitFor({state:'detached'});

  const deniedMessage='你已無法存取此房間，請向房主取得新連結。';
  const verifyDenied=async()=>{
    assert.equal(await page.locator('.demo-recovery [role=alert]').textContent(),deniedMessage);
    assert.equal(await button('從此瀏覽器的房間備份恢復').count(),0);
  };
  await page.goto(viewerUrl);
  await verifyDenied();
  await button('重試').click();
  await verifyDenied();
  await page.reload();
  await verifyDenied();
  await page.goto(editorUrl);
  await page.locator('.demo-countdown').click();
  await dialog.locator('.demo-room-line').getByText('編輯者',{exact:true}).waitFor();
  await page.goto(hostUrl);
  await waitForSave();
  await button('分享').click();
  await button('關閉房間').waitFor();
  await button('離開房間').click();
  await page.waitForURL(origin+'/demo');
  await waitForSave();
  const second=await createRoom('房間 B');
  assert.notEqual(first.id,second.id);
  await dialog.getByLabel('房間名稱').fill('新房名');
  await button('重新命名',dialog).click();
  await dialog.getByRole('heading',{name:'新房名'}).waitFor();
  await dialog.getByText('房間權限',{exact:true}).click();
  const disableCopy = page.waitForResponse(r=>r.url().endsWith('/manage') && r.request().postDataJSON().action==='permissions');
  await dialog.getByLabel('編輯者可備份、匯出及另存白板').click();
  assert.equal((await (await disableCopy).json()).permissions.allowEditorCopy,false);
  await dialog.getByLabel('接受新成員加入').click();
  await acceptConfirmation();
  await dialog.getByText('房主已暫停接受新成員。').waitFor();
  assert.equal(await dialog.getByLabel('編輯者可備份、匯出及另存白板').isChecked(),false);
  await close();
  await library();
  await button('我加入的房間').click();
  await button(/房間 A.*編輯者/,dialog).waitFor();
  const revokedViewer=dialog.getByRole('listitem').filter({hasText:'檢視者'});
  assert.equal(await revokedViewer.count(),1);
  assert.ok((await revokedViewer.innerText()).includes(deniedMessage));
  assert.equal(await revokedViewer.getByRole('button').count(),1);
  await button('移除 · 房間 A',revokedViewer).waitFor();
  await button('已到期').click();
  assert.equal(await dialog.getByRole('listitem').count(),0);
  await button('我建立的房間').click();
  await button(/房間 A/,dialog).click();
  await page.waitForURL(url=>url.pathname==='/demo/'+first.id);
  await waitForSave();
  await button('分享').click();
  await button('關閉房間').click();
  await acceptConfirmation();
  await button('從此瀏覽器的房間備份恢復').waitFor();
  await page.reload();
  await button('從此瀏覽器的房間備份恢復').click();
  await page.waitForURL('**/demo/drafts/*');
  await waitForSave();
  assert.equal(await page.locator('.react-flow__node').count(),6);
  await library();
  await button('已到期').click();
  const expiredHost=dialog.getByRole('listitem').filter({hasText:'房主'});
  await button('復原為草稿',expiredHost).waitFor();
  assert.ok((await expiredHost.innerText()).includes('房間已到期'));
  await close();
  await button('另存至帳號').click();
  await dialog.getByLabel('白板名稱').fill('正式副本');
  const back=page.url();
  await button('登入',dialog).click();
  await page.waitForURL('**/login?returnTo=*');
  assert.equal(new URL(page.url()).searchParams.get('returnTo'),new URL(back).pathname);
  signedIn=true;
  await page.goto(back);
  await button('另存至帳號',dialog).waitFor();
  assert.equal(await dialog.getByLabel('白板名稱').inputValue(),'正式副本');
  assert.equal(imports.length,0);
  await button('另存至帳號',dialog).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(imports.length,1);
  await dialog.getByLabel('白板名稱').fill('我的正式白板');
  await button('另存至帳號',dialog).click();
  await page.waitForURL('**/workflows/board-demo-copy');
  assert.equal(imports.length,2);
  assert.equal(imports[1].targetProjectId,null);
  assert.equal(imports[1].document.board.name,'我的正式白板');
  assert.equal(imports[1].document.modules.workflow.data.nodes.length,6);
  for(const value of [first.editorToken,first.viewerToken,first.ownerToken]) assert.ok(!JSON.stringify(imports).includes(value));
  assert.deepEqual(errors,[]);
  console.log('Demo management: local drafts, independent rooms, link scope, permissions, recovery and account handoff passed.');
} finally {
  await browser?.close();
  rooms?.close();
  await web?.close();
  api.closeAllConnections();
  await new Promise(resolve=>api.close(resolve));
}
