import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { STARTUP_SOCKET_PROBE_PATH, STARTUP_SOCKET_PROBE_HEADER } from '../packages/shared/src/startupSocketProbe.js';

// Exercise a dedicated transport endpoint; never borrow a board's authenticated channel.
export function probeWss(origin, timeoutMs = 5000, token = process.env.OVERDRIVE_STARTUP_PROBE_TOKEN) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return Promise.reject(new Error('PROBE_TOKEN_MISSING'));
  const url = new URL(STARTUP_SOCKET_PROBE_PATH, origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url.href, { origin, headers: { [STARTUP_SOCKET_PROBE_HEADER]: token }, followRedirects: false, maxPayload: 1024 });
    const nonce = randomUUID();
    let opened = false;
    let done = false;
    const timer = setTimeout(() => finish(opened ? 'PONG_TIMEOUT' : 'HANDSHAKE_TIMEOUT'), timeoutMs);
    function finish(reason) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (reason) {
        reject(new Error(reason));
        ws.terminate();
      } else {
        resolve();
        ws.close(1000);
        const cleanup = setTimeout(() => ws.terminate(), 1000);
        cleanup.unref();
        ws.once('close', () => clearTimeout(cleanup));
      }
    }
    ws.on('error', error => finish(error.code || 'CONNECTION_ERROR'));
    ws.once('close', code => finish('CLOSED_' + code));
    ws.once('unexpected-response', (_, response) => {
      response.destroy();
      finish('HTTP_' + response.statusCode);
    });
    ws.once('open', () => {
      opened = true;
      ws.ping(nonce);
    });
    ws.on('pong', data => {
      if (data.toString() === nonce) finish();
    });
  });
}

if (import.meta.main) {
  const origin = process.argv[2];
  if (!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(origin)) throw Error('Invalid Quick Tunnel origin');
  try {
    await probeWss(origin);
    console.log('PONG');
  } catch (error) {
    console.log(error.message);
    process.exitCode = 1;
  }
}
