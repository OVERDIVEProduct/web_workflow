import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const mainApiTarget = process.env.OVERDRIVE_MAIN_API_PROXY_TARGET ?? 'http://127.0.0.1:8787';
const executionApiTarget = process.env.OVERDRIVE_EXECUTION_API_PROXY_TARGET ?? 'http://127.0.0.1:3001';
const collaborationTarget = process.env.OVERDRIVE_COLLAB_PROXY_TARGET ?? 'ws://localhost:1234';

export default defineConfig({
  plugins: [react()],
  server: {
    allowedHosts: ['.trycloudflare.com'],
    proxy: {
      "^/api/public/(?:youbike|steps|runs(?:/[a-z0-9-]+(?:/cancel)?)?)$": executionApiTarget,
      '^/api/(runs|steps)(?:/|$)': {
        target: executionApiTarget,
        bypass: (request) => {
          const host = request.headers.host ?? '';
          if (!/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(host) ||
              request.headers['cf-ray'] || request.headers['x-forwarded-host']) {
            return false;
          }
        },
      },
      '^/backend(?:/|$)': {
        target: mainApiTarget,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/backend/, '') || '/',
      },
      '^/collab(?:/|$)': {
        target: collaborationTarget,
        changeOrigin: true,
        ws: true,
        rewrite: (path) => path.replace(/^\/collab/, '') || '/',
      },
    },
  },
});
