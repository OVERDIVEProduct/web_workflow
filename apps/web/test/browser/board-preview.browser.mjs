import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { YJS_DURABILITY_MESSAGE } from "../../../../packages/shared/src/yjsDurability.js";
// Run with CHROME_PATH=/path/to/chromium node apps/web/test/browser/board-preview.browser.mjs.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { createServer as createHttpServer } from "node:http";

const integration = process.argv.includes("--editor");
const fixture = integration ? "board-preview-editor.html" : "board-preview.html";
let collaboration;
let roomSockets;
let collaborationUrl;
let collaborationDocs;
if (integration) {
  const { default: WebSocket } = await import("ws");
  const { setupWSConnection, docs, getYDoc } = await import("@y/websocket-server/utils");
  collaborationDocs = docs;
  collaboration = createHttpServer();
  roomSockets = new WebSocket.Server({ server: collaboration });
  for (const id of ["test", "empty"]) {
    getYDoc("collab/overdrive-" + id).getMap("workflowMetadata").set("initialized", true);
  }
  roomSockets.on("connection", (socket, request) => {
    setupWSConnection(socket, request);
    socket.on("message", data => {
      const decoder = decoding.createDecoder(new Uint8Array(data));
      if (decoding.readVarUint(decoder) !== YJS_DURABILITY_MESSAGE) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, YJS_DURABILITY_MESSAGE);
      encoding.writeVarString(encoder, JSON.stringify({ id: decoding.readVarUint(decoder),
        updateSeq: 1, boardRevision: 1, moduleRevisions: { canvas: 1, workflow: 1 } }));
      socket.send(encoding.toUint8Array(encoder));
    });
  });
  collaboration.listen(0, "127.0.0.1");
  await once(collaboration, "listening");
  collaborationUrl = `ws://127.0.0.1:${collaboration.address().port}`;
}

const server = await createServer({
  root: fileURLToPath(new URL("../../", import.meta.url)),
  server: {
    host: "127.0.0.1", port: 0, hmr: { overlay: false },
    proxy: integration ? { "^/collab(?:/|$)": { target: collaborationUrl, ws: true } } : undefined,
  },
});
const profile = await mkdtemp(join(tmpdir(), "overdrive-board-preview-"));
let browser;
let socket;
try {
  await server.listen();
  const port = server.httpServer.address().port;
  browser = spawn(process.env.CHROME_PATH ?? "chromium", [
    "--headless", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    "--disable-background-networking", "--no-first-run", "--remote-debugging-port=0",
    "--window-size=1280,900", `--user-data-dir=${profile}`,
    `http://127.0.0.1:${port}/test/browser/${fixture}`,
  ], { stdio: "ignore" });
  let launchError;
  browser.once("error", error => { launchError = error; });
  let debugPort;
  for (let attempt = 0; attempt < 80 && !debugPort; attempt += 1) {
    if (launchError) throw launchError;
    try {
      debugPort = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await delay(100);
    }
  }
  assert.ok(debugPort, "Chromium did not start");
  const pages = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  const page = pages.find(item => item.type === "page" && item.url.includes(fixture));
  assert.ok(page, "Preview fixture did not open");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, "open", { signal: AbortSignal.timeout(5000) });

  let nextId = 0;
  function send(method, params) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        socket.removeEventListener("message", receive);
        reject(new Error("Chromium command timed out"));
      }, 5000);
      function receive({ data }) {
        const message = JSON.parse(data);
        if (message.id !== id) return;
        clearTimeout(timeout);
        socket.removeEventListener("message", receive);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      }
      socket.addEventListener("message", receive);
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  let result;
  for (let attempt = 0; attempt < 125 && !result; attempt += 1) {
    const response = await send("Runtime.evaluate", {
      expression: `(() => {
        const button = document.querySelector('[data-test-native-click]');
        if (button) {
          button.removeAttribute('data-test-native-click');
          const rect = button.getBoundingClientRect();
          const x = rect.x + rect.width / 2;
          const y = rect.y + rect.height / 2;
          return { click: { x, y } };
        }
        const gesture = document.body?.dataset.gesture;
        if (gesture) {
          delete document.body.dataset.gesture;
          const rect = document.querySelector('.board-preview-flow [data-id="note"]').getBoundingClientRect();
          return { gesture, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        }
        const resize = document.body?.dataset.testResize;
        if (resize) {
          delete document.body.dataset.testResize;
          return { resize };
        }
        return { output: document.getElementById('result')?.textContent };
      })()`,
      returnByValue: true,
    });
    const value = response.result?.value;
    if (value?.gesture) {
      const { x, y, gesture } = value;
      const mouse = params => send("Input.dispatchMouseEvent", { x, y, ...params });
      await mouse({ type: "mouseMoved" });
      if (gesture === "drag") {
        await mouse({ type: "mousePressed", button: "left", clickCount: 1 });
        await mouse({ type: "mouseMoved", buttons: 1, x: x + 80, y: y + 40 });
        await mouse({ type: "mouseReleased", button: "left", x: x + 80, y: y + 40 });
      } else {
        await mouse({ type: "mouseWheel", deltaY: gesture === "in" ? -120 : 120, deltaX: 0 });
      }
    } else if (value?.click) {
      for (const type of ["mousePressed", "mouseReleased"]) {
        await send("Input.dispatchMouseEvent", { type, ...value.click, button: "left", clickCount: 1 });
      }
    } else if (value?.resize === "narrow") {
      await send("Emulation.setDeviceMetricsOverride", { width: 690, height: 520, deviceScaleFactor: 1, mobile: false });
    } else if (value?.resize === "restore") {
      await send("Emulation.clearDeviceMetricsOverride", {});
    } else if (value?.output) result = JSON.parse(value.output);
    else await delay(200);
  }
  assert.ok(result?.passed, result?.error ?? "Preview fixture did not produce a test result");
  console.log(JSON.stringify(result));
} finally {
  socket?.close();
  if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
    browser.kill();
    await once(browser, "exit");
  }
  for (const client of roomSockets?.clients ?? []) client.terminate();
  roomSockets?.close();
  for (const doc of collaborationDocs?.values() ?? []) doc.destroy();
  collaborationDocs?.clear();
  collaboration?.close();
  await server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
