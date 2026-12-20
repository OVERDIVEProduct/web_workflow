import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { exportBoardJson, parseBoardJson } from '../../apps/web/src/features/workflow/api/boardTransfer.ts';
import { runWorkflow } from '../../apps/worker/src/engine.js';

const url = 'https://tcgbusfs.blob.core.windows.net/dotapp/youbike/v2/youbike_immediate.json';
const districts = ['大安區', '信義區', '中山區'];
const live = process.argv.includes('--live');
const generate = process.argv.includes('--generate');
const synthetic = Array.from({ length: 1826 }, (_, i) => ({
  sno: String(i), sna: 'Fixture ' + i, sarea: districts[i % 3], available_rent_bikes: i % 61,
}));
let active = 0;
let peak = 0;
const server = createServer(async (_req, res) => {
  peak = Math.max(peak, ++active);
  await delay(35);
  active--;
  res.end(JSON.stringify(synthetic));
});

function makeBoard(count) {
  const nodes = [];
  const edges = [];
  const add = (id, type, label, x, y, config = {}) => {
    nodes.push({ id, type, position: { x, y }, data: { label, config } });
    return id;
  };
  const link = (source, target) => edges.push({ id: source + '-' + target, source, target, sourceHandle: 'main' });
  const trigger = add('trigger-1', 'manualTrigger', '手動觸發', 0, 250);
  for (const [i, district] of districts.entries()) {
    const y = i * 320;
    if (i < count) link(trigger, add('http-' + i, 'httpRequest', 'YouBike 即時資料', 260, y, { url, method: 'GET', responseFormat: 'json' }));
    const f = add('filter-' + i, 'filter', district, 520, y, { field: 'sarea', operator: 'eq', value: district });
    const s = add('set-' + i, 'set', '保留站點欄位', 780, y, { keepOtherFields: true, fields: [{ name: 'district', value: district, valueMode: 'fixed' }] });
    const sort = add('sort-' + i, 'sort', '可借車數由多至少', 1040, y, { field: 'available_rent_bikes', direction: 'desc' });
    const limit = add('limit-' + i, 'limit', '前十筆', 1300, y + 120, { count: 10 });
    link('http-' + i % count, f);
    link(f, s);
    link(s, sort);
    link(sort, add('full-' + i, 'output', district + ' 全部', 1300, y));
    link(sort, limit);
    link(limit, add('top-' + i, 'output', district + ' 前十', 1560, y + 120));
  }
  return exportBoardJson({ boardName: 'S17 YouBike ' + count + ' HTTP', graph: { nodes, edges } });
}
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  for (const count of [1, 2, 3]) {
    const file = new URL('youbike-' + count + '.json', import.meta.url);
    if (generate) writeFileSync(file, JSON.stringify(makeBoard(count), null, 2) + '\n');
    const { graph } = parseBoardJson(readFileSync(file, 'utf8'));
    const lag = monitorEventLoopDelay({ resolution: 5 });
    lag.enable();
    await delay(10);
    peak = 0;
    const start = performance.now();
    const cpu = process.cpuUsage();
    const run = await runWorkflow({ ...graph, id: 'youbike-' + count }, live ? {} : {
      fetchImpl: (target, options) => {
        assert.equal(target.href, url);
        return fetch('http://127.0.0.1:' + server.address().port, options);
      },
    });
    const wallMs = Math.round(performance.now() - start);
    const usage = process.cpuUsage(cpu);
    await delay(10);
    lag.disable();
    assert.equal(run.status, 'success', run.error);
    if (!live) assert.equal(peak, 1);
    const output = districts.map((district, i) => {
      const full = run.nodeRuns.find(node => node.nodeId === 'full-' + i).inputItems.map(item => item.json);
      const top = run.nodeRuns.find(node => node.nodeId === 'top-' + i).inputItems.map(item => item.json);
      assert(full.every((row, j) => row.sarea === district && (!j || full[j - 1].available_rent_bikes >= row.available_rent_bikes)));
      assert.deepEqual(top, full.slice(0, 10));
      return [full.length, top.length];
    });
    const http = run.nodeRuns.filter(node => node.nodeId.startsWith('http-'));
    assert.equal(http.length, count);
    console.log(JSON.stringify({ count, live, output, wallMs, cpuMs: Math.round((usage.user + usage.system) / 1000),
      rss: process.memoryUsage().rss, eventLoopMaxMs: lag.max / 1e6, peak: live ? null : peak,
      httpBytes: http.map(node => node.httpResponses[0].responseBytes), runBytes: Buffer.byteLength(JSON.stringify(run)) }));
  }
} finally {
  await new Promise(resolve => server.close(resolve));
}
