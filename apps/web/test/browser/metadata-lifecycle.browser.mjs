import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createWsRegressionRig } from '../../../../scripts/security/ws-regression.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const rig = await createWsRegressionRig();
let browser;
try {
  await writeFile(resolve(rig.directory, 'index.html'), '<!doctype html><html><body>Metadata lifecycle fixture</body></html>');
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const page = await browser.newPage(), messages = [];
  page.on('console', message => messages.push(message.text()));
  await page.goto(rig.stages.find(stage => stage.name === 'current').origin);
  const currentPath = '/@fs/' + resolve(root, 'apps/web/src/features/workflow/api/metadataEvents.ts').replaceAll('\\', '/');
  const legacyFile = resolve(root, '.tmp/ws-regression-baseline/metadataEvents.ts');
  let baselineWarningReproduced = false;
  if (existsSync(legacyFile)) {
    await page.evaluate(async path => {
      const { createMetadataSubscription } = await import(path);
      const stop = createMetadataSubscription({ url: location.origin.replace('http:', 'ws:') + '/collab/metadata', accountId: 'fixture', isCurrent: () => true, onReady() {}, onInvalidation() {} });
      stop();
    }, '/@fs/' + legacyFile.replaceAll('\\', '/'));
    await page.waitForTimeout(100);
    assert(messages.some(message => /closed before the connection is established/.test(message)), 'baseline should reproduce immediate CONNECTING close');
    baselineWarningReproduced = true;
    messages.length = 0;
  }
  await page.evaluate(async path => {
    const { createMetadataSubscription } = await import(path);
    for (let index = 0; index < 20; index++) {
      const stop = createMetadataSubscription({ url: location.origin.replace('http:', 'ws:') + '/collab/metadata', accountId: 'fixture', isCurrent: () => true, onReady() {}, onInvalidation() {} });
      stop();
    }
    await new Promise(resolve => setTimeout(resolve, 30));
    let socket, invalidations = 0;
    const stop = createMetadataSubscription({ url: location.origin.replace('http:', 'ws:') + '/collab/metadata', accountId: 'fixture', isCurrent: () => true, onReady() {}, onInvalidation() { invalidations++; },
      makeSocket: url => { socket = new WebSocket(url); return socket; } });
    await new Promise(resolve => setTimeout(resolve, 1));
    if (!socket || socket.readyState !== WebSocket.CONNECTING) throw new Error('Expected delayed handshake fixture');
    stop();
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error('Cancelled socket did not close')), 1500);
      socket.addEventListener('close', () => { clearTimeout(deadline); resolve(); }, { once: true });
    });
    if (invalidations !== 0) throw new Error('Disposed subscription delivered data');
  }, currentPath);
  await page.waitForTimeout(100);
  assert(!messages.some(message => /closed before the connection is established/.test(message)), 'new cleanup should not abort pending handshake');
  console.log(JSON.stringify({ baselineWarningReproduced, immediateRemounts: 20, pendingHandshakeCleanup: 'passed', prematureCloseWarnings: 0 }));
} finally { await browser?.close(); await rig.close(); }
