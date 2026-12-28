import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer, createLogger } from 'vite';
import WebSocket from 'ws';
import { launchDevelopmentService } from '../run-development-service.mjs';
import { browserSecurityMiddleware, configureBrowserSecurityProxy } from '../../apps/web/browserSecurityPlugin.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const paths = ['/collab/metadata', '/collab/overdrive-fixture', '/demo-collab/fixture', '/api/boards/fixture/run-events', '/api/health/ws'];

export async function createWsRegressionRig() {
  await mkdir(resolve(root, '.tmp'), { recursive: true });
  const directory = await mkdtemp(resolve(root, '.tmp/ws-regression-'));
  const source = resolve(directory, 'apps/api/src'); await mkdir(source, { recursive: true });
  const wsModule = import.meta.resolve('ws');
  const fixtureCode = `import { createServer } from 'node:http'; import { writeFileSync } from 'node:fs'; import WebSocket from ${JSON.stringify(wsModule)};
const server=createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true,pid:process.pid}));});
const wss=new WebSocket.Server({noServer:true,maxPayload:1024,perMessageDeflate:false});
server.on('upgrade',(req,socket,head)=>{setTimeout(()=>{if(!socket.destroyed)wss.handleUpgrade(req,socket,head,ws=>{ws.on('message',data=>ws.send(data));});},25);});
server.listen(0,'127.0.0.1',()=>writeFileSync(process.env.FIXTURE_READY,JSON.stringify({port:server.address().port,pid:process.pid})));
process.on('SIGTERM',()=>{for(const ws of wss.clients)ws.terminate();server.close(()=>process.exit(0));});`;
  const runners = [], stages = [];
  try {
    for (const role of ['main-api', 'execution']) {
      const entry = resolve(source, `${role}.js`), readyFile = resolve(directory, `${role}.ready.json`);
      await writeFile(entry, fixtureCode);
      const runner = launchDevelopmentService({ role, root: directory, cwd: directory, entry, logDirectory: resolve(directory, 'logs'), sourceDirectories: ['apps/api/src'], env: { ...process.env, FIXTURE_READY: readyFile } });
      runners.push(runner);
      for (let attempt = 0; !existsSync(readyFile); attempt++) { if (attempt > 100) throw new Error('Isolated service did not start'); await sleep(30); }
      runner.fixture = JSON.parse(await readFile(readyFile, 'utf8')); runner.entry = entry;
    }
    let legacy;
    const baseline = resolve(root, '.tmp/ws-regression-baseline/browserSecurityPlugin.ts');
    if (existsSync(baseline)) legacy = (await import(pathToFileURL(baseline).href)).browserSecurityMiddleware;
    for (const name of ['none', ...(legacy ? ['legacy'] : []), 'current']) {
      const errors = [], events = [], logger = createLogger('silent');
      logger.error = message => { errors.push(/ECONNABORTED|ECONNRESET|EPIPE/.exec(message)?.[0] ?? 'OTHER'); };
      const middleware = name === 'legacy' ? legacy : browserSecurityMiddleware;
      const proxy = Object.fromEntries(paths.map(path => [path, { target: `http://127.0.0.1:${runners[path.startsWith('/api/') ? 1 : 0].fixture.port}`, ws: true,
        ...(name === 'current' ? { configure: server => configureBrowserSecurityProxy(server, {}, { write: (event, fields) => events.push({ event, ...fields }), close() {} }) } : {}),
      }]));
      const vite = await createServer({ configFile: false, root: directory, cacheDir: resolve(directory, `cache-${name}`), customLogger: logger,
        server: { host: '127.0.0.1', port: 0, hmr: false, proxy },
        plugins: name === 'none' ? [] : [{ name: `isolated-${name}`, configureServer(server) { server.middlewares.use(middleware({})); } }],
      });
      await vite.listen(); stages.push({ name, vite, origin: `http://127.0.0.1:${vite.httpServer.address().port}`, errors, events });
    }
    return {
      directory, runners, stages,
      async close() { for (const stage of stages.reverse()) await stage.vite.close(); for (const runner of runners) runner.stop('SIGTERM'); await Promise.all(runners.map(runner => runner.done)); },
    };
  } catch (error) {
    for (const stage of stages.reverse()) await stage.vite.close();
    for (const runner of runners) runner.stop('SIGTERM'); await Promise.all(runners.map(runner => runner.done)); throw error;
  }
}

export async function runWsRegression(durationMs = 30 * 60_000) {
  assert(Number.isSafeInteger(durationMs) && durationMs >= 1000 && durationMs <= 3600_000);
  const rig = await createWsRegressionRig(), sockets = [];
  let intentional = false, unexpectedCloses = 0;
  const started = performance.now();
  try {
    for (const stage of rig.stages) {
      for (const path of paths) {
        const ws = new WebSocket(stage.origin.replace('http:', 'ws:') + path, { handshakeTimeout: 5000 });
        const ready = new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
        sockets.push({ ws, stage, path, pongs: 0 }); const record = sockets.at(-1);
        ws.on('pong', () => { record.pongs++; }); ws.on('error', () => { if (!intentional) unexpectedCloses++; });
        ws.on('close', () => { if (!intentional) unexpectedCloses++; }); await ready;
      }
      // Navigation/remount cancellation is expected to close a CONNECTING socket.
      // Count it separately from idle failures; do not treat proxy warning pairs as two outages.
      for (let i = 0; i < 10; i++) {
        const cancelled = new WebSocket(stage.origin.replace('http:', 'ws:') + '/collab/metadata');
        cancelled.on('error', () => {}); cancelled.on('open', () => cancelled.close());
        cancelled.close();
      }
    }
    // Source edits in stable mode are recorded, but must not restart either fixture API.
    for (const runner of rig.runners) await writeFile(runner.entry, fixtureCodeComment(await readFile(runner.entry, 'utf8')));
    while (performance.now() - started < durationMs) {
      for (const record of sockets) { assert.equal(record.ws.readyState, WebSocket.OPEN, `${record.stage.name} ${record.path}`); record.ws.ping('idle'); }
      for (const runner of rig.runners) {
        const health = await fetch(`http://127.0.0.1:${runner.fixture.port}`, { signal: AbortSignal.timeout(3000) }).then(response => response.json());
        assert.equal(health.pid, runner.fixture.pid, 'stable service unexpectedly restarted');
      }
      assert.equal(unexpectedCloses, 0); await sleep(Math.min(5000, Math.max(0, durationMs - (performance.now() - started))));
    }
    assert.equal(unexpectedCloses, 0);
    assert(sockets.every(record => record.ws.readyState === WebSocket.OPEN && record.pongs > 0));
    const result = { durationMs: Math.round(performance.now() - started), unexpectedCloses,
      stages: rig.stages.map(stage => ({ name: stage.name, sockets: sockets.filter(record => record.stage === stage).length, cancellationWarnings: stage.errors.length })), stableServicePids: rig.runners.map(runner => runner.fixture.pid) };
    console.log(JSON.stringify(result, null, 2)); return result;
  } finally { intentional = true; for (const record of sockets) record.ws.terminate(); await rig.close(); }
}
function fixtureCodeComment(source) { return source + '\n// isolated source-change observation\n'; }
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const value = process.argv[2] === undefined ? 1800000 : Number(process.argv[2]);
  await runWsRegression(value);
}
