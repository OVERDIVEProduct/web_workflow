import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const keys = ['VITE_COLLAB_DIAGNOSTICS', 'VITE_CONNECTION_DIAGNOSTICS'];
const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
let browser;
const servers = [];
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  for (const enabled of [false, true]) {
    process.env.VITE_COLLAB_DIAGNOSTICS = enabled ? '1' : '0';
    process.env.VITE_CONNECTION_DIAGNOSTICS = '1';
    const vite = await createServer({ configFile: false, root,
      cacheDir: fileURLToPath(new URL(`../../../../.tmp/client-diagnostics-vite-${enabled}/`, import.meta.url)),
      server: { host: '127.0.0.1', port: 0, hmr: false },
      plugins: [{ name: 'diagnostic-fixture', configureServer(server) {
        server.middlewares.use((request, response, next) => {
          if (request.url !== '/diagnostics-fixture') return next();
          response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><title>Diagnostics fixture</title>');
        });
      } }],
    });
    servers.push(vite); await vite.listen();
    const context = await browser.newContext(); let uploads = 0, localEvents = 0;
    await context.route('**/backend/diagnostics/client', route => { uploads++; return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }); });
    const page = await context.newPage(); page.on('console', message => { if (message.text().includes('[metadata]')) localEvents++; });
    await page.goto(`http://127.0.0.1:${vite.httpServer.address().port}/diagnostics-fixture`);
    for (let reload = 0; reload < 3; reload++) {
      if (reload) await page.reload();
      await page.evaluate(async () => {
        const { reportClientDiagnostic } = await import('/src/features/workflow/api/clientDiagnostics.ts');
        await reportClientDiagnostic('provider.created', { boardId: 'fixture' });
        await reportClientDiagnostic('run.stream_ready', { boardId: 'fixture' });
        await reportClientDiagnostic('provider.close', { code: 1000 });
        const { createMetadataSubscription } = await import('/src/features/workflow/api/metadataEvents.ts');
        const stop = createMetadataSubscription({ url: 'ws://fixture.invalid', accountId: 'fixture', isCurrent: () => true,
          onReady() {}, onInvalidation() {}, makeSocket() { throw Error('Offline fixture'); } });
        await new Promise(resolve => setTimeout(resolve, 20)); stop();
      });
      assert.equal(uploads, enabled ? reload + 1 : 0);
    }
    assert(localEvents >= 3, 'local console diagnostics should work independently of uploads');
    await context.close();
    console.log(JSON.stringify({ uploadsEnabled: enabled, reloads: 3, uploads, localDiagnostics: 'passed' }));
  }
} finally {
  await browser?.close(); for (const server of servers) await server.close();
  for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
}
