import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../apps/web/', import.meta.url));
const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('overdrive:preferences', JSON.stringify({ language: 'en', theme: 'light' })));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/test/browser/og-demo-preview.html`);
  await page.waitForFunction(() => document.documentElement.dataset.previewReady === 'true');
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
  if (errors.length) throw Error(errors.join('\n'));
  await page.screenshot({ path: resolve(root, 'public/images/og/demo-board.png') });
  console.log('Rendered the public starter graph with the existing preview renderer: 1200 × 630 PNG.');
} finally { await browser?.close(); await server.close(); }
