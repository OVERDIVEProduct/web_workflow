import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { matchPath } from 'react-router';
import type { Connect, Plugin } from 'vite';
import { PAGE_ROUTE_PATTERNS } from './src/app/routes.ts';

/** Runs after Vite's proxy/static middleware and HTML fallback. */
export function pageStatusPlugin(): Plugin {
  return {
    name: 'overdrive-page-status',
    configureServer(server) {
      return () => server.middlewares.use(notFoundFallback(
        resolve(server.config.root, 'index.html'),
        (url, html) => server.transformIndexHtml(url, html),
      ));
    },
    configurePreviewServer(server) {
      return () => server.middlewares.use(notFoundFallback(
        resolve(server.config.root, server.config.build.outDir, 'index.html'),
      ));
    },
  };
}

function notFoundFallback(
  indexFile: string,
  transform?: (url: string, html: string) => Promise<string>,
): Connect.NextHandleFunction {
  return async (request, response, next) => {
    // Only intercept requests that fell through to the SPA shell. Existing files,
    // Vite modules and upstream API responses have already been handled.
    if (request.url?.split('?')[0] !== '/index.html') return next();
    const originalUrl = request.originalUrl ?? request.url;
    try {
      const pathname = decodeURI(originalUrl.split('?')[0]);
      if (pathname === '/index.html' || PAGE_ROUTE_PATTERNS.some(path => matchPath(path, pathname))) return next();
      response.statusCode = 404;
      response.setHeader('Cache-Control', 'no-store');
      // Unmatched service paths must never receive the application's HTML.
      if (/^\/(?:api|backend|collab|demo-collab)(?:\/|$)/.test(pathname)) {
        response.end();
        return;
      }
      let html = await readFile(indexFile, 'utf8');
      if (transform) html = await transform(originalUrl, html);
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end(request.method === 'HEAD' ? undefined : html);
    } catch (error) {
      next(error);
    }
  };
}
