import { localBoards } from "./board-lock-local.mjs";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "vite";
import { createInterface } from "node:readline";
import { once } from "node:events";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const live = process.argv.includes("--mysql");
const port = live ? Number(process.env.BOARD_LOCK_LIVE_PORT ?? 5198) : 5196;
const apiPort = Number(process.env.BOARD_LOCK_API_PORT ?? 18787);
const executionPort = Number(process.env.BOARD_LOCK_EXECUTION_PORT ?? 13001);
const services = [];
let container, server;
const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8" }).trim();
async function start(file, port, env) {
  // An unrelated service already listening on this port must never satisfy readiness.
  const child = spawn(process.execPath, [root + "apps/api/src/" + file], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  services.push(child);
  child.stdout.pipe(process.stdout);
  const lines = createInterface({ input: child.stdout });
  const timer = setTimeout(() => child.kill(), 30000);
  try {
    for await (const line of lines) {
      if (line.endsWith("http://127.0.0.1:" + port)) return;
    }
    throw Error(file + " stopped before listening on port " + port);
  } finally {
    clearTimeout(timer);
    lines.close();
  }
}
async function stack() {
  const password = randomBytes(24).toString("hex");
  const admin = randomBytes(24).toString("hex");
  container = docker(
    "run",
    "-d",
    "--rm",
    "--tmpfs",
    "/var/lib/mysql",
    "--hostname",
    "issue74-comments-isolated",
    "-p",
    "127.0.0.1::3306",
    "-e",
    "MYSQL_ROOT_PASSWORD=" + admin,
    "-e",
    "MYSQL_USER=probe",
    "-e",
    "MYSQL_PASSWORD=" + password,
    "-e",
    "MYSQL_DATABASE=overdrive",
    "mysql:8.4",
  );
  const mysqlPort = docker("port", container, "3306/tcp").match(
    /^127\.0\.0\.1:(\d+)$/,
  )[1];
  const mysql = [
    "exec",
    "-i",
    "-e",
    "MYSQL_PWD=" + admin,
    container,
    "mysql",
    "-uroot",
    "-h127.0.0.1",
  ];
  for (let i = 0; ; i++) {
    try {
      execFileSync("docker", [...mysql, "-e", "SELECT 1"], { stdio: "ignore" });
      break;
    } catch (e) {
      if (i >= 90) throw e;
      await delay(1000);
    }
  }
  execFileSync("docker", mysql, {
    input: readFileSync(root + "mysql/S14_全新資料庫初始化.sql"),
  });
  const origin = `http://127.0.0.1:${port}`;
  const env = {
    PATH: process.env.PATH,
    NODE_ENV: "development",
    GOOGLE_COOKIE_SECURE: "false",
    MYSQL_HOST: "127.0.0.1",
    MYSQL_DATABASE: "overdrive",
    MYSQL_USER: "probe",
    MYSQL_PASSWORD: password,
    MYSQL_PORT: mysqlPort,
    PORT: String(apiPort),
    API_PORT: String(executionPort),
    OVERDRIVE_BOARD_ALLOWED_ORIGINS: origin,
    EXECUTION_ALLOWED_ORIGINS: origin,
    API_CORS_ORIGIN: origin,
  };
  await start("server.js", apiPort, env);
  await start("executionServer.js", executionPort, env);
  Object.assign(process.env, {
    LOCK_MYSQL_ID: container,
    MYSQL_COMMENT_TEST_PORT: mysqlPort,
    MYSQL_COMMENT_TEST_PASSWORD: password,
    OVERDRIVE_MAIN_API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
    OVERDRIVE_EXECUTION_API_PROXY_TARGET: `http://127.0.0.1:${executionPort}`,
  });
}
try {
  if (live) await stack();
  server = await createServer({
    root: root + "apps/web",
    plugins: live ? [] : [localBoards],
    envPrefix: "BOARD_LOCK_TEST_PUBLIC_",
    envDir: false,
    cacheDir: root + "node_modules/.vite-lock-" + port,
    server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  });
  await server.listen();
  const cases = (
    live
      ? ["-access", "-execute", "-live", "-notifications"]
      : ["", "-comments", "-copy", "-settings", "-templates", "-tools"]
  ).map((s) => "board-lock" + s + ".browser.mjs");
  const filters = process.argv.slice(2).filter((s) => s !== "--mysql");
  if (!live) cases.push('board-actions.browser.mjs', 'board-transfer.browser.mjs');
  if (live) cases.push('resource-deletion.browser.mjs');
  if (live && filters.includes('s22-sharing')) cases.push('s22-sharing.browser.mjs');
  if (live) cases.push('s26-membership.browser.mjs');
  const files = filters.length
    ? filters.map((filter) => {
        const file = cases.find((f) => f === filter + ".browser.mjs");
        if (!file) throw Error("Unknown board lock test " + filter);
        return file;
      })
    : cases;
  const child = spawn(
    process.execPath,
    ["--test", "--test-concurrency=1", ...files],
    { cwd: new URL(".", import.meta.url), stdio: "inherit" },
  );
  process.exitCode = (await once(child, "exit"))[0] ?? 1;
} finally {
  await server?.close();
  for (const child of services) child.kill();
  if (container) docker("stop", container);
}
