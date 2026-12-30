import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createHttpServer, request } from 'node:http';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createServer, preview } from 'vite';
import { browserSecurityPlugin } from '../browserSecurityPlugin.ts';
import { pageStatusPlugin } from '../pageStatusPlugin.ts';
import { DYNAMIC_PAGE_ROUTES, PAGE_ROUTE_PATTERNS, ROUTES } from '../src/app/routes.ts';
import { generatePageRoutes } from '../../../scripts/generate-page-routes.mjs';
import { nginxAvailable, startSecurityNginx } from '../../../scripts/security/nginx-fixture.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const validPaths = PAGE_ROUTE_PATTERNS.map(path => path.replace(/:[^/]+/g, 'fixture'));
const missingPaths = ['/missing-page', '/workspace/deep-link', '/contact/extra', '/teams/fixture', '/demo/drafts/fixture/extra', '/orders/fixture/extra', '/unknown.html'];

function probe(origin, path, method = 'GET', headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request(origin + path, { method, headers: { host: 'localhost', accept: 'text/html', ...headers } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('HTTP route list covers exactly the React Router page paths and Nginx is current', async () => {
  const app = await readFile(resolve(root, 'src/app/App.tsx'), 'utf8');
  const paths = [...app.matchAll(/\bpath=\{(ROUTES|DYNAMIC_PAGE_ROUTES)\.(\w+)\}/g)]
    .map(([, source, key]) => (source === 'ROUTES' ? ROUTES : DYNAMIC_PAGE_ROUTES)[key]);
  assert.deepEqual(paths.sort(), [...PAGE_ROUTE_PATTERNS].sort());
  assert.deepEqual([...app.matchAll(/\bpath="([^"]+)"/g)].map(match => match[1]), ['*']);
  await generatePageRoutes(true);
});

async function checkPages(origin) {
  for (const path of [...validPaths, '/CONTACT/', '/workflows/board.with.dots?view=editor', '/demo/a%20room']) {
    const response = await probe(origin, path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers['content-type'], /text\/html/, path);
  }
  for (const path of [...missingPaths, '/missing-page/?from=home', '/missing-page?x=1']) {
    const response = await probe(origin, path);
    assert.equal(response.status, 404, path);
    assert.match(response.headers['content-type'], /text\/html/, path);
    assert.match(response.body, /<div id="(?:root|app)">/, path);
    assert.equal(response.headers['x-content-type-options'], 'nosniff', path);
    assert.equal((await probe(origin, path, 'HEAD')).status, 404, path);
    assert.equal((await probe(origin, path, 'HEAD')).body, '', path);
  }
  for (const path of ['/assets/missing.js', '/images/missing.svg', '/fonts/missing.woff2', '/api/unknown']) {
    const response = await probe(origin, path);
    assert.equal(response.status, 404, path);
    assert.doesNotMatch(response.body, /<div id="(?:root|app)">/, path);
  }
}

for (const mode of ['development', 'preview']) {
  test(`Vite ${mode}: real HTTP status, HTML shell, HEAD, files and proxy isolation`, async t => {
    const upstream = createHttpServer((_request, response) => {
      response.writeHead(418, { 'Content-Type': 'application/json' });
      response.end('{"fixture":true}');
    });
    await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => { upstream.closeAllConnections(); upstream.close(resolve); }));
    const proxy = { '/backend': `http://127.0.0.1:${upstream.address().port}` };
    const config = { root, configFile: false, plugins: [browserSecurityPlugin(), pageStatusPlugin()],
      server: { host: '127.0.0.1', port: 0, proxy }, preview: { host: '127.0.0.1', port: 0, proxy } };
    let server;
    if (mode === 'development') {
      server = await createServer(config);
      await server.listen();
      t.after(() => server.close());
    } else {
      const tmpRoot = resolve(root, '../../.tmp');
      await mkdir(tmpRoot, { recursive: true });
      const outDir = await mkdtemp(resolve(tmpRoot, 'page-status-'));
      await mkdir(resolve(outDir, 'assets'));
      await writeFile(resolve(outDir, 'index.html'), '<!doctype html><html><body><div id="root"></div></body></html>');
      await writeFile(resolve(outDir, 'assets/app.js'), 'window.fixtureLoaded=true;');
      server = await preview({ ...config, build: { outDir } });
      t.after(() => server.close());
    }
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    await checkPages(origin);
    const cached = await probe(origin, '/missing-page', 'GET', { 'if-none-match': '*' });
    assert.equal(cached.status, 404);
    assert.equal(cached.headers['cache-control'], 'no-store');
    const proxied = await probe(origin, '/backend/fixture');
    assert.equal(proxied.status, 418);
    assert.equal(proxied.body, '{"fixture":true}');
    if (mode === 'development') {
      const module = await probe(origin, '/src/main.tsx', 'GET', { accept: '*/*' });
      assert.equal(module.status, 200);
      assert.match(module.headers['content-type'], /javascript/);
    } else {
      const asset = await probe(origin, '/assets/app.js', 'GET', { accept: '*/*' });
      assert.equal(asset.status, 200);
      assert.match(asset.headers['content-type'], /javascript/);
    }
  });
}

test('Nginx: valid deep links return 200; unknown pages retain the SPA shell with 404', { skip: !nginxAvailable }, async t => {
  const fixture = await startSecurityNginx();
  t.after(fixture.close);
  await checkPages(fixture.origin);
  const upstream = await probe(fixture.origin, '/backend/status/403');
  assert.equal(upstream.status, 403);
  assert.equal(upstream.body, '{}');
});
