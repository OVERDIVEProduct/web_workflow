import { createServer, get } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { nginxBrowserHeaders } from './generate-browser-headers.mjs';
import { renderOpenGraphHtml } from '../../apps/web/src/app/openGraph.ts';

export const securityRoot = fileURLToPath(new URL('../../', import.meta.url));
export const nginxExe = process.env.NGINX_PATH ?? (process.platform === 'win32' ? resolve(securityRoot, '.tmp/browser-security-tools/nginx-1.28.0/nginx.exe') : '/usr/sbin/nginx');
export const nginxAvailable = existsSync(nginxExe);
const pathForNginx = path => path.replaceAll('\\', '/');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function freePort() {
  const server = createNetServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}

export function httpProbe(origin, path = '/', headers = {}) {
  return new Promise((resolve, reject) => {
    const request = get(origin + path, { headers: { host: 'localhost', ...headers }, timeout: 5000 }, response => {
      const chunks = []; response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() }));
    });
    request.on('timeout', () => request.destroy(new Error('fixture timeout'))); request.on('error', reject);
  });
}

export async function startSecurityNginx({ mode = 'report-only', hstsMaxAge = 300, builtSite = false } = {}) {
  if (!nginxAvailable) throw new Error('Set NGINX_PATH to a local Nginx 1.28 executable.');
  const temporary = resolve(securityRoot, '.tmp'); await mkdir(temporary, { recursive: true });
  const directory = await mkdtemp(resolve(temporary, 'browser-security-'));
  const staticRoot = builtSite ? resolve(securityRoot, 'apps/web/dist') : resolve(directory, 'html');
  if (builtSite && !existsSync(resolve(staticRoot, 'index.html'))) throw new Error('Build apps/web before the production browser test.');
  await mkdir(resolve(directory, 'temp'));
  await mkdir(resolve(directory, 'logs'));
  if (!builtSite) {
  await mkdir(resolve(staticRoot, 'assets'), { recursive: true });
  await mkdir(resolve(staticRoot, 'images')); await mkdir(resolve(staticRoot, 'fonts'));
  await cp(resolve(securityRoot, 'apps/web/public/images/og'), resolve(staticRoot, 'images/og'), { recursive: true });
  await writeFile(resolve(staticRoot, 'index.html'), renderOpenGraphHtml('<!doctype html><html><head><link rel="stylesheet" href="/assets/app.css"></head><body><div id="app"></div><script src="/assets/app.js"></script></body></html>', '/'));
  await writeFile(resolve(staticRoot, 'assets/app.js'), 'window.fixtureLoaded=true; document.getElementById("app").style.transform="translate(5px, 5px)";');
  await writeFile(resolve(staticRoot, 'assets/app.css'), '#app { color: rgb(68, 68, 69); }');
  await writeFile(resolve(staticRoot, 'assets/wrong.js'), 'window.wrongMimeRan=true;');
  await writeFile(resolve(staticRoot, 'images/dot.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2"/></svg>');
  }
  const backend = createServer((request, response) => {
    if (request.url === '/api/orders/fixture/payments') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ action: 'https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5', fields: { MerchantID: 'fixture', MerchantTradeNo: 'fixture-order' } })); return;
    }
    if (request.url === '/auth/google') { response.writeHead(302, { Location: 'https://accounts.google.com/o/oauth2/v2/auth?state=fixture' }); response.end(); return; }
    if (request.url === '/wrong-mime') { response.writeHead(200, { 'Content-Type': 'text/plain' }); response.end('window.wrongMimeRan=true'); return; }
    const match = /^\/status\/(\d+)/.exec(request.url);
    response.writeHead(match ? Number(match[1]) : 200, { 'Content-Type': 'application/json', 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': 'default-src *', 'Set-Cookie': ['fixture-a=1', 'fixture-b=2'] }); response.end('{}');
  });
  const wss = new WebSocket.Server({ noServer: true });
  backend.on('upgrade', (request, socket, head) => wss.handleUpgrade(request, socket, head, ws => { ws.on('message', data => ws.send(data)); }));
  await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve));
  const backendPort = backend.address().port;
  const port = await freePort(), tunnelPort = await freePort();
  const settings = { mode, publicOrigins: ['https://overdrive.dpdns.org'], hstsMaxAge };
  const security = nginxBrowserHeaders(settings).replaceAll('8081:', `${tunnelPort}:`);
  await writeFile(resolve(directory, 'security.conf'), security);
  await writeFile(resolve(directory, 'open-graph.conf'), await readFile(resolve(securityRoot, 'infra/nginx/01-open-graph.conf'), 'utf8'));
  const source = await readFile(resolve(securityRoot, 'infra/nginx/default.conf'), 'utf8');
  const config = source.replaceAll('server api:8787 resolve;', `server 127.0.0.1:${backendPort} resolve;`)
    .replaceAll('server execution:3001 resolve;', `server 127.0.0.1:${backendPort} resolve;`)
    .replace(/listen 80(?=[; ])/g, `listen 127.0.0.1:${port}`)
    .replace('listen 8081;', `listen 127.0.0.1:${tunnelPort};`)
    .replace('8081 $auth_tunnel_source;', `${tunnelPort} $auth_tunnel_source;`)
    .replace('root /usr/share/nginx/html;', `root "${pathForNginx(staticRoot)}";`)
    .replaceAll('/var/log/nginx/access.log', 'logs/access.log');
  await writeFile(resolve(directory, 'default.conf'), config);
  const mime = pathForNginx(process.env.NGINX_MIME_TYPES ?? (process.platform === 'win32' ? resolve(nginxExe, '../conf/mime.types') : '/etc/nginx/mime.types'));
  await writeFile(resolve(directory, 'nginx.conf'), `daemon off; master_process off; worker_processes 1;\nevents { worker_connections 128; }\nhttp { include "${mime}"; default_type application/octet-stream; include security.conf; include open-graph.conf; include default.conf; }\n`);
  const args = ['-p', pathForNginx(directory) + '/', '-c', 'nginx.conf'];
  const check = spawnSync(nginxExe, [...args, '-t'], { cwd: directory, windowsHide: true, encoding: 'utf8' });
  if (check.status !== 0) { wss.close(); await new Promise(resolve => backend.close(resolve)); throw new Error(`Nginx syntax check failed: ${check.stderr}`); }
  const child = spawn(nginxExe, args, { cwd: directory, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = ''; child.stderr.on('data', chunk => { stderr += chunk.toString(); });
  const origin = `http://127.0.0.1:${port}`, tunnelOrigin = `http://127.0.0.1:${tunnelPort}`;
  async function close() {
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    if (child.exitCode === null) { const exited = new Promise(resolve => child.once('exit', resolve)); child.kill(); await exited; }
    backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve));
  }
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error(`Nginx fixture exited: ${stderr}`);
      try {
        if ((await httpProbe(origin)).status === 200) return {
          origin, tunnelOrigin, backendOrigin: `http://127.0.0.1:${backendPort}`, directory, staticRoot, close,
          stopBackend: async () => { backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve)); },
        };
      } catch { /* await loopback listener */ }
      await sleep(30);
    }
    throw new Error('Nginx fixture did not start');
  } catch (error) { await close(); throw error; }
}
