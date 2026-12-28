import { timingSafeEqual } from 'node:crypto';
import WebSocket from 'ws';
import { STARTUP_SOCKET_PROBE_PATH, STARTUP_SOCKET_PROBE_HEADER } from '../../../packages/shared/src/startupSocketProbe.js';
import { processWebSocketQuotas, rejectWebSocketUpgrade } from './webSocketQuotas.js';

// Disabled by default. A launcher-only, short-lived capability checks transport,
// never subscribes to runs, authorizes a board, or reads a database.
export function createStartupSocketProbe({ token, ttlMs = 180_000, now = () => performance.now(), allowedOrigins, quotas = processWebSocketQuotas } = {}) {
  if (token !== undefined && (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || !Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 900_000)) {
    throw new Error('Invalid startup WebSocket probe configuration');
  }
  const expected = token ? Buffer.from(token, 'hex') : undefined;
  const expires = now() + ttlMs;
  const wss = new WebSocket.Server({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  const admissions = new Set(), sockets = new Set();
  let closed = false, attempts = 0;
  return {
    upgrade(request, socket, head) {
      if (closed || !expected) return rejectWebSocketUpgrade(socket, 404);
      const supplied = request.headers[STARTUP_SOCKET_PROBE_HEADER];
      if (request.url !== STARTUP_SOCKET_PROBE_PATH || !allowedOrigins?.has(request.headers.origin) || now() >= expires || attempts >= 3 ||
          typeof supplied !== 'string' || !/^[a-f0-9]{64}$/.test(supplied) || !timingSafeEqual(expected, Buffer.from(supplied, 'hex'))) {
        return rejectWebSocketUpgrade(socket, 403);
      }
      if (sockets.size >= 1) return rejectWebSocketUpgrade(socket, 503);
      let admission;
      try {
        admission = quotas.reserveConnection('run', socket); admissions.add(admission);
        admission.identify('startup-probe');
        wss.handleUpgrade(request, socket, head, ws => {
          if (!admission.bind(ws)) return;
          attempts++; sockets.add(ws);
          // ws replies to control Ping frames; application messages have no meaning here.
          ws.on('message', () => ws.close(1008, 'Transport probe only'));
          const deadline = setTimeout(() => ws.terminate(), 5000); deadline.unref?.();
          ws.once('close', () => { clearTimeout(deadline); sockets.delete(ws); admissions.delete(admission); });
        });
      } catch (error) {
        rejectWebSocketUpgrade(socket, error.code === 'WS_QUOTA_EXCEEDED' ? error.status : 503);
      } finally { admission?.finish(); if (admission && !admission.active) admissions.delete(admission); }
    },
    close() {
      closed = true; expected?.fill(0);
      for (const admission of admissions) admission.cancel(); admissions.clear();
      for (const ws of sockets) ws.terminate(); sockets.clear(); wss.close();
    },
  };
}
