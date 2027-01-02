import assert from 'node:assert/strict';
import {createServer as createHttpServer} from 'node:http';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {createServer as createViteServer} from 'vite';
import {chromium} from 'playwright';
import {attachDemoRooms} from '../../../api/src/demoRooms.js';

const api=createHttpServer((req,res)=>{
  void rooms.handleHttp(req,res,new URL(req.url,'http://localhost')).then(handled=>{
    if(!handled){res.writeHead(404);res.end();}
  }).catch(()=>{res.writeHead(500);res.end();});
});
let rooms,web,browser;
try{
  api.listen(0,'127.0.0.1');await once(api,'listening');
  process.env.OVERDRIVE_MAIN_API_PROXY_TARGET=`http://127.0.0.1:${api.address().port}`;
  web=await createViteServer({root:fileURLToPath(new URL('../../',import.meta.url)),configFile:fileURLToPath(new URL('../../vite.config.ts',import.meta.url)),
    envDir:false,cacheDir:'node_modules/.vite-demo-room-tools',server:{host:'127.0.0.1',port:0,watch:null}});
  await web.listen();
  const origin=web.resolvedUrls.local[0].replace(/\/$/,'');
  rooms=attachDemoRooms(api,{allowedOrigins:[origin]});
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const errors = [];
  const a = await browser.newPage();
  const b = await browser.newPage({viewport: {width:390, height:844}});
  const panel = page => page.locator('.demo-room-tools');
  const button = (root,name) => root.getByRole('button', {name,exact:true});
  const tools = page => page.getByRole('button', {name:/房間留言、共享結果/});
  for (const page of [a,b]) {
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  }
  // Seed a webhook-only workflow, exercising the real room and run services without external delivery.
  const node = (id, type, x, config = {}) => ({id,type,data:{label:id,config},position:{x,y:120}});
  const graph = {nodes:[node('start','webhookTrigger',0,{method:'POST'}),node('end','output',240)],
    edges:[{id:'edge',source:'start',target:'end'}],groups:[]};
  async function post(path, body, status = 200) {
    const response = await fetch(process.env.OVERDRIVE_MAIN_API_PROXY_TARGET+'/api/demo/'+path,{
      method:'POST', headers:{'content-type':'application/json',origin}, body:JSON.stringify(body),
    });
    assert.equal(response.status,status);
    return response.json();
  }
  const room = await post('rooms', {graph,name:'Test',nickname:'Ada'}, 201);
  await a.addInitScript(({id,name,ownerToken,expiresAt}) => {
    localStorage.setItem('overdrive:demo-room:'+id+':owner', JSON.stringify({
      id,name,ownerToken,expiresAt,role:'owner',opened:Date.now(),copy:true,
    }));
  },room);
  await a.goto(origin + '/demo/' + room.id + '?as=owner');
  await b.goto(origin + '/demo/' + room.id + '?token=' + room.viewerToken);
  await tools(a).click();
  await button(panel(a),'在白板上留言').click();
  await a.locator('.board-comment-placement').click({position:{x:320,y:230}});
  await panel(a).locator('textarea').fill('Check webhook input');
  await button(panel(a),'送出留言').click();
  await panel(a).getByText('Check webhook input').waitFor();
  await tools(b).click();
  await panel(b).getByText('Check webhook input').waitFor();
  assert.equal(await button(panel(b),'在白板上留言').count(),0);
  assert.equal(await button(panel(b),'Webhook').count(),0);
  await button(panel(a),'輸入回覆...').click();
  await panel(a).locator('textarea').fill('Checked');
  await button(panel(a),'送出回覆').click();
  await panel(a).getByText('Checked',{exact:true}).waitFor();
  await button(panel(a),'標記為已解決').click();
  await panel(a).getByText('已解決',{exact:true}).waitFor();
  await button(panel(a),'共享結果').click();
  await button(panel(a),'執行並分享結果').click();
  await a.getByRole('dialog',{name:'確認操作',exact:true}).getByRole('button',{name:'確定',exact:true}).click();
  await button(panel(b),'共享結果').click();
  await panel(b).getByRole('button',{name:/Ada · 執行成功/}).click();
  await b.locator('.execution-run-status').filter({hasText:'執行成功'}).waitFor();
  // The rendered HTTP URL fails validation before any network I/O. Both the
  // summary and the selected node must follow the viewer's language, live.
  const owner = await post('rooms/'+room.id+'/join', {token:room.ownerToken});
  const failed = await post('runs', {
    roomId:room.id, token:owner.token, shareResult:true, triggerId:'start',
    triggerData:{address:'http://public.example'},
    graph:{...graph,nodes:[graph.nodes[0],node('end','httpRequest',240,{
      method:'GET',urlMode:'expression',url:'{{$json.body.address}}',
    })]},
  });
  assert.equal(failed.errorCode,'DEMO_HTTP_URL');
  assert.equal(failed.nodeRuns.at(-1).errorCode,'DEMO_HTTP_URL');
  await tools(b).click();
  await panel(b).getByRole('button',{name:/Ada · 執行失敗/}).click();
  async function checkSharedError(text) {
    await b.locator('.execution-footer .execution-error').filter({hasText:text}).waitFor();
    await b.locator('.execution-data').getByText(text).waitFor();
    assert.doesNotMatch(await b.locator('.execution-panel').innerText(),/DEMO_HTTP_URL/);
  }
  await checkSharedError('請使用公開的 HTTPS 網址');
  await b.evaluate(async () => {
    const {updatePreferences} = await import('/src/features/preferences/preferences.ts');
    updatePreferences({language:'en'});
  });
  await checkSharedError('Use a public HTTPS URL on port 443.');
  // Exercise the network failure code without relying on an external API outage.
  const networkErrors = await b.evaluate(async () => {
    const {localizeDemoRun} = await import('/src/features/workflow/demo/demoExecution.ts');
    const shared = {errorCode:'DEMO_HTTP_NETWORK', nodeRuns:[{error:'DEMO_HTTP_NETWORK'}]};
    return ['zh-TW','en'].map(language => {
      const view = localizeDemoRun(shared, language);
      return [view.error,view.nodeRuns[0].error];
    });
  });
  assert.deepEqual(networkErrors, [
    Array(2).fill('無法取得外部資料。請檢查網址或稍後重試。'),
    Array(2).fill('Could not retrieve external data. Check the URL or retry later.'),
  ]);
  await tools(a).click();
  await button(panel(a),'Webhook').click();
  await button(panel(a),'啟用暫時 Webhook').click();
  const secret = await panel(a).locator('code').filter({hasText:'Authorization'}).textContent();
  assert.match(secret,/^Authorization: Bearer [\w-]{43}$/);
  const hook = await fetch(process.env.OVERDRIVE_MAIN_API_PROXY_TARGET + '/api/demo/hooks/' + room.id, {
    method:'POST', headers:{'content-type':'application/json', authorization:secret.slice(15)}, body:'{"item":1}',
  });
  assert.equal(hook.status,200);
  assert.equal((await hook.json()).status,'success');
  await button(panel(a),'停用 Webhook').click();
  const enable = button(panel(a),'啟用暫時 Webhook');
  await enable.click();
  const credentials = panel(a).locator('code').filter({hasText:'Authorization'});
  await credentials.waitFor();
  const trigger = a.locator('.react-flow__node[data-id=start]');
  a.once('dialog', dialog => dialog.accept());
  await trigger.click();
  await a.keyboard.press('Delete');
  await trigger.waitFor({state:'detached'});
  // The open owner panel must discard the secret even if the edit came over Yjs.
  await credentials.waitFor({state:'detached',timeout:3000});
  await enable.waitFor({timeout:3000});
  assert.equal(await enable.isDisabled(),true);
  const hookState = () => post('rooms/'+room.id+'/webhook', {token:owner.token,action:'state'});
  assert.equal((await hookState()).enabled,false);
  await a.locator('.react-flow__node[data-id=end]').click();
  await a.keyboard.press('Control+z');
  await trigger.waitFor();
  assert.equal(await enable.isEnabled(),true);
  assert.equal((await hookState()).enabled,false);
  assert.deepEqual(errors,[]);
  console.log('Demo room across two browsers: comments, viewer, shared results, localized run and node errors and temporary webhook passed');
} finally {
  await browser?.close();
  rooms?.close();
  await web?.close();
  await new Promise(resolve=>api.close(resolve));
}
