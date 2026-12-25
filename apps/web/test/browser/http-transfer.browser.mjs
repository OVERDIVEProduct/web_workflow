import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from 'playwright/test';
import { createServer } from 'vite';
import { localBoards } from './board-lock-local.mjs';
import { exportBoardTransfer, parseBoardTransfer, remapBoardGraph } from '../../../api/src/boardModules/boardTransfer.js';
import { boardModuleRegistry } from '../../../api/src/boardModules/moduleRegistry.js';

const server = await createServer({
  root: fileURLToPath(new URL('../../',import.meta.url)), plugins:[localBoards], envDir:false,
  server:{host:'127.0.0.1', port:0, hmr:false},
});
let browser;
try {
  await server.listen();
  const base = server.resolvedUrls.local[0];
  browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
  const page = await browser.newPage({viewport:{width:1540,height:990}});
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  await page.route('**/*', route=>route.request().url().startsWith(base) ? route.continue() : route.abort());
  await page.routeWebSocket('**/*', socket=>socket.close());
  await page.goto(base+'workflows/demo');
  const params = [
    {name:'color',value:'red',enabled:true,valueMode:'fixed'},
    {name:'size',value:'small',enabled:true,valueMode:'fixed'},
    {name:'tag',value:'{{$json.id}}',enabled:false,valueMode:'expression',id:'repeated'},
    {name:'tag',value:'two',enabled:true,id:'repeated'},
  ];
  const config = {method:'GET',url:'https://jsonplaceholder.typicode.com/todos/{{$json.id}}',urlMode:'expression',
    query:params,headers:params};
  const graph = {nodes:[{id:'req',type:'httpRequest',position:{x:360,y:200},data:{label:'Request',config}}],edges:[],groups:[]};
  const document = exportBoardTransfer({graph,board:{name:'Request'}});
  const serverGraph = remapBoardGraph((await parseBoardTransfer(document,boardModuleRegistry)).graph);
  for (const source of ['local','server']) {
    const id = 'local-http-'+source;
    await page.evaluate(async ({id,doc,serverGraph})=>{
      const {createLocalBoard} = await import('/src/features/workflow/boards.ts');
      const {parseBoardJson,remapImportedGraph} = await import('/src/features/workflow/api/boardTransfer.ts');
      const graph = serverGraph ?? remapImportedGraph(parseBoardJson(JSON.stringify(doc)).graph);
      await createLocalBoard({id,name:id,storage:'local',owner:'self',createdAt:1},{...graph,id});
    },{id,doc:document,serverGraph:source==='server'?serverGraph:null});
    await page.goto(base+'workflows/'+id);
    const open = async () => {
      await page.locator('.react-flow__node').dblclick();
      await expect(page.getByLabel('URL',{exact:true})).toHaveValue(config.url);
    };
    await open();
    for (const title of ['Query Parameters','Headers']) {
      const rows = page.locator('.editor-rows').filter({hasText:title}).locator('.kv-row');
      const value = i=>rows.nth(i).getByLabel('Value',{exact:true});
      await expect(rows).toHaveCount(4);
      await value(0).fill('blue');
      assert.equal(await value(1).inputValue(),'small');
      const mode = rows.first().getByRole('button',{name:'切換 Fixed / Expression'});
      await mode.click();
      await value(0).fill('{{$json.id}}');
      await expect(mode).toHaveAttribute('aria-pressed','true');
      await mode.click();
      await value(0).fill('blue');
      await rows.first().locator('button[title="刪除"]').click();
      await expect(rows).toHaveCount(3);
      await expect(value(0)).toHaveValue('small');
      await value(2).fill('three');
      await expect(value(1)).toHaveValue('{{$json.id}}');
    }
    await page.locator('.nce-save-notice').filter({hasText:'設定已套用'}).waitFor();
    await page.locator('.nce-back').click();
    await page.locator('[data-board-lock]').focus();
    await page.keyboard.press('Control+s');
    const read = () => page.evaluate(async id=>{
      const {readLocalDocument} = await import('/src/features/workflow/localBoardStore.ts');
      return (await readLocalDocument(id)).nodes[0].data.config;
    },id);
    await expect.poll(async ()=>(await read()).headers.length).toBe(3);
    await page.reload();
    await open();
    const saved = await read();
    const copy = await page.evaluate(async id=>{
      const {readLocalDocument} = await import('/src/features/workflow/localBoardStore.ts');
      const {exportBoardJson,parseBoardJson,remapImportedGraph} = await import('/src/features/workflow/api/boardTransfer.ts');
      const doc = exportBoardJson({boardName:id,graph:await readLocalDocument(id)});
      return remapImportedGraph(parseBoardJson(JSON.stringify(doc)).graph).nodes[0].data.config;
    },id);
    for (const key of ['query','headers']) {
      assert.deepEqual(saved[key].map(row=>row.value),['small','{{$json.id}}','three']);
      assert.equal(saved[key][1].enabled,false);
      assert.equal(saved[key][1].valueMode,'expression');
      assert.deepEqual(copy[key],saved[key]);
    }
    assert.deepEqual(errors,[]);
    await page.locator('.nce-back').click();
    console.log('PASS '+source+' HTTP row edit, mode, delete, reload and second import');
  }
} finally {
  await browser?.close();
  await server.close();
}
