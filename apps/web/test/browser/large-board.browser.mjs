import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { once } from 'node:events';
import { build, createServer, preview } from 'vite';
import { localBoards } from './board-lock-local.mjs';

const production = process.argv.includes('--production');
const mixed = process.argv.includes('--mixed');
const drag = process.argv.includes('--drag');
const noEdges = process.argv.includes('--no-edges');
const visibleOnly = process.argv.includes('--visible-only');
const captureTrace = process.argv.includes('--trace');
const checkViewport = process.argv.includes('--check-viewport');
const baseline = process.argv.find(arg => arg.startsWith('--editor-ref='))?.split('=')[1];
const localFixture = {
  ...localBoards,
  transform(code, id) {
    if (id.endsWith('/test/browser/board-lock-entry.tsx')) {
      return code + `
import { writeLocalDocument } from "../../src/features/workflow/localBoardStore";
Object.assign(window, { writeFixtureDocument: writeLocalDocument });`;
    }
    if (baseline && id.endsWith('/features/workflow/components/WorkflowEditor.tsx')) {
      code = execFileSync('git', ['show', baseline + ':apps/web/src/features/workflow/components/WorkflowEditor.tsx'], { encoding: 'utf8' });
    }
    if (visibleOnly && id.endsWith('/features/workflow/components/WorkflowEditor.tsx')) {
      const entry = '<ReactFlow<WorkflowNode, WorkflowEdge>';
      assert(code.includes(entry), 'Expected the workflow canvas entry');
      code = code.replace(entry, entry + '\n              onlyRenderVisibleElements');
    }
    if (checkViewport && id.endsWith('/features/workflow/components/WorkflowEditor.tsx')) {
      const init = 'flowRef.current = instance;';
      assert(code.includes(init), 'Expected the workflow viewport initialization');
      code = code.replace(init, init + '\n                Object.assign(window, { fixtureFlow: instance });');
    }
    return localBoards.transform(code, id);
  },
};
const config = {
  root: fileURLToPath(new URL('../../',import.meta.url)),
  plugins: [localFixture],
  envDir: false,
  server: { host: '127.0.0.1', port: 0, hmr: false },
  preview: { host: '127.0.0.1', port: 41738, strictPort: true, proxy: {} },
};
const tempRoot = production ? await realpath(tmpdir()) : null;
const output = tempRoot ? await mkdtemp(join(tempRoot, 'overdrive-board-')) : null;
let server;
let browser;
try {
  if (production) {
    config.build = { outDir: output };
    await build(config);
    server = await preview(config);
  } else {
    server = await createServer(config);
    await server.listen();
  }
  const origin=server.resolvedUrls.local[0];
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    return url.href.startsWith(origin) && !/^\/(api|backend|collab)\//.test(url.pathname) ? route.continue() : route.abort();
  });
  const page=await context.newPage();
  const cdp=await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  await page.addInitScript(() => {
    window.boardFixtureCommits=[];
    window.boardFixtureLongTasks=[];
    window.addEventListener('board-fixture-commit',event=>window.boardFixtureCommits.push(event.detail));
    new PerformanceObserver(list => window.boardFixtureLongTasks.push(...list.getEntries().map(entry => entry.duration)))
      .observe({type:'longtask',buffered:true});
  });
  await page.goto(new URL('/workflows/demo',origin).href);
  await page.waitForFunction(() => typeof window.writeFixtureDocument === 'function');
  const counts=[100,500,1000];
  await page.evaluate(async ({sizes, mixed, noEdges, checkViewport})=>{
    const boards=[];
    for (const size of sizes) {
      const id=`local-s18-${size}`;
      const workflowCount = mixed ? size / 10 : 0;
      const nodes=Array.from({length:size},(_,i)=>({
        id:`shape-${i}`,type:i < workflowCount ? (i === 0 ? 'manualTrigger' : 'set') : 'stickyNote',
        position:{x:(i%25)*190,y:Math.floor(i/25)*180},data:{label:`Shape ${i}`,config:{}},
      }));
      const edges=nodes.slice(1).flatMap((node,i)=> i+1===workflowCount ? [] : [{
        id:`edge-${i}`,source:nodes[i].id,target:node.id,
      }]);
      if (checkViewport) {
        nodes[0].position={x:-900,y:200};
        nodes[1].position={x:2200,y:200};
      }
      if (mixed) {
        edges.push(
          {id:'workflow-branch',source:nodes[0].id,target:nodes[2].id},
          {id:'canvas-branch',source:nodes[workflowCount].id,target:nodes[workflowCount+2].id},
        );
      }
      await window.writeFixtureDocument({id,nodes,edges:noEdges ? [] : edges,groups:[]});
      boards.push({id,name:id,owner:'self',storage:'local',createdAt:1});
    }
    localStorage.setItem('overdrive:registered-account-id','s18-fixture');
    localStorage.setItem('overdrive:boards:account:s18-fixture',JSON.stringify(boards));
  },{sizes:counts,mixed,noEdges,checkViewport});
  for (const size of counts) {
    const start=performance.now();
    await page.goto(new URL(`/workflows/local-s18-${size}?profile=1`,origin).href);
    if (visibleOnly) await page.locator('.react-flow__node').first().waitFor();
    else await page.waitForFunction(count=>document.querySelectorAll('.react-flow__node').length===count,size);
    const mountedNodes=await page.locator('.react-flow__node').count();
    const edges=await page.locator('.react-flow__edge').count();
    if (!visibleOnly || noEdges) assert.equal(edges,noEdges ? 0 : mixed ? size : size-1);
    const workflowNodes = await page.locator('.react-flow__node-manualTrigger, .react-flow__node-set').count();
    if (!visibleOnly) assert.equal(workflowNodes,mixed ? size/10 : 0);
    let traceEvents;
    if (captureTrace) {
      traceEvents=[];
      cdp.on('Tracing.dataCollected', ({value}) => traceEvents.push(...value));
      await cdp.send('Tracing.start',{categories:'devtools.timeline,blink.user_timing',transferMode:'ReportEvents'});
    }
    const frameSample=page.evaluate(async()=>{
      let last=performance.now(),max=0;
      const start=last;
      for(let i=0;i<60;i++) {
        const next=await new Promise(resolve=>requestAnimationFrame(resolve));
        max=Math.max(max,next-last);
        last=next;
      }
      return {fps:60000/(last-start),maxFrameMs:max};
    });
    await page.mouse.move(740,460);
    for(let i=0;i<12;i++) await page.mouse.wheel(0,i%2 ? -90 : 90);
    const frames=await frameSample;
    let trace;
    if (traceEvents) {
      const completed=once(cdp,'Tracing.tracingComplete');
      await cdp.send('Tracing.end');
      await completed;
      cdp.removeAllListeners('Tracing.dataCollected');
      const phases=['FunctionCall','UpdateLayoutTree','Layout','PrePaint','Paint'];
      trace=Object.fromEntries(phases.map(name=>[name,0]));
      // Events can nest. Report each category separately and do not sum them.
      for (const event of traceEvents) {
        if (event.ph === 'X' && Object.hasOwn(trace,event.name)) trace[event.name]+=event.dur/1000;
      }
    }
    const commits=await page.evaluate(()=>window.boardFixtureCommits);
    if (!production) assert(commits.length>0,'React Profiler must have captured board commits');
    const longTasks=await page.evaluate(()=>window.boardFixtureLongTasks);
    const {metrics}=await cdp.send('Performance.getMetrics');
    const taskDurationMs=(metrics.find(metric=>metric.name==='TaskDuration')?.value ?? 0)*1000;
    await cdp.send('HeapProfiler.collectGarbage');
    const {usedSize}=await cdp.send('Runtime.getHeapUsage');
    console.log(JSON.stringify({objects:size,mountedNodes,workflowNodes,edges,trace,msIncludingNavigationAndFrameSample:Math.round(performance.now()-start),
      ...frames,commits:production ? null : commits.length,
      reactDurationMs:production ? null : commits.reduce((sum,item)=>sum+item.actualDuration,0),
      taskDurationMs,longTasks:longTasks.length,maxLongTaskMs:Math.max(0,...longTasks),heapAfterGcBytes:usedSize}));
    if (drag) {
      // Pick a visible note whose center is not covered by another node or panel.
      await page.waitForTimeout(300);
      const target = await page.evaluate(() => {
        for (const node of document.querySelectorAll('.react-flow__node-stickyNote')) {
          const box = node.getBoundingClientRect();
          const x = box.x + box.width / 2, y = box.y + box.height / 2;
          if (x < 250 || y < 160 || x > innerWidth - 250 || y > innerHeight - 200) continue;
          if (node.contains(document.elementFromPoint(x, y))) return { id: node.dataset.id, x, y };
        }
      });
      assert(target, 'Expected a visible draggable note');
      await page.mouse.move(target.x, target.y);
      const startDrag = performance.now();
      await page.mouse.down();
      await page.mouse.move(target.x + 80, target.y + 50, { steps: 10 });
      await page.mouse.up();
      const moved = await page.locator(`.react-flow__node[data-id="${target.id}"]`).boundingBox();
      assert(moved && moved.x + moved.width / 2 > target.x + 20, 'Drag must move the note');
      console.log(JSON.stringify({ objects: size, dragMs: performance.now() - startDrag }));
    }
    if (checkViewport) {
      await page.evaluate(async () => {
        await window.fixtureFlow.setViewport({x:0,y:0,zoom:1});
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const viewportNodes=await page.locator('.react-flow__node').count();
      if (visibleOnly) assert(viewportNodes < size, 'The zoomed canvas must omit offscreen nodes');
      const crossingEdge=page.locator('.react-flow__edge[data-id="edge-0"]');
      if (!noEdges) assert.equal(await crossingEdge.count(),1,'A line crossing the viewport must remain mounted');
      await page.evaluate(() => window.fixtureFlow.setViewport({x:1050,y:0,zoom:1}));
      await page.locator('.react-flow__node[data-id="shape-0"]').waitFor();
      console.log(JSON.stringify({objects:size,viewportNodes,crossingEdge:!noEdges,offscreenNodeRestored:true}));
    }
  }
} finally {
  await browser?.close();
  await server?.close();
  if (output) {
    const resolved = await realpath(output);
    assert.equal(dirname(resolved), tempRoot);
    assert.match(basename(resolved), /^overdrive-board-/);
    await rm(resolved,{recursive:true,force:true});
  }
}
