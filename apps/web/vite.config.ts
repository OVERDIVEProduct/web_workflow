import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    allowedHosts: ['.trycloudflare.com'],
    proxy: {
      '^/api/(runs|steps)(?:/|$)': {
        target: 'http://127.0.0.1:3001',
        bypass: (request) => {
          const host = request.headers.host ?? '';
          if (!/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(host) ||
              request.headers['cf-ray'] || request.headers['x-forwarded-host']) {
            return false;
          }
        },
      },
    },
  },
});
