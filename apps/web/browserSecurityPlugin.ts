import { readFileSync, existsSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ProxyOptions } from 'vite';
import { browserAuthority, browserSecurityHeaders, managedBrowserHeaders, validateBrowserSecuritySettings, type BrowserSecurityOptions } from '../../packages/shared/src/browserSecurity.js';
import { normalizeIp } from '../../packages/shared/src/clientIp.js';
import { createConnectionEventLog, type ConnectionEventLog } from '../../packages/shared/src/connectionEvents.js';

const settings = validateBrowserSecuritySettings(JSON.parse(readFileSync(new URL('../../infra/nginx/browser-security.settings.json', import.meta.url), 'utf8')));

type RequestPolicy = BrowserSecurityOptions & { cloudflareIngress?: boolean };
export function browserSecurityForRequest(request: IncomingMessage, options: RequestPolicy) {
    let authority: string | undefined, invalidHost = false;
    try { authority = browserAuthority(request.headers.host ?? ''); } catch { invalidHost = true; }
    const headers = browserSecurityHeaders({ ...options, authority });
    const peer = normalizeIp(request.socket.remoteAddress);
    const trustedCloudflare = options.cloudflareIngress && (peer === '127.0.0.1' || peer === '::1') &&
      !invalidHost && new URL(`https://${authority}`).hostname.endsWith('.trycloudflare.com');
    if (trustedCloudflare && request.headers['x-forwarded-proto'] === 'https' && options.hstsMaxAge !== undefined && options.hstsMaxAge !== null) {
      headers['Strict-Transport-Security'] = `max-age=${options.hstsMaxAge}`;
    }
    return { headers, authority, invalidHost, trustedCloudflare };
}

export function browserSecurityMiddleware(options: RequestPolicy, staticRoot?: string) {
  return (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const { headers, authority, invalidHost, trustedCloudflare } = browserSecurityForRequest(request, options);
    for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
    if (invalidHost) { response.statusCode = 400; response.end(); return; }
    if (trustedCloudflare && request.headers['x-forwarded-proto'] === 'http') {
      const location = new URL(request.url ?? '/', `https://${authority}`);
      // A network-path request target must not turn this into an open redirect.
      if (location.host !== authority) { response.statusCode = 400; response.end(); return; }
      response.writeHead(308, { Location: location.href }); response.end(); return;
    }
    if (staticRoot) {
      try {
        const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
        if (/^\/(?:assets|images|fonts)\//.test(pathname)) {
          const target = resolve(staticRoot, '.' + decodeURIComponent(pathname));
          const path = relative(staticRoot, target);
          if (path.startsWith('..') || isAbsolute(path) || !existsSync(target)) { response.statusCode = 404; response.end(); return; }
        }
      } catch { response.statusCode = 400; response.end(); return; }
    }
    next();
  };
}

const proxyHeaderNames = new Set([...managedBrowserHeaders.map(name => name.toLowerCase()), 'strict-transport-security']);
export function applyBrowserProxyHeaders(upstream: IncomingMessage, request: IncomingMessage, options: RequestPolicy) {
  for (const name of Object.keys(upstream.headers)) if (proxyHeaderNames.has(name.toLowerCase())) delete upstream.headers[name];
  for (const [name, value] of Object.entries(browserSecurityForRequest(request, options).headers)) upstream.headers[name.toLowerCase()] = value;
}

function socketKind(url = '') {
  const path = url.split('?')[0];
  if (path === '/collab/metadata') return 'metadata';
  if (path.startsWith('/demo-collab/')) return 'demo';
  if (path.startsWith('/collab/')) return 'board';
  if (path === '/api/health/ws') return 'startup';
  return path.endsWith('/run-events') || path === '/api/run-events/local' ? 'run' : 'other';
}

type BrowserProxy = Parameters<NonNullable<ProxyOptions['configure']>>[0];
let proxyConnectionSequence = 0;
export function configureBrowserSecurityProxy(proxy: BrowserProxy, options: RequestPolicy, log?: ConnectionEventLog) {
  proxy.on('proxyRes', (upstream, request) => applyBrowserProxyHeaders(upstream, request, options));
  if (!log) return;
  proxy.on('proxyReqWs', (outgoing, request, client) => {
    const connectionId = ++proxyConnectionSequence, kind = socketKind(request.url), started = performance.now();
    const record = (event: string, fields: Record<string, unknown> = {}) => log.write(event, { connectionId, kind, pid: process.pid, durationMs: Math.round(performance.now() - started), ...fields });
    record('ws.request');
    client.once('close', () => record('ws.socket_close', { side: 'client' }));
    client.once('error', error => record('ws.socket_error', { side: 'client', code: (error as NodeJS.ErrnoException).code ?? 'OTHER' }));
    outgoing.once('response', response => record('ws.http_rejected', { status: response.statusCode }));
    outgoing.once('error', error => record('ws.request_error', { code: (error as NodeJS.ErrnoException).code ?? 'OTHER' }));
    outgoing.once('upgrade', (response, upstream) => {
      record('ws.upgrade', { status: response.statusCode });
      upstream.once('close', () => record('ws.socket_close', { side: 'upstream' }));
      upstream.once('error', error => record('ws.socket_error', { side: 'upstream', code: (error as NodeJS.ErrnoException).code ?? 'OTHER' }));
    });
  });
}

export function browserSecurityPlugin(): Plugin {
  // This opt-in affects Vite only; Docker uses the checked-in generated Nginx file.
  const mode = process.env.OVERDRIVE_BROWSER_CSP_MODE ?? settings.mode;
  const explicit = process.env.OVERDRIVE_BROWSER_CONNECT_ORIGINS?.split(',').filter(Boolean) ?? [];
  const apiOrigins = ['VITE_API_BASE_URL', 'VITE_COLLAB_WS_URL', 'VITE_EXEC_API_URL'].flatMap(name => {
    const value = process.env[name];
    return value && /^[a-z]+:\/\//i.test(value) ? [new URL(value).origin] : [];
  });
  let options: RequestPolicy = validateBrowserSecuritySettings({ ...settings, mode: mode as BrowserSecurityOptions['mode'], connectOrigins: [...settings.connectOrigins, ...explicit, ...apiOrigins] });
  let log: ConnectionEventLog | undefined;
  let previewMode = false;
  return {
    name: 'overdrive-browser-security',
    config(_config, environment) { previewMode = environment.isPreview === true; },
    configResolved(config) {
      const resolvedOrigins = ['VITE_API_BASE_URL', 'VITE_COLLAB_WS_URL', 'VITE_EXEC_API_URL'].flatMap(name => {
        const value = config.env[name]; return value && /^[a-z]+:\/\//i.test(value) ? [new URL(value).origin] : [];
      });
      options = { ...validateBrowserSecuritySettings({ ...options, connectOrigins: [...new Set([...(options.connectOrigins ?? []), ...resolvedOrigins])] }),
        development: config.command === 'serve' && !previewMode, cloudflareIngress: process.env.OVERDRIVE_CLOUDFLARE_INGRESS === '1' };
      if (process.env.OVERDRIVE_CONNECTION_DIAGNOSTICS === '1') log = createConnectionEventLog(process.env.OVERDRIVE_CONNECTION_LOG_DIR ?? resolve(config.root, '../../.tmp/quick-tunnel'), 'vite');
      const seen = new Set<object>();
      const configured = new WeakSet<object>();
      for (const map of [config.server.proxy, config.preview.proxy]) {
        if (!map || seen.has(map)) continue; seen.add(map);
        for (const [path, item] of Object.entries(map)) {
          const proxyOptions: ProxyOptions = typeof item === 'string' ? { target: item } : item;
          map[path] = proxyOptions;
          if (configured.has(proxyOptions)) continue; configured.add(proxyOptions);
          const previous = proxyOptions.configure;
          proxyOptions.configure = (proxy, value) => { previous?.(proxy, value); configureBrowserSecurityProxy(proxy, options, log); };
        }
      }
    },
    configureServer(server) {
      server.middlewares.use(browserSecurityMiddleware({ ...options, development: true, cloudflareIngress: process.env.OVERDRIVE_CLOUDFLARE_INGRESS === '1' }, resolve(server.config.root, server.config.publicDir)));
      server.httpServer?.once('close', () => log?.close());
    },
    configurePreviewServer(server) {
      server.middlewares.use(browserSecurityMiddleware(options, resolve(server.config.root, server.config.build.outDir)));
      server.httpServer.once('close', () => log?.close());
    },
  };
}
