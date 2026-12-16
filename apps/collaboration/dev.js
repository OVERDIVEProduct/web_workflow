// Legacy template/test server is not the formal board gateway.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
if (process.env.NODE_ENV === "production") throw new Error("Legacy collaboration is disabled in production.");
process.env.HOST = "127.0.0.1";
const require = createRequire(import.meta.url);
await import(pathToFileURL(join(dirname(require.resolve("@y/websocket-server/package.json")), "src/server.js")).href);
