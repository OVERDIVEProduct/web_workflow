import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, preview } from 'vite';
import { pageStatusPlugin } from '../pageStatusPlugin.ts';
import { browserSecurityPlugin } from '../browserSecurityPlugin.ts';
import { openGraphPages, openGraphMetadata, openGraphTags, renderOpenGraphHtml, openGraphImages, openGraphImageOrigin } from '../src/app/openGraph.ts';
import { PAGE_ROUTE_PATTERNS } from '../src/app/routes.ts';
import { generateOpenGraph } from '../../../scripts/generate-open-graph.mjs';
import { nginxAvailable, startSecurityNginx } from '../../../scripts/security/nginx-fixture.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const titlePairs = [
  ['OVERDRIVE｜團隊協作白板與視覺化工作流', 'OVERDRIVE｜Collaborative Whiteboards & Visual Workflows'],
  ['聯絡我們', 'Contact Us'], ['註冊', 'Sign Up'], ['登入', 'Sign In'], ['忘記密碼', 'Forgot Password'], ['重設密碼', 'Reset Password'],
  ['總覽', 'Overview'], ['團隊', 'Teams'], ['團隊專案', 'Team Projects'], ['團隊成員', 'Team Members'],
  ['專案白板', 'Project Boards'], ['專案成員', 'Project Members'], ['編輯專案', 'Edit Project'], ['白板', 'Boards'],
  ['協作白板', 'Collaborative Whiteboard'], ['體驗白板', 'Demo Board'], ['本機草稿', 'Local Draft'], ['多人協作房間', 'Shared Room'],
  ['設定', 'Settings'], ['個人資料', 'Profile'], ['訂單', 'Orders'], ['訂單明細', 'Order Details'], ['付款', 'Payment'], ['找不到頁面', 'Page Not Found'],
];
const paths = openGraphPages.map(page => page.path?.replace(/:[^/]+/g, 'fixture') ?? '/missing-page');
const decode = value => value.replace(/&(?:amp|lt|gt|quot|#39);/g, entity => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" })[entity]);
function verify(html, expected) {
  for (const [property, value] of Object.entries({ 'og:title': expected.title, 'og:description': expected.description, 'og:type': 'website',
    'og:site_name': 'OVERDRIVE', 'og:locale': expected.locale, 'og:locale:alternate': expected.alternateLocale,
    'og:image': expected.image, 'og:image:alt': expected.imageAlt, 'og:image:type': 'image/png', 'og:image:width': '1200', 'og:image:height': '630' })) {
    const matches = [...html.matchAll(new RegExp(`<meta property="${property}" content="([^"]*)"`, 'g'))];
    assert.equal(matches.length, 1, property);
    assert.equal(decode(matches[0][1]), value, property);
  }
  const descriptions = [...html.matchAll(/<meta name="description" content="([^"]*)"/g)];
  assert.equal(descriptions.length, 1);
  assert.equal(decode(descriptions[0][1]), expected.description);
  assert.equal(new URL(expected.image).origin, openGraphImageOrigin);
}
function probe(origin, path, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = request(origin + path, { method, headers: { Host: 'localhost', Accept: 'text/html', 'User-Agent': 'facebookexternalhit/1.1' } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString(), bytes: Buffer.concat(chunks), headers: response.headers }));
    });
    req.on('error', reject); req.end();
  });
}

test('all approved titles, bilingual descriptions, route coverage and generated files', async () => {
  assert.deepEqual(openGraphPages.filter(page => page.path).map(page => page.path).sort(), [...PAGE_ROUTE_PATTERNS].sort());
  for (const [index, path] of paths.entries()) for (const [languageIndex, language] of ['zh-TW', 'en'].entries()) {
    const metadata = openGraphMetadata(path + `?lang=${language}`);
    assert.equal(metadata.id, openGraphPages[index].id);
    assert.equal(metadata.title, titlePairs[index][languageIndex] + (index === 0 ? '' : '｜OVERDRIVE'));
    assert.ok(metadata.description.length > 12);
    assert.equal(new URL(metadata.image).pathname, metadata.id === 'demo' ? '/images/og/demo-board.png' : `/images/og/openGraph-${language}.png`);
    assert.ok(metadata.imageAlt.length > 10);
    verify(openGraphTags(metadata), metadata);
  }
  await generateOpenGraph(true);
});

test('URL language is explicit; default ignores browser/account state and query data stays out of metadata', () => {
  for (const query of ['', '?lang=zh-TW', '?lang=fr', '?lang=EN', '?LANG=en', '?lang=en-US', '?lang=&lang=en', '?lang=zh-TW&lang=en']) {
    assert.equal(openGraphMetadata('/contact' + query).language, 'zh-TW', query);
  }
  for (const query of ['?lang=en', '?lang=en&lang=zh-TW', '?x=1&lang=en', '?%6cang=%65%6e']) {
    assert.equal(openGraphMetadata('/contact' + query).language, 'en', query);
  }
  const hostile = '/demo/private-room?token=private-capability&lang=en&name=%22%3E%3Cscript%3E';
  const html = renderOpenGraphHtml('<html><head><meta name="description" content="old"></head></html>', hostile);
  verify(html, openGraphMetadata(hostile));
  assert.doesNotMatch(html, /private-room|private-capability|<script>/);
  assert.equal(renderOpenGraphHtml(html, hostile), html);
  const escaped = openGraphTags({ ...openGraphMetadata('/'), title: '"<&\'>' });
  assert.match(escaped, /content="&quot;&lt;&amp;&#39;&gt;"/);
});

async function checkHttp(origin) {
  for (const path of paths) for (const query of ['', '?lang=zh-TW', '?lang=en']) {
    const response = await probe(origin, path + query);
    assert.equal(response.status, path === '/missing-page' ? 404 : 200, path + query);
    verify(response.body, openGraphMetadata(path + query));
  }
  for (const path of ['/CONTACT/?lang=en', '/index.html?lang=en', '/contact?lang=invalid', '/contact?LANG=en',
    '/contact?x=1&lang=en', '/contact?lang=zh-TW&lang=en', '/contact?lang=en&lang=zh-TW', '/contact?lang&lang=en',
    '/contact?%6cang=%65%6e', '/workflows/board.with.dots?lang=en', '/demo/a%20room?lang=en',
    '/demo/room?token=private-capability&lang=en', '/reset-password?token=private-reset&lang=en']) {
    const response = await probe(origin, path);
    assert.equal(response.status, 200, path);
    verify(response.body, openGraphMetadata(path));
    assert.doesNotMatch(response.body, /private-capability|private-reset/);
  }
  const head = await probe(origin, '/contact?lang=en', 'HEAD');
  assert.equal(head.status, 200); assert.equal(head.body, '');
  for (const path of Object.values(openGraphImages)) {
    const image = await probe(origin, path);
    assert.equal(image.status, 200, path);
    assert.match(image.headers['content-type'], /image\/png/);
    assert.deepEqual([...image.bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(image.bytes.readUInt32BE(16), 1200);
    assert.equal(image.bytes.readUInt32BE(20), 630);
    assert.equal((await probe(origin, path, 'HEAD')).status, 200);
  }
}

for (const mode of ['development', 'preview']) test(`Vite ${mode}: crawler sees all titles and descriptions without JavaScript`, async t => {
  const config = { root, configFile: false, plugins: [browserSecurityPlugin(), pageStatusPlugin()],
    server: { host: '127.0.0.1', port: 0 }, preview: { host: '127.0.0.1', port: 0 } };
  let server;
  if (mode === 'development') {
    server = await createServer(config); await server.listen();
  } else {
    const temporary = resolve(root, '../../.tmp'); await mkdir(temporary, { recursive: true });
    const outDir = await mkdtemp(resolve(temporary, 'open-graph-'));
    await writeFile(resolve(outDir, 'index.html'), await readFile(resolve(root, 'index.html'), 'utf8'));
    await cp(resolve(root, 'public/images/og'), resolve(outDir, 'images/og'), { recursive: true });
    server = await preview({ ...config, build: { outDir } });
  }
  t.after(() => server.close());
  await checkHttp(`http://127.0.0.1:${server.httpServer.address().port}`);
});

test('production Nginx returns bilingual crawler metadata, including 404 and sensitive-query isolation', { skip: !nginxAvailable }, async t => {
  const fixture = await startSecurityNginx({ builtSite: process.env.OG_TEST_BUILT_SITE === '1' }); t.after(fixture.close);
  await checkHttp(fixture.origin);
});
