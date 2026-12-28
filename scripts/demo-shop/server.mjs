import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { sendWebhook } from '../examples/send-webhook.mjs';
import catalog from '../../apps/web/src/demo-shop/catalog.json' with { type: 'json' };

// Load only shop settings. Never expose a development server or serve files from disk.
function settings() {
  if (process.env.DEMO_SHOP_WEBHOOK_URL || process.env.DEMO_SHOP_WEBHOOK_TOKEN) return process.env;
  try {
    return parseEnv(readFileSync(new URL('../../.local-artifacts/demo-shop/.env.local', import.meta.url), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return {};
  }
}

export function destination({ DEMO_SHOP_WEBHOOK_URL: url, DEMO_SHOP_WEBHOOK_TOKEN: value }) {
  if (!url && !value) return null;
  const token = value?.trim().replace(/^(?:authorization:\s*)?bearer\s+/i, '');
  let target;
  try { target = new URL(url); } catch { throw Error('Invalid demo shop settings'); }
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token) ||
      target.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(target.hostname) ||
      target.username || target.password || target.search || target.hash ||
      !/^\/api\/webhooks\/[a-z0-9_-]+\/[a-z0-9_-]{1,64}$/i.test(target.pathname))
    throw Error('Invalid demo shop settings');
  target.hostname = '127.0.0.1';
  return { url: target.href, token };
}

// Recreate the exact same order on a retry. Prices and totals are never trusted from the page.
export function ordersFor(input) {
  const { product, quantity, eventId } = input ?? {};
  if (typeof eventId !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(eventId) ||
      !Number.isInteger(quantity) || quantity < 1 || quantity > 99 ||
      !['mouse', 'laptop', 'batch'].includes(product)) return null;
  const order = (sku, index) => ({
    orderId: index ? eventId + '-' + index : eventId,
    product: sku === 'mouse' ? '無線滑鼠' : '電競筆記型電腦',
    quantity, amount: catalog[sku].price * quantity,
  });
  if (product !== 'batch') return [order(product)];
  if (quantity !== 1) return null;
  const { laptops, mice } = catalog.batch;
  return Array.from({ length: laptops + mice }, (_, i) => order(i < laptops ? 'laptop' : 'mouse', i + 1));
}

async function bundle() {
  const { output } = await build({
    root: fileURLToPath(new URL('./', import.meta.url)),
    configFile: false, envDir: false, publicDir: false, logLevel: 'silent',
    build: { write: false },
  });
  return new Map(output.map(asset => ['/' + asset.fileName, asset.type === 'chunk'
    ? ['text/javascript', asset.code]
    : [asset.fileName.endsWith('.css') ? 'text/css' : 'text/html', asset.source]]));
}

export async function createShop(config) {
  const hook = destination(config);
  const files = await bundle();
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const host = '127.0.0.1:' + req.socket.localPort;
    function reply(status, data = {}) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    }
    if (req.headers.host !== host) return reply(403);
    if (req.method === 'GET') {
      if (req.url === '/settings') return reply(200, { configured: !!hook });
      const asset = files.get(req.url === '/' ? '/index.html' : req.url);
      if (!asset) return reply(404);
      res.writeHead(200, { 'Content-Type': asset[0] + '; charset=utf-8' });
      return res.end(asset[1]);
    }
    if (req.method !== 'POST' || req.url !== '/orders') return reply(404);
    if (req.headers.origin !== 'http://' + host) return reply(403);
    if (!hook) return reply(503);
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') return reply(415);
    if (!Number(req.headers['content-length']) || Number(req.headers['content-length']) > 1024) return reply(413);
    let input;
    try {
      const parts = [];
      for await (const part of req) parts.push(part);
      input = JSON.parse(Buffer.concat(parts).toString('utf8'));
    } catch { return reply(400); }
    const orders = ordersFor(input);
    if (!orders) return reply(400);
    try {
      const receipt = await sendWebhook({ ...hook, eventId: input.eventId, body: { orders } });
      return reply(202, { duplicate: receipt.duplicate });
    } catch (error) {
      return reply(/^WEBHOOK_HTTP_(401|403|404|405)$/.test(error.message) ? 422 : 502);
    }
  });
}

if (import.meta.main) {
  try {
    const shop = await createShop(settings());
    shop.once('error', () => { console.error('無法開啟本機商城，請確認 5197 連接埠可用。'); process.exitCode = 1; });
    shop.listen(5197, '127.0.0.1', () => console.log('星選商城  http://127.0.0.1:5197/'));
  } catch {
    console.error('商城無法啟動。請檢查本機 Webhook 網址、金鑰與專案依賴。');
    process.exitCode = 1;
  }
}
