// A notification stream, never a result cache. REST is authoritative and is
// also the fallback when WebSocket is blocked by a proxy or unavailable.
export function watchRunEvents(options: {
  base: string; boardId?: string | null; runId?: string; sessionKey?: string;
  poll: () => Promise<number | null | undefined>;
  onDenied: () => void;
  makeSocket?: (url: string) => WebSocket;
  pageUrl?: string;
  heartbeatTimeoutMs?: number;
}) {
  // Browser-side diagnostics are optional; no result, URL or session key is sent.
  const report = (event: string, code?: number) => {
    if (!options.boardId || !import.meta.env?.VITE_COLLAB_DIAGNOSTICS || import.meta.env.VITE_COLLAB_DIAGNOSTICS !== '1') return;
    void fetch((import.meta.env.VITE_API_BASE_URL || '/backend').replace(/\/$/, '') + '/diagnostics/client', {method:'POST', credentials:'include', headers:{'content-type':'application/json'},
      body:JSON.stringify({event,boardId:options.boardId,runId:options.runId,code})}).catch(()=>{});
  };
  let stopped = false, ready = false, busy = false, pending = false, failures = 0;
  let socket: WebSocket | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    stopped = true; ready = false;
    clearTimeout(pollTimer); clearTimeout(reconnectTimer); clearTimeout(watchdog);
    if (socket) { const old = socket; socket = undefined; old.close(); }
  };
  const refresh = async () => {
    clearTimeout(pollTimer); pollTimer = undefined;
    if (stopped) return;
    if (busy) { pending = true; return; }
    busy = true;
    let delay: number | null | undefined;
    try { delay = await options.poll(); }
    catch { delay = -5000; }
    finally { busy = false; }
    if (stopped) return;
    // null means the REST consumer reached a terminal condition or denied access.
    if (delay === null) { stop(); return; }
    if (pending) { pending = false; void refresh(); return; }
    // Positive delays encode fallback cadence; negative delays request a retry
    // even while the stream is healthy (e.g. a transient REST failure).
    if (!ready || (delay !== undefined && delay < 0)) pollTimer = setTimeout(refresh, Math.abs(delay ?? 1200));
  };
  const armWatchdog = (ws: WebSocket) => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      if (socket === ws) { ws.close(); disconnected(ws); }
    }, options.heartbeatTimeoutMs ?? 30_000);
  };
  const disconnected = (ws?: WebSocket) => {
    if (stopped || (ws && socket !== ws)) return;
    if (ready || failures === 0) report("run.stream_fallback");
    socket = undefined; ready = false;
    clearTimeout(watchdog); clearTimeout(reconnectTimer);
    if (!pollTimer && !busy) void refresh();
    else if (busy) pending = true;
    reconnectTimer = setTimeout(connect, Math.min(15_000, 500 * 2 ** Math.min(failures++, 5)) + Math.random() * 250);
  };
  const connect = () => {
    if (stopped) return;
    try {
      const path = options.boardId ? `/boards/${encodeURIComponent(options.boardId)}/run-events` : '/run-events/local';
      const url = new URL(options.base.replace(/\/$/, '') + path, options.pageUrl ?? window.location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = (options.makeSocket ?? (address => new WebSocket(address)))(url.href);
      socket = ws;
      armWatchdog(ws);
      ws.onopen = () => {
        if (socket !== ws || stopped) return;
        ws.send(JSON.stringify({type:'subscribe', runId:options.runId, ...(options.boardId ? {} : {sessionKey:options.sessionKey})}));
      };
      ws.onmessage = event => {
        if (socket !== ws || stopped) return;
        let type: string;
        try { type = JSON.parse(event.data).type; } catch { return; }
        if (!['run.ready','run.invalidate','run.heartbeat'].includes(type)) return;
        armWatchdog(ws);
        if (type === 'run.ready') { ready = true; failures = 0; report("run.stream_ready"); void refresh(); }
        else if (ready && type === 'run.invalidate') void refresh();
      };
      ws.onclose = event => {
        if (socket !== ws || stopped) return;
        if ([4401,4403,4404].includes(event.code)) { report("run.stream_denied",event.code); stop(); options.onDenied(); return; }
        disconnected(ws);
      };
      ws.onerror = () => { if (socket === ws) { ws.close(); disconnected(ws); } };
    } catch { disconnected(); }
  };
  void refresh();
  connect();
  return Object.assign(stop, { refresh });
}
