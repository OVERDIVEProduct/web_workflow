import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { monitorEventLoopDelay, PerformanceObserver } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { RunStore } from '../../apps/api/src/runStore.js';
import { runWorkflow } from '../../apps/worker/src/engine.js';

const mode = process.argv[2] || 'base';
const counts = process.argv.includes('--five') ? [1, 2, 3, 5] : [1, 2, 3];
const districts = ['大安區', '信義區', '中山區'];
const body = JSON.stringify(Array.from({length: 1826}, (_, i) => ({
  sno: String(i), sarea: districts[i % 3], available_rent_bikes: i % 61,
})));
let gcCount = 0, gcMs = 0;
const observer = new PerformanceObserver(list => {
  for (const event of list.getEntries()) { gcCount++; gcMs += event.duration; }
});
observer.observe({entryTypes: ['gc']});
for (let round = 1; round <= 3; round++) {
  for (const count of counts) {
    const {nodes, edges} = JSON.parse(readFileSync(new URL('../../docs/s17-load/youbike-' + Math.min(count, 3) + '.json', import.meta.url), 'utf8')).modules.workflow.data;
    if (count === 5) {
      const originals = nodes.filter(node => /-0$/.test(node.id));
      const originalIds = new Set(originals.map(node => node.id));
      const links = edges.filter(edge => originalIds.has(edge.target));
      for (const suffix of [3, 4]) {
        const remap = id => originalIds.has(id) ? id.replace(/-0$/, '-' + suffix) : id;
        nodes.push(...originals.map(node => ({...node, id: remap(node.id)})));
        edges.push(...links.map(edge => ({...edge, id: edge.id + '-' + suffix, source: remap(edge.source), target: remap(edge.target)})));
      }
    }
    assert.equal(nodes.filter(node => node.type === 'httpRequest').length, count);
    const store = new RunStore();
    const owner = {kind:'account', id:'fixture', boardId:'fixture'};
    const controller = new AbortController();
    const runId = 'run';
    assert(store.begin({id:runId, owner, workflowId:'fixture', controller}));
    const lag = monitorEventLoopDelay({resolution:5});
    lag.enable();
    await delay(15);
    const start = performance.now(), cpu = process.cpuUsage(), initialGc = [gcCount,gcMs];
    const run = await runWorkflow({id:'fixture',nodes,edges}, {
      runId, signal:controller.signal, fetchImpl: async () => { await delay(35); return new Response(body); },
      onEvent: event => store.update(runId, event, {ownedSnapshot:true, immutableNodes:mode === 'optimized'}),
      immutableEventNodes: mode === 'optimized',
    });
    const elapsed = performance.now() - start, usage = process.cpuUsage(cpu);
    await delay(15);
    lag.disable();
    assert.equal(run.status, 'success');
    const result = store.get(runId, owner);
    assert.equal(result.status,'success');
    assert.equal(result.nodeRuns.length, run.nodeRuns.length);
    assert.equal(store.bytes, Buffer.byteLength(JSON.stringify(result)));
    const {rss,heapUsed} = process.memoryUsage();
    console.log(JSON.stringify({round,count,mode,wallMs:elapsed,cpuMs:(usage.user+usage.system)/1000,rss,heapUsed,
      gcCount:gcCount-initialGc[0],gcMs:gcMs-initialGc[1],lagP95:lag.percentile(95)/1e6,lagP99:lag.percentile(99)/1e6,
      lagMax:lag.max/1e6,bytes:store.bytes}));
    store.finish(runId);
    assert(store.remove(runId));
    assert.equal(store.bytes,0);
  }
}
observer.disconnect();
