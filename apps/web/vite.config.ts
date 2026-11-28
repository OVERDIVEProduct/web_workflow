import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // Quick Tunnel forwards a trycloudflare.com Host header to Vite.
    // Keep the allow-list narrow instead of disabling Vite's host protection.
    allowedHosts: ['.trycloudflare.com'],
  },
});
