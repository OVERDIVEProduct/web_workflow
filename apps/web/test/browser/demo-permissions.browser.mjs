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
    envDir:false,cacheDir:'node_modules/.vite-demo-permissions',server:{host:'127.0.0.1',port:0,watch:null,hmr:false}});
  await web.listen();
  const origin=web.resolvedUrls.local[0].replace(/\/$/,'');
  rooms=attachDemoRooms(api,{allowedOrigins:[origin]});
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const errors = [];
  const editor = await browser.newPage({viewport:{width:1440,height:900}});
  editor.setDefaultTimeout(12000);
  editor.on('pageerror', error => errors.push(error.message));
  await editor.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  async function post(path, body, status = 200) {
    const response = await fetch(process.env.OVERDRIVE_MAIN_API_PROXY_TARGET+'/api/demo/'+path,{
      method:'POST', headers:{'content-type':'application/json',origin}, body:JSON.stringify(body),
    });
    assert.equal(response.status,status);
    return response.json();
  }
  const graph = {nodes:[{id:'end',type:'output',data:{label:'end',config:{}},position:{x:240,y:120}}],edges:[],groups:[]};
  const room = await post('rooms', {graph,name:'Copy permission test'}, 201);
  const path = 'rooms/' + room.id;
  const owner = await post(path+'/join', {token:room.ownerToken});
  const allowCopy = allowEditorCopy => post(path+'/manage', {
    token:owner.token,action:'permissions',permissions:{allowEditorCopy},
  });
  await editor.goto(origin+'/demo/'+room.id+'?token='+room.editorToken);
  await editor.waitForURL('**?as=editor');
  await editor.locator('.demo-connection-dot').waitFor();
  const exporting = editor.getByRole('button',{name:'匯出白板 JSON',exact:true});
  const confirm = editor.locator('.board-transfer-actions .board-transfer-primary');
  const management = '**/api/demo/rooms/'+room.id+'/manage';
  const downloads = [];
  editor.on('download', file => downloads.push(file.suggestedFilename()));

  // A permission change must close an already open dialog before the 8s poll.
  await exporting.click();
  await confirm.waitFor();
  await allowCopy(false);
  await confirm.waitFor({state:'hidden',timeout:3000});
  assert.equal(await exporting.isDisabled(),true);
  await allowCopy(true);
  await exporting.click({timeout:3000});
  await confirm.waitFor();

  // Hold the notification's real refresh response. Even with a stale dialog,
  // pressing download must make a separate authorization request.
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const stateRequest = request => request.url().endsWith('/'+path+'/manage') && request.postDataJSON().action === 'state';
  await editor.route(management, async route => {
    const response = await route.fetch();
    await gate;
    await route.fulfill({response});
  }, {times:1});
  try {
    const refresh = editor.waitForRequest(stateRequest,{timeout:3000});
    await allowCopy(false);
    await refresh;
    assert.equal(await confirm.isEnabled(),true);
    const check = editor.waitForResponse(response => stateRequest(response.request()),{timeout:3000});
    await confirm.click();
    assert.equal((await (await check).json()).permissions.allowEditorCopy,false);
    await confirm.waitFor({state:'hidden',timeout:3000});
    assert.equal(await exporting.isDisabled(),true);
    assert.deepEqual(downloads,[]);
  } finally {
    release();
  }
  await allowCopy(true);
  await exporting.click({timeout:3000});
  await editor.route(management, route => route.abort(), {times:1});
  await confirm.click();
  await editor.locator('#board-transfer-error').waitFor({timeout:3000});
  assert.deepEqual(downloads,[]);

  const [file] = await Promise.all([editor.waitForEvent('download'),confirm.click()]);
  assert.match(file.suggestedFilename(),/\.board\.json$/);
  assert.equal(await file.failure(),null);
  assert.equal(downloads.length,1);
  assert.deepEqual(errors,[]);
  console.log('Demo editor JSON export passed live revocation, delayed refresh, offline denial and re-grant.');
} finally {
  await browser?.close();
  rooms?.close();
  await web?.close();
  await new Promise(resolve=>api.close(resolve));
}
