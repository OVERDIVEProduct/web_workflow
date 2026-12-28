import WebSocket from 'ws';
import { validExecutionSession } from './runStore.js';
import { diagnostic, observeSocket } from './diagnostics/log.js';
import { processWebSocketQuotas, websocketPrincipal, websocketMessageBytes, closeForQuota, rejectWebSocketUpgrade } from './webSocketQuotas.js';
import { createStartupSocketProbe } from './startupSocketProbe.js';
import { STARTUP_SOCKET_PROBE_PATH } from '../../../packages/shared/src/startupSocketProbe.js';

// Only invalidation signals cross this channel. REST remains the authority for
// current ACL, result payloads, cancellation and the revision contract.
export function attachRunEventsGateway(server, {
  boardStore, localStore, allowedOrigins, authorize, localAllowed,
  quotas = processWebSocketQuotas,
  startupProbe,
  heartbeatMs = 10_000, batchMs = 75, maxClients = quotas.limits.runConnections, maxPerBoard = quotas.limits.runPerBoard,
}) {
  const wss = new WebSocket.Server({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  const clients = new Map();
  const admissions = new Set();
  const probe = createStartupSocketProbe({ ...startupProbe, allowedOrigins, quotas });
  let closed = false;
  const send = (ws, type) => {
    if (ws.readyState !== WebSocket.OPEN || ws.quotaStopped) return;
    const payload = JSON.stringify({ type });
    if (ws.bufferedAmount + Buffer.byteLength(payload) > 16 * 1024) { closeForQuota(ws, quotas.limits.closeMs); return; }
    ws.send(payload, error => { if (error) ws.terminate(); });
  };
  const close = (ws, code, reason) => {
    if (ws.readyState === WebSocket.OPEN) ws.close(code, reason);
  };
  async function flush(ws, client) {
    if (client.checking || !client.subscribed || ws.readyState !== WebSocket.OPEN) return;
    client.checking = true;
    const dirty = client.dirty, initial = !client.ready;
    client.dirty = false;
    try {
      if (client.boardId) {
        const session = await authorize(client.request, client.boardId, client.session);
        if (!session) { close(ws, 4403, 'Board access denied'); return; }
        client.session = session;
      }
      if (clients.get(ws) !== client || ws.readyState !== WebSocket.OPEN) return;
      if (initial) {
        client.ready = true;
        clearTimeout(client.subscribeTimeout);
        send(ws, 'run.ready');
      }
      else if (dirty) send(ws, 'run.invalidate');
      else send(ws, 'run.heartbeat');
    } catch {
      diagnostic('run.stream_acl_error', {boardId:client.boardId}, 'warn');
      close(ws, 1011, 'Authorization unavailable');
    } finally {
      client.checking = false;
      if (client.dirty && ws.readyState === WebSocket.OPEN) schedule(ws, client);
    }
  }
  function schedule(ws, client) {
    if (client.timer || client.checking) return;
    client.timer = setTimeout(() => { client.timer = null; void flush(ws, client); }, batchMs);
    client.timer.unref?.();
  }
  const changed = event => {
    for (const [ws, client] of clients) {
      if (!client.subscribed) continue;
      if (client.boardId
        ? event.boardId !== client.boardId || (client.runId && event.id !== client.runId)
        : event.boardId || event.id !== client.runId || event.owner.kind !== 'local' || event.owner.id !== client.key) continue;
      client.dirty = true;
      schedule(ws, client);
    }
  };
  const unsubscribe = [boardStore.subscribe(changed), localStore.subscribe(changed)];
  const reject = (socket, status) => {
    if (!socket.destroyed) socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };
  async function upgrade(request, socket, head) {
    let url;
    try { url = new URL(request.url ?? '/', 'http://localhost'); } catch { return reject(socket, '400 Bad Request'); }
    if (url.pathname === STARTUP_SOCKET_PROBE_PATH) return probe.upgrade(request, socket, head);
    const match = /^\/api\/boards\/([^/]+)\/run-events$/.exec(url.pathname);
    const local = url.pathname === '/api/run-events/local';
    if (!match && !local) return reject(socket, '404 Not Found');
    if (closed || clients.size >= maxClients) return reject(socket, '503 Service Unavailable');
    if (url.search || !request.headers.origin || (local ? !localAllowed(request) : !allowedOrigins.has(request.headers.origin))) return reject(socket, '403 Forbidden');
    let boardId;
    try { boardId = match ? decodeURIComponent(match[1]) : undefined; } catch { return reject(socket, '400 Bad Request'); }
    if (boardId && boardId.length > 256) return reject(socket, '400 Bad Request');
    let admission;
    try {
      admission = quotas.reserveConnection('run', socket, { maxClients, maxPerBoard }); admissions.add(admission);
      const session = boardId ? await authorize(request, boardId) : undefined;
      if (!admission.active || closed) return;
      if (boardId && !session) return reject(socket, '403 Forbidden');
      const principal = session ? websocketPrincipal(session) : undefined;
      if (principal) admission.identify(principal, boardId);
      wss.handleUpgrade(request, socket, head, ws => {
        if (!admission.bind(ws)) return;
        const client = { request, boardId, session, principal, alive: true, subscribed: false, ready: false };
        clients.set(ws, client);
        observeSocket(ws, 'run', boardId, request);
        client.subscribeTimeout = setTimeout(() => { if (!client.ready) ws.terminate(); }, 10_000);
        client.subscribeTimeout.unref?.();
        ws.on('pong', () => { client.alive = true; });
        ws.on('message', raw => {
          if (!quotas.consume(ws, client.principal, websocketMessageBytes(raw))) return closeForQuota(ws, quotas.limits.closeMs);
          if (client.subscribed) return close(ws, 1008, 'Read-only stream');
          let message;
          try { message = JSON.parse(String(raw)); } catch { return close(ws, 1008, 'Invalid subscription'); }
          if (!message || message.type !== 'subscribe' || (message.runId !== undefined && !validExecutionSession(message.runId))) return close(ws, 1008, 'Invalid subscription');
          client.runId = message.runId;
          if (local) {
            if (!validExecutionSession(message.sessionKey) || !client.runId || !localStore.owns(client.runId, {kind:'local', id:message.sessionKey})) return close(ws, 4403, 'Run access denied');
            client.key = message.sessionKey;
            try {
              client.principal = `local:${client.key}`;
              admission.identify(client.principal);
              admission.finish();
            } catch { admission.finish(); closeForQuota(ws, quotas.limits.closeMs); return; }
          }
          client.subscribed = true;
          void flush(ws, client);
        });
        ws.on('error', () => ws.terminate());
        ws.once('close', () => { clearTimeout(client.subscribeTimeout); clearTimeout(client.timer); clients.delete(ws); admissions.delete(admission); });
      });
    } catch (error) {
      admission?.finish();
      rejectWebSocketUpgrade(socket, error.code === 'WS_QUOTA_EXCEEDED' ? error.status : 503);
    } finally {
      // Local ownership is established by the first subscription, within the same timeout.
      if (!local || !admission?.active) admission?.finish();
      if (admission && !admission.active) admissions.delete(admission);
    }
  }
  server.on('upgrade', upgrade);
  const heartbeat = setInterval(() => {
    for (const [ws, client] of clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (!client.alive) { diagnostic('run.stream_heartbeat_timeout', {boardId:client.boardId}, 'warn'); ws.terminate(); continue; }
      client.alive = false;
      ws.ping(undefined, false, error => { if (error) ws.terminate(); });
      void flush(ws, client);
    }
  }, heartbeatMs);
  heartbeat.unref?.();
  return {
    // Metadata notifications accelerate revocation; heartbeat also independently
    // verifies session and ACL when the metadata feed is unavailable.
    recheck(ids) { for (const [ws, c] of clients) if (c.session && ids.has(c.session.id)) { c.dirty = true; schedule(ws,c); } },
    close() { closed = true; clearInterval(heartbeat); server.off('upgrade', upgrade); probe.close(); unsubscribe.forEach(stop => stop()); for (const admission of admissions) admission.cancel(); admissions.clear(); for (const ws of clients.keys()) ws.terminate(); wss.close(); },
  };
}
