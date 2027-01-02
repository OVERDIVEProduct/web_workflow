import assert from 'node:assert/strict';
import {createServer as createHttpServer} from 'node:http';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import WebSocket from 'ws';
import {setupWSConnection, getYDoc, docs} from '@y/websocket-server/utils';
import {createServer} from 'vite';
import {chromium} from 'playwright';

// Isolated, in-memory collaboration; withhold durability receipts to exercise
// unconfirmed edits without connecting to a database or a shared service.
const collaboration = createHttpServer();
const sockets = new WebSocket.Server({server:collaboration});
sockets.on('connection', setupWSConnection);
getYDoc('collab/overdrive-navigation-fixture').getMap('workflowMetadata').set('initialized',true);
let web, browser;
try {
  collaboration.listen(0,'127.0.0.1');
  await once(collaboration,'listening');
  const target = 'ws://127.0.0.1:'+collaboration.address().port;
  web = await createServer({root:fileURLToPath(new URL('../../',import.meta.url)), envDir:false,
    cacheDir:'node_modules/.vite-navigation-confirmation',
    server:{host:'127.0.0.1',port:0,hmr:false},
    plugins:[{name:'isolated-collaboration',configResolved(config) {
      config.server.proxy = {'/collab':{target,ws:true}};
    }}]});
  await web.listen();
  const origin = web.resolvedUrls.local[0].replace(/\/$/,'');
  browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  for (const mode of ['local','collab']) for (const language of ['zh-TW','en']) {
    const context = await browser.newContext({viewport:{width:language==='en'?390:1440,height:900}});
    await context.addInitScript(language => {
      localStorage.setItem('overdrive:preferences',JSON.stringify({language}));
      IDBFactory.prototype.open = () => {throw Error('Isolated save failure');};
    },language);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('dialog',dialog=>assert.fail('Unexpected native '+dialog.type()));
    await page.goto(origin+'/test/browser/navigation-confirmation-fixture.html?mode='+mode);
    if (mode==='local') await page.locator('[data-status=error]').waitFor();
    else {
      await page.locator('[data-ready=true]').waitFor();
      await page.getByRole('button',{name:'Edit',exact:true}).click();
      await page.locator('[data-dirty=true]').waitFor();
    }
    assert.equal(await page.evaluate(()=>{
      const event = new Event('beforeunload',{cancelable:true});
      window.dispatchEvent(event);
      return event.defaultPrevented;
    }),true,'beforeunload must still protect unconfirmed changes');
    const leave = page.getByRole('link',{name:'Leave',exact:true});
    const dialog = page.getByRole('dialog',{name:language==='en'?'Confirm action':'確認操作',exact:true});
    const cancel = dialog.getByRole('button',{name:language==='en'?'Cancel':'取消',exact:true});
    const accept = dialog.getByRole('button',{name:language==='en'?'Confirm':'確定',exact:true});
    await leave.click();
    await dialog.waitFor();
    assert.match(await dialog.innerText(),language==='en'?/confirmed as saved/:/未確認/);
    const bounds = await dialog.boundingBox();
    assert.ok(bounds.x>=0 && bounds.x+bounds.width<=(language==='en'?390:1440));
    assert.equal(await cancel.evaluate(el=>el===document.activeElement),true);
    await cancel.click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(await page.locator('[data-clicks]').getAttribute('data-clicks'),'0');
    assert.equal(await leave.evaluate(el=>el===document.activeElement),true);
    await leave.click();
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.equal(await page.locator('[data-clicks]').getAttribute('data-clicks'),'0');
    await leave.click();
    await page.mouse.click(8,8);
    await dialog.waitFor({state:'hidden'});
    await leave.click();
    await accept.click();
    await page.waitForURL('**/navigation-destination');
    assert.equal(await page.locator('[data-clicks]').getAttribute('data-clicks'),'1','Replay the original SPA link once');
    assert.deepEqual(errors,[]);
    await context.close();
  }
  console.log('Local and collaborative leave dialogs: Chinese/English, desktop/mobile, cancel, Escape, backdrop, focus, SPA navigation and unchanged beforeunload passed.');
} finally {
  await browser?.close();
  await web?.close();
  for (const socket of sockets.clients) socket.terminate();
  await new Promise(resolve=>sockets.close(resolve));
  await new Promise(resolve=>collaboration.close(resolve));
  for (const doc of docs.values()) doc.destroy();
}
