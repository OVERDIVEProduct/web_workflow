import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

test('real Vite ingress overwrites spoofed source headers and explicitly enables Cloudflare mode', async () => {
  const previousTarget = process.env.OVERDRIVE_MAIN_API_PROXY_TARGET;
  const previousMode = process.env.OVERDRIVE_CLOUDFLARE_INGRESS;
  const backend = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.headers));
  });
  let vite;
  try {
    backend.listen(0, '127.0.0.1'); await once(backend, 'listening');
    process.env.OVERDRIVE_MAIN_API_PROXY_TARGET = `http://127.0.0.1:${backend.address().port}`;
    process.env.OVERDRIVE_CLOUDFLARE_INGRESS = '0';
    vite = await createServer({ root: fileURLToPath(new URL('../', import.meta.url)), server: { host: '127.0.0.1', port: 0 } });
    await vite.listen();
    const url = `http://127.0.0.1:${vite.httpServer.address().port}/backend/api/account/verify`;
    const request = cf => fetch(url, { method: 'POST', headers: { Origin: 'https://evil.example.test', 'cf-connecting-ip': cf, 'x-overdrive-client-ip': '192.0.2.99', 'x-forwarded-for': '192.0.2.98', forwarded: 'for=192.0.2.97' } }).then(res => res.json());
    const direct = await request('192.0.2.1');
    assert.equal(direct['x-overdrive-client-ip'], '127.0.0.1');
    assert.equal(direct.origin, 'https://evil.example.test', 'Vite must preserve the browser origin even when changeOrigin rewrites Host');
    for (const header of ['cf-connecting-ip', 'x-forwarded-for', 'forwarded']) assert.equal(direct[header], undefined);
    process.env.OVERDRIVE_CLOUDFLARE_INGRESS = '1';
    const tunneled = await request('::ffff:192.0.2.1');
    assert.equal(tunneled['x-overdrive-client-ip'], '192.0.2.1');
    assert.equal(tunneled.origin, 'https://evil.example.test');
    const malformed = await request('192.0.2.1, 192.0.2.2');
    assert.equal(malformed['x-overdrive-client-ip'], undefined);
  } finally {
    await vite?.close(); backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve));
    if (previousTarget === undefined) delete process.env.OVERDRIVE_MAIN_API_PROXY_TARGET;
    else process.env.OVERDRIVE_MAIN_API_PROXY_TARGET = previousTarget;
    if (previousMode === undefined) delete process.env.OVERDRIVE_CLOUDFLARE_INGRESS;
    else process.env.OVERDRIVE_CLOUDFLARE_INGRESS = previousMode;
  }
});
