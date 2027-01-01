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
    server:{host:'127.0.0.1',port:0}});
  await web.listen();
  const origin=web.resolvedUrls.local[0].replace(/\/$/,'');
  rooms=attachDemoRooms(api,{allowedOrigins:[origin]});
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const editorA=await browser.newContext(),editorB=await browser.newContext(),viewer=await browser.newContext();
  const a=await editorA.newPage(),b=await editorB.newPage(),v=await viewer.newPage();
  await a.goto(origin+'/demo');
  const created=a.waitForResponse(response=>response.url().includes('/api/demo/rooms')&&response.request().method()==='POST');
  await a.getByRole('button', { name: '分享', exact: true }).click();
  await a.getByRole('button',{name:'建立多人協作房間'}).click();
  await a.getByRole('button', { name: '複製檢視網址' }).waitFor();
  await a.getByRole('dialog').getByRole('button', { name: '關閉', exact: true }).click();
  const response=await created;assert.equal(response.status(),201);
  const {id,editorToken,viewerToken}=await response.json();
  await a.locator('.demo-connection-status').getByText(/人在線 · 即時協作/).waitFor();
  await b.goto(`${origin}/demo/${id}?token=${editorToken}`);
  await v.goto(`${origin}/demo/${id}?token=${viewerToken}`);
  await b.locator('.demo-connection-status').getByText(/人在線 · 即時協作/).waitFor();
  await v.locator('.demo-connection-status').getByText(/人在線 · 即時協作/).waitFor();
  await a.locator('.demo-connection-status').getByText('3 人在線 · 即時協作').waitFor();
  assert.equal(await a.locator('.demo-connection-status .demo-connection-dot').count(),1);
  await a.locator('.demo-board-header .editor-session-menu summary').click();
  await a.locator('.editor-session-popover').getByRole('button',{name:'房間管理'}).click();
  await a.getByRole('button',{name:'複製檢視網址'}).waitFor();
  await a.getByRole('dialog').getByRole('button',{name:'關閉',exact:true}).click();
  assert.equal(await v.getByRole('button',{name:'建立多人協作房間'}).count(),0);
  assert.equal(await v.getByRole('button',{name:'儲存（Ctrl+S）'}).count(),0);
  const nodeA=a.locator('.react-flow__node').first();await nodeA.waitFor();
  const nodeId=await nodeA.getAttribute('data-id');assert.ok(nodeId);
  const peer=b.locator(`.react-flow__node[data-id="${nodeId}"]`);await peer.waitFor();
  const viewerNode=v.locator(`.react-flow__node[data-id="${nodeId}"]`);await viewerNode.waitFor();
  const before=await peer.getAttribute('style');
  const box=await nodeA.boundingBox();assert.ok(box);
  await a.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await a.mouse.down();await a.mouse.move(box.x+box.width/2+80,box.y+box.height/2+40,{steps:8});await a.mouse.up();
  await b.waitForFunction(([id,oldStyle])=>document.querySelector(`.react-flow__node[data-id="${id}"]`)?.getAttribute('style')!==oldStyle,[nodeId,before]);
  await v.waitForFunction(([id,oldStyle])=>document.querySelector(`.react-flow__node[data-id="${id}"]`)?.getAttribute('style')!==oldStyle,[nodeId,before]);
  await b.reload();await b.locator('.demo-connection-status').getByText(/人在線 · 即時協作/).waitFor();
  await v.reload();await v.locator('.demo-connection-status').getByText(/人在線 · 即時協作/).waitFor();
  console.log('demo browser: independent editors, viewer, refresh and reconnect passed');
}finally{
  await browser?.close();
  rooms?.close();
  await web?.close();
  await new Promise(resolve=>api.close(resolve));
}
