import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const fixture = 'virtual:execution-layout';
const fixtureId = '\0' + fixture;
const route = '/__execution-layout';
const server = await createServer({
  root: fileURLToPath(new URL('../../', import.meta.url)),
  server: { host: '127.0.0.1', port: 0 },
  plugins: [{
    name: 'execution-layout-fixture',
    configResolved(config) { config.server.proxy = undefined; },
    resolveId(id) { if (id === fixture || id === fixtureId) return fixtureId; },
    load(id) {
      if (id !== fixtureId) return;
      return `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import ExecutionPanel from '/src/features/workflow/components/ExecutionPanel.tsx';
        import ProductFeatures from '/src/components/landing/ProductFeatures.tsx';
        import '@xyflow/react/dist/style.css';
        import '/src/styles/global.css';
        import '/src/styles/selectOptions.css';
        import '/src/features/workflow/components/nodeConfigEditor.css';
        import '/src/features/workflow/components/editorChrome.css';
        import '/src/features/workflow/components/httpRequestEditor.css';
        import '/src/features/payments/payments.css';
        const h = React.createElement;
        const labels = ['  站點資料  ', null, undefined, '', '  ', '新節點', '請在後續設定欄位', 'HTTP Request', '新節點的站點資料'];
        const nodes = labels.map((label, i) => ({ id: 'httpRequest-' + i + '-very-long-'.repeat(12), type: 'httpRequest', data: { label }, position: { x: 0, y: 0 } }));
        nodes.push(...['manualTrigger', 'if', 'output'].map(type => ({id: type + '-default', type, data: {label: type === 'if' ? '條件判斷' : type === 'output' ? 'Output' : 'Manual Trigger'}, position: {x:0,y:0}})));
        // Enough rows to exercise scrolling even with the compact row density.
        nodes.push(...Array.from({length:12},(_,i)=>({id:'output-extra-'+i,type:'output',data:{label:'Output'},position:{x:0,y:0}})));
        const items = Array.from({length: 65}, (_,i) => ({json: {value:'record-' + i, nested: {text:'long-value-'.repeat(40)}}}));
        const makeRun = (id, name) => ({ id, status: 'success', executorName: 'Alice', cancelledByName: 'Bob', finishedAt: '2026-12-21T12:00:00Z',
          snapshotVersion: {boardRevision: 4, workflowRevision: 2}, snapshot: {nodes: nodes.map((node,i) => i === 0 ? {...node, data:{label:name}} : node), edges: []},
          nodeRuns: nodes.map((node,i) => ({id:'node-run-'+i,nodeId:node.id,status:'success',durationMs:12,reused:i===0,inputItems:items,outputItemsByPort:{main:items},httpResponses:i===0?[{statusCode:200,statusText:'OK',durationMs:12,responseBytes:400,contentType:'application/json'}]:[]})) });
        const latest=makeRun('latest','站點資料'), old=makeRun('old','歷史名稱');
        window.fixtureNodes=nodes;
        window.calls={retry:0,close:0,cancel:0,wheel:0};
        document.body.addEventListener('wheel', () => window.calls.wheel++);
        window.latestRun=latest;
        const root=createRoot(document.getElementById('root'));
        window.renderPanel=(options={})=>root.render(h(ExecutionPanel,{run:latest,previousRuns:[old,latest],error:'',active:false,staleNodeIds:new Set([nodes[0].id]),staleByRun:new Map([['old',new Set([nodes[0].id])]]),onRetry:()=>window.calls.retry++,onClose:()=>window.calls.close++,onCancel:()=>window.calls.cancel++,...options}));
        if (location.search.includes('features')) root.render(h(ProductFeatures));
        else window.renderPanel();
      `;
    },
    configureServer(vite) {
      vite.middlewares.use(route, async (_req, response, next) => {
        try {
          response.setHeader('Content-Type', 'text/html');
          response.end(await vite.transformIndexHtml(route, `<!doctype html><html><meta charset="utf-8"><body style="margin:0"><div id="root"></div><script type="module" src="/@id/__x00__${fixture}"></script></body></html>`));
        } catch (error) { next(error); }
      });
    },
  }],
});

let browser;
try {
  await server.listen();
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'msedge'}) });
  const page = await browser.newPage();
  const errors=[];
  page.on('pageerror', error => errors.push(error.message));
  if (process.env.WORKFLOW_DEV_URL) {
    // Check the already-running development server too: an isolated Vite
    // instance cannot catch stale import resolution in the user's server.
    const devOrigin = new URL(process.env.WORKFLOW_DEV_URL).origin;
    const cssResponse = await fetch(`${devOrigin}/src/styles/global.css?direct`);
    assert.equal(cssResponse.status, 200, 'live global.css must compile, not return a Vite error page');
    assert.match(cssResponse.headers.get('content-type') ?? '', /text\/css/);
    const cssText = await cssResponse.text();
    assert.ok(cssText.includes('.execution-node-status') && cssText.includes('#ede186'));
    await page.goto(devOrigin);
    await page.getByRole('heading', {name:'把想法放在一起 讓團隊一起往前'}).waitFor();
    assert.equal(await page.locator('vite-error-overlay').count(), 0);
  }
  const origin='http://127.0.0.1:'+server.httpServer.address().port;
  if (process.env.WORKFLOW_SCREENSHOT_DIR) await mkdir(process.env.WORKFLOW_SCREENSHOT_DIR,{recursive:true});
  await page.goto(origin+'/test/browser/execution-panel-history.html');
  await page.locator('#test-result').filter({hasText:'PASS:'}).waitFor();
  for (const viewport of [{width:1440,height:900},{width:390,height:700},{width:740,height:380}]) {
    await page.setViewportSize(viewport);
    await page.goto(origin+route);
    const panel=page.locator('.execution-panel');
    const buttons=page.locator('.execution-columns > aside > button');
    await buttons.first().waitFor();
    assert.equal(await page.locator('.execution-node-id').count(),0);
    const titles=await buttons.locator('.execution-node-name').allTextContents();
    assert.match(titles[0],/HTTP Request · 站點資料/);
    for(let i=1;i<=7;i++) assert.equal(titles[i],`${i+1}. HTTP Request`);
    assert.match(titles[8],/HTTP Request · 新節點的站點資料/);
    assert.equal(titles[9],'10. Manual Trigger');
    assert.equal(titles[10],'11. IF');
    assert.equal(titles[11],'12. Output');
    assert.equal(await buttons.first().locator('.execution-node-status').textContent(),' · success');
    if (viewport.width === 1440) {
      assert.ok(await page.locator('.execution-summary').evaluate(el=>el.clientHeight<=32),'metadata occupies one compact row');
      assert.ok(await buttons.nth(1).evaluate(el=>el.getBoundingClientRect().height<=40),'collapsed nodes are compact list rows');
      assert.ok(await page.locator('.execution-columns').evaluate(el=>el.clientHeight>=450),'data area retains most of the panel height');
    }
    await buttons.first().focus();
    assert.equal(await buttons.first().evaluate(el=>getComputedStyle(el).outlineStyle),'solid');
    await page.keyboard.press('Enter');
    assert.equal(await buttons.first().getAttribute('aria-expanded'),'true');
    assert.equal(await buttons.first().getAttribute('aria-pressed'),'true');
    assert.equal(await buttons.first().evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 249, 217)');
    assert.match(await buttons.first().textContent(),/▲/);
    assert.equal(await page.locator('.execution-node-id').textContent(),await page.evaluate(()=>window.fixtureNodes[0].id));
    assert.equal(await page.locator('.execution-data > div > b').first().textContent(),'HTTP Request · 站點資料');
    await page.locator('.execution-data').getByText('沿用上游結果',{exact:true}).waitFor();
    await page.locator('.execution-data').getByText('Stale／待重新測試',{exact:true}).waitFor();
    assert.match(await page.locator('.execution-data').textContent(),/HTTP 200 OK/);
    await buttons.nth(1).click();
    await buttons.first().locator('.execution-node-arrow').click();
    assert.equal(await buttons.first().getAttribute('aria-expanded'),'false');
    assert.equal(await buttons.nth(1).getAttribute('aria-pressed'),'true');
    await buttons.first().click();
    await buttons.nth(1).locator('.execution-node-name').click();
    assert.equal(await buttons.nth(1).getAttribute('aria-pressed'),'true');
    assert.equal(await buttons.nth(1).getAttribute('aria-expanded'),'true');
    await buttons.first().press('ArrowLeft');
    assert.equal(await buttons.first().getAttribute('aria-expanded'),'false');
    assert.equal(await buttons.nth(1).getAttribute('aria-pressed'),'true');
    await buttons.nth(1).focus();
    await page.keyboard.press('Space');
    assert.match(await page.locator('.execution-data').textContent(),/尚無選定/);
    await buttons.first().click();
    const viewer=page.locator('.execution-data .dv-viewer').first();
    assert.ok(await viewer.locator('.dv-table').evaluate(el=>el.clientHeight>=30),'table body has visible height');
    await viewer.getByRole('button',{name:'下一頁',exact:true}).click();
    const pagination = viewer.locator('.ns-pagination');
    assert.equal(await pagination.locator('.dv-page-input').inputValue(), '2');
    assert.match(await pagination.textContent(), /\/ 3 · 26–50 \/ 65/);
    await viewer.getByRole('button',{name:'JSON',exact:true}).click();
    await viewer.locator('pre').waitFor();
    assert.ok(await viewer.locator('pre').evaluate(el=>el.clientHeight>=30),'JSON body has visible height');
    await viewer.getByRole('button',{name:'Schema',exact:true}).click();
    await viewer.locator('.dv-schema').waitFor();
    await viewer.getByRole('button',{name:'Table',exact:true}).click();
    await viewer.getByRole('button',{name:'欄位設定',exact:true}).click();
    await viewer.locator('.dv-settings').waitFor();
    await viewer.getByRole('button',{name:'欄位設定',exact:true}).click();
    await viewer.getByRole('searchbox').fill('record-64');
    assert.equal(await viewer.locator('tbody tr').count(),1);
    assert.equal(await viewer.getByRole('button',{name:'複製 JSON',exact:true}).isEnabled(),true);
    await viewer.getByRole('searchbox').fill('');
    assert.equal(await page.getByRole('button',{name:'Stop',exact:true}).isDisabled(),true);
    await page.getByRole('button',{name:'重新查詢',exact:true}).click();
    await page.getByRole('button',{name:'關閉',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.calls.retry),1);
    assert.equal(await page.evaluate(()=>window.calls.close),1);
    await page.locator('.execution-history-select select').selectOption('old');
    assert.equal(await page.locator('.execution-node-id').count(),0);
    await buttons.first().click();
    assert.equal(await page.locator('.execution-data > div > b').first().textContent(),'HTTP Request · 歷史名稱');
    await page.evaluate(()=>window.renderPanel({error:'啟動失敗'}));
    await page.getByRole('alert').filter({hasText:'最新執行：啟動失敗'}).waitFor();
    assert.equal(await page.locator('header span').first().textContent(),'success');
    await page.locator('.execution-history-select select').selectOption('');
    assert.equal(await page.locator('.execution-node-id').count(),0);
    await buttons.first().click();
    if (process.env.WORKFLOW_SCREENSHOT_DIR) await page.screenshot({path:join(process.env.WORKFLOW_SCREENSHOT_DIR,`panel-${viewport.width}.png`)});
    const geometry=await panel.evaluate(el=>{
      const rect=el.getBoundingClientRect();
      const aside=el.querySelector('.execution-columns aside'),data=el.querySelector('.execution-data');
      const header=el.querySelector('header').getBoundingClientRect().top;
      const footer=el.querySelector('footer').getBoundingClientRect().bottom;
      aside.scrollTop=100; data.scrollTop=100;
      const independent=aside.scrollTop>0&&data.scrollTop>0;
      return {left:rect.left,top:rect.top,right:innerWidth-rect.right,bottom:innerHeight-rect.bottom,independent,
        fixed:header===el.querySelector('header').getBoundingClientRect().top&&footer===el.querySelector('footer').getBoundingClientRect().bottom,
        fits:el.scrollWidth<=el.clientWidth, before:window.calls.wheel};
    });
    for(const edge of ['left','top','right','bottom']) assert.ok(geometry[edge]>=15.5,`${edge} ${JSON.stringify(viewport)}`);
    assert.ok(geometry.fits);
    assert.ok(geometry.independent,'independent list/data scrolling');
    assert.ok(geometry.fixed);
    await panel.evaluate(el=>el.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:50})));
    assert.equal(await page.evaluate(()=>window.calls.wheel),geometry.before);
    await page.evaluate(()=>window.renderPanel({run:{...window.latestRun,executorName:'very-long-executor-'.repeat(100)},error:'long-error-'.repeat(300)}));
    await page.getByRole('alert').filter({hasText:'long-error-'}).waitFor();
    assert.ok(await panel.evaluate(el=>{
      const summary=el.querySelector('.execution-summary'),footer=el.querySelector('.execution-footer');
      summary.scrollTop=100;footer.scrollTop=100;
      return summary.scrollTop>0&&footer.scrollTop>0&&el.querySelector('.execution-columns').clientHeight>30&&el.scrollWidth<=el.clientWidth;
    }),'long summary/footer independently scroll without consuming the data area');
  }
  // The small result in the reference layout shows both Input and Output.
  await page.setViewportSize({width:1440,height:900});
  await page.evaluate(()=>window.renderPanel({error:'',run:{...window.latestRun,id:'compact-sample',cancelledByName:undefined,nodeRuns:[9,0,10,11].map(i=>({...window.latestRun.nodeRuns[i],reused:false,httpResponses:[],inputItems:[{json:{task:'查詢站點'}}],outputItemsByPort:{main:[{json:{station:'YouBike',available:12}}]}}))},staleNodeIds:new Set()}));
  await page.locator('.execution-columns aside button').nth(1).click();
  if (process.env.WORKFLOW_SCREENSHOT_DIR) await page.locator('.execution-panel').screenshot({path:join(process.env.WORKFLOW_SCREENSHOT_DIR,'compact-sample.png')});
  const smallViewers=page.locator('.execution-data .dv-viewer');
  assert.equal(await smallViewers.count(),2);
  for (const viewer of await smallViewers.all()) {
    assert.ok(await viewer.locator('.dv-table').evaluate(el=>el.clientHeight>=30));
    const geometry=await viewer.evaluate(el=>({bottom:el.getBoundingClientRect().bottom,limit:el.closest('.execution-data').getBoundingClientRect().bottom,height:el.clientHeight,text:el.textContent.slice(-90)}));
    assert.ok(geometry.bottom<=geometry.limit,`small Input and Output both visible: ${JSON.stringify(geometry)}`);
  }
  // Missing snapshots must use the ID kind, never a current board label.
  await page.evaluate(()=>window.renderPanel({run:{...window.latestRun,id:'no-snapshot',snapshot:undefined,nodeRuns:[{...window.latestRun.nodeRuns[0],nodeId:'trigger-1'}]}}));
  await page.locator('.execution-columns aside button').filter({hasText:'Manual Trigger'}).waitFor();
  assert.equal(await page.locator('.execution-node-id').count(),0);
  await page.locator('.execution-history-select select').selectOption('old');
  await page.evaluate(()=>window.renderPanel({previousRuns:[]}));
  await page.getByText('此歷史紀錄已不可用，請選擇其他執行批次。').waitFor();
  await page.locator('.execution-history-select select').selectOption('');
  await page.evaluate(()=>window.renderPanel({run:{...window.latestRun,targetNodeId:'unreached'}}));
  await page.getByText('此次沒有資料抵達目標節點。請檢查上游條件與分支輸出。').waitFor();

  // A temporary gap in an active run must not reset a manual selection on reconnect.
  await page.evaluate(()=>window.renderPanel({run:{...window.latestRun,id:'resumed',status:'running'},followRunId:'resumed',active:true}));
  await page.locator('.execution-run-status[data-status="running"]').waitFor();
  await page.locator('.execution-columns aside button').nth(1).click();
  await page.evaluate(()=>window.renderPanel({run:null,previousRuns:[],pendingMessage:'reconnecting',active:true}));
  await page.locator('.execution-data').getByText('reconnecting').waitFor();
  await page.evaluate(()=>window.renderPanel({run:{...window.latestRun,id:'resumed',status:'success'},followRunId:'resumed'}));
  await page.locator('.execution-run-status[data-status="success"]').waitFor();
  assert.equal(await page.locator('.execution-columns aside button').nth(1).getAttribute('aria-pressed'),'true');

  // Exercise the real CSS cascade, including payment-specific focus rules.
  await page.evaluate(()=>{
    document.querySelector('#root').style.display='none';
    const host=document.createElement('div'); host.id='controls';
    host.innerHTML=`<div class="orders-page"><div class="orders-filters"><div class="orders-search-control"><input id="search" type="search" class="field-control"></div><select id="status" class="field-control"><option>全部</option></select></div></div>
      <input id="error" class="field-control" aria-invalid="true"><input id="readonly" class="field-control" readonly><input id="disabled" class="field-control" disabled>
      <div class="editor-tool-search"><input id="composite"></div><div class="http-request-editor" style="position:static"><div class="filter"><input id="http-search"></div></div>
      <div class="annotation-font-row"><label><input id="px" type="number"></label></div><div class="color-editor"><input id="hex" style="border-radius:7px;border:1px solid gray"></div>
      <input id="checkbox" type="checkbox"><input id="range" type="range"><input id="file" type="file">
      <div class="workflow-editor-layout" style="height:200px;width:100%"><div id="sidebar" style="width:76px;flex-shrink:0"></div><div class="editor-wrap" style="flex:1"><div class="editor-durability-status">白板已儲存至本機 IndexedDB（不含留言）<button>匯出 JSON 備份</button></div><div id="canvas" style="transform:scale(2)"></div></div></div>`;
    document.body.append(host);
  });
  const css=async selector=>page.locator(selector).evaluate(el=>{
    const s=getComputedStyle(el);return {radius:s.borderRadius,border:s.borderTopWidth,color:s.borderTopColor,background:s.backgroundColor,outline:s.outlineStyle,shadow:s.boxShadow};
  });
  for(const id of ['search','status']) {
    assert.equal((await css('#'+id)).radius,'4px');
    await page.locator('#'+id).focus();
    const s=await css('#'+id);
    assert.equal(s.border,'1px');assert.equal(s.color,'rgb(237, 225, 134)');assert.equal(s.radius,'4px');
    assert.equal(s.background,'rgb(255, 255, 255)');assert.equal(s.outline,'none');assert.equal(s.shadow,'none');
  }
  await page.locator('#error').focus();
  assert.equal((await css('#error')).color,'rgb(224, 84, 84)');
  await page.locator('#readonly').focus();
  assert.equal((await css('#readonly')).color,'rgb(68, 68, 69)');
  assert.equal((await css('#disabled')).background,'rgb(232, 232, 233)');
  for(const id of ['composite','http-search']) {
    await page.locator('#'+id).focus();
    assert.equal((await css('#'+id)).border,'0px');
    assert.equal((await page.locator('#'+id).evaluate(el=>getComputedStyle(el.parentElement).borderTopColor)),'rgb(237, 225, 134)');
  }
  for(const id of ['px','hex','checkbox','range','file']) {
    const before=await css('#'+id); await page.locator('#'+id).focus();
    const after=await css('#'+id);assert.equal(after.radius,before.radius);assert.notEqual(after.color,'rgb(237, 225, 134)');
  }
  const statusPosition=()=>page.locator('.editor-durability-status').evaluate(el=>{
    const box=el.getBoundingClientRect(),parent=el.parentElement.getBoundingClientRect();
    return {x:box.x-parent.x,y:box.y-parent.y,fits:box.right<=parent.right-7.5};
  });
  assert.deepEqual(await statusPosition(),{x:8,y:8,fits:true});
  await page.locator('#sidebar').evaluate(el=>el.style.width='200px');
  await page.locator('#canvas').evaluate(el=>el.style.transform='translate(100px,50px) scale(3)');
  assert.deepEqual(await statusPosition(),{x:8,y:8,fits:true});
  for (const viewport of [{width:1440,height:900},{width:390,height:700}]) {
    await page.setViewportSize(viewport);
    await page.goto(origin+route+'?features');
    await page.getByRole('tab',{name:'執行結果',exact:true}).click();
    const demo=page.locator('.feature-execution-demo .execution-panel');
    await demo.scrollIntoViewIfNeeded();
    assert.equal(await demo.evaluate(el=>el.closest('[inert]')!==null),true);
    assert.match(await demo.locator('.execution-node-heading').first().textContent(),/Manual Trigger/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.equal(await demo.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    if (process.env.WORKFLOW_SCREENSHOT_DIR) await page.screenshot({path:join(process.env.WORKFLOW_SCREENSHOT_DIR,`landing-${viewport.width}.png`)});
  }
  assert.deepEqual(errors,[]);
  console.log('PASS: history, layout at 3 viewports, snapshot/fallback names, keyboard selection, viewer controls, scroll containment, payment/general focus cascade, excluded fields and durability placement. Copy button availability only; clipboard contents not tested.');
} finally {
  await browser?.close();
  await server.close();
}
