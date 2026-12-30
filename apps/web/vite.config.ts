import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { normalizeIp } from "../../packages/shared/src/clientIp.js";
import { browserSecurityPlugin } from "./browserSecurityPlugin.ts";
import { pageStatusPlugin } from "./pageStatusPlugin.ts";

const mainApiTarget =
  process.env.OVERDRIVE_MAIN_API_PROXY_TARGET ?? "http://127.0.0.1:8787";
// Collaboration uses the same authenticated API gateway as board requests.
const collaborationApiTarget = mainApiTarget;
const executionApiTarget =
  process.env.OVERDRIVE_EXECUTION_API_PROXY_TARGET ?? "http://127.0.0.1:3001";
export default defineConfig({
  plugins: [browserSecurityPlugin(), pageStatusPlugin(), react()],
  server: {
    allowedHosts: [".trycloudflare.com"],
    proxy: {
      "^/api/health/ws$": { target: executionApiTarget, ws: true },
      "^/api/(?:webhooks/|boards/[^/]+/trigger(?:\\?|$))": {
        target: executionApiTarget,
      },
      "^/api/boards/[^/]+/discord-connections(?:\\?|$)": {
        target: executionApiTarget,
      },
      "^/api/boards/[^/]+/schedule(?:\\?|$)": {
        target: executionApiTarget,
      },
      "^/api/boards/[^/]+/run-events$": {
        target: executionApiTarget,
        ws: true,
      },
      "^/api/run-events/local$": { target: executionApiTarget, ws: true },
      // Board runs require server-verified ACL/session, including authorized tunnel clients.
      "^/api/boards/[^/]+/(?:runs|steps)(?:/|\\?|$)": {
        target: executionApiTarget,
      },
      "^/api/public/(?:youbike|steps|runs(?:/[a-z0-9-]+(?:/cancel)?)?)(?:\\?.*)?$":
        executionApiTarget,
      "^/api/(runs|steps)(?:/|\\?|$)": {
        target: executionApiTarget,
        bypass: (request) => {
          const host = request.headers.host ?? "";
          if (
            !/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(host) ||
            request.headers["cf-ray"] ||
            request.headers["x-forwarded-host"]
          ) {
            return false;
          }
        },
      },
      "^/backend(?:/|$)": {
        target: mainApiTarget,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/backend/, "") || "/",
        configure(proxy) {
          proxy.on("proxyReq", (outgoing, request) => {
            const peer = normalizeIp(request.socket.remoteAddress);
            const cloudflare =
              process.env.OVERDRIVE_CLOUDFLARE_INGRESS === "1" &&
              (peer === "127.0.0.1" || peer === "::1");
            const source = cloudflare
              ? normalizeIp(request.headers["cf-connecting-ip"])
              : peer;
            outgoing.removeHeader("forwarded");
            outgoing.removeHeader("x-forwarded-for");
            outgoing.removeHeader("cf-connecting-ip");
            outgoing.removeHeader("x-overdrive-client-ip");
            if (source) outgoing.setHeader("x-overdrive-client-ip", source);
          });
        },
      },
      "^/collab(?:/|$)": {
        target: collaborationApiTarget,
        changeOrigin: true,
        ws: true,
      },
      "^/demo-collab(?:/|$)": {
        target: collaborationApiTarget,
        changeOrigin: true,
        ws: true,
      },
    },
  },
});
