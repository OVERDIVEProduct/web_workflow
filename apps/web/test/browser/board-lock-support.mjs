import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const BASE = "http://127.0.0.1:5196";
export const LIVE = `http://127.0.0.1:${Number(process.env.BOARD_LOCK_LIVE_PORT ?? 5198)}`;
export function runBoardTest(name, fn) {
  test(name, async (t) => {
    const browser = await chromium.launch({
      executablePath:
        process.env.CHROME_PATH ||
        (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    });
    t.after(() => browser.close());
    await fn(browser);
  });
}
export function db(...args) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      [fileURLToPath(new URL("./board-lock-db.mjs", import.meta.url)), ...args],
      { encoding: "utf8" },
    ),
  );
}
export function isolate(route) {
  const url = route.request().url();
  return url.startsWith(BASE + "/") &&
    !/^\/(api|backend|collab)\//.test(new URL(url).pathname)
    ? route.continue()
    : route.abort();
}
export async function transport(route) {
  // Retry only ECONNRESET on this idempotent Vite module GET, never board API calls.
  const response = await route.fetch({ maxRetries: 1 });
  const body = await response.text();
  await route.fulfill({
    response,
    body:
      body + `
WebsocketProvider.prototype.connect = function () {
  const peer = new Y.Doc();
  const seed = JSON.parse(sessionStorage.getItem('seed'));
  for (const node of seed.nodes) {
    const record = new Y.Map();
    peer.getMap('nodes').set(node.id,record);
    writeNode(record, {...node, draggable:true, connectable:true});
  }
  for (const group of seed.groups ?? []) peer.getMap("templateGroups").set(group.id,JSON.stringify(group));
  if (seed.groups?.length) for (const edge of seed.edges) peer.getMap("edges").set(edge.id,JSON.stringify(edge));
  peer.getMap('workflowMetadata').set('initialized',true);
  const receive = () => Y.applyUpdate(this.doc,Y.encodeStateAsUpdate(peer),this);
  receive();
  window.remoteMove = () => {
    peer.getMap('nodes').get('http-1').set('x',123);
    receive();
  };
  window.documentVersion = () => Array.from(Y.encodeStateVector(this.doc));
  if (sessionStorage.getItem("mockReceipts")) {
    this.wsconnected = true;
    // Match the provider open event so its idle timer sees a live test socket.
    this.wsLastMessageReceived = Date.now();
    this.ws = {readyState: WebSocket.OPEN, close() {}, send: bytes => {
      const request = decoding.createDecoder(bytes);
      if (decoding.readVarUint(request) !== YJS_DURABILITY_MESSAGE) return;
      this.wsLastMessageReceived = Date.now();
      const receipt = encoding.createEncoder();
      encoding.writeVarString(receipt, JSON.stringify({
        id: decoding.readVarUint(request), updateSeq: 1, boardRevision: 1,
        moduleRevisions: {canvas: 1, workflow: 1}
      }));
      queueMicrotask(() => this.messageHandlers[YJS_DURABILITY_MESSAGE](
        null, decoding.createDecoder(encoding.toUint8Array(receipt)), this, true));
    }};
    this.emit("status", [{status:"connected"}]);
  }
  this.synced = true;
};
`,
  });
}
