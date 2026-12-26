// Run with node apps/web/test/browser/collaborative-results.browser.mjs.
// Real WorkflowEditor, Yjs, run WebSockets, board run API, scheduler and RunStore.
// Only account identity, board storage and permissions are in-memory fixtures.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "playwright/test";
import { createServer } from "vite";
import { attachBoardCollaborationGateway } from "../../../api/src/boardModules/boardCollaboration.js";
import { createBoardRunHandler } from "../../../api/src/boardModules/boardRunHandler.js";
import { RunStore } from "../../../api/src/runStore.js";
import { attachRunEventsGateway } from "../../../api/src/runEventsGateway.js";

const boardId = "board-collaborative-results";
const roles = { Alice: "editor", Bob: "editor", Carol: "viewer" };
const graph = {
  nodes: [
    { id: "trigger", type: "manualTrigger", position: { x: 140, y: 200 },
      data: { label: "Start", config: { initialItems: [{ station: "Park" }] } } },
    { id: "set", type: "set", position: { x: 400, y: 200 },
      data: { label: "Rank", config: { keepOtherFields: false, fields: [{ name: "rank", value: "top-5" }] } } },
    { id: "output", type: "output", position: { x: 660, y: 200 }, data: { label: "Result", config: {} } },
  ],
  edges: [
    { id: "e1", source: "trigger", target: "set", sourceHandle: "main" },
    { id: "e2", source: "set", target: "output", sourceHandle: "main" },
  ],
  groups: [],
};
const board = { id: boardId, name: "Results", projectId: "project-a", revision: 1 };
const modules = ["canvas", "workflow"].map(type => ({ type, revision: 1 }));
let elapsedMs = 0;
const store = new RunStore({ now: () => Date.now() + elapsedMs });
const getSession = (_, req) => {
  const id = req.headers.cookie?.match(/\bfixture=(Alice|Bob|Carol)\b/)?.[1];
  return id && { id, display_name: id };
};
const aclAdapter = {
  getSession,
  authorizeBoard: (_, actor) => actor.boardId === boardId && !!roles[actor.userId]
    && (actor.action === "board:read" || roles[actor.userId] === "editor"),
};
let boardWrites = 0;
const service = {
  repository: { transaction: fn => fn({}) },
  loadBoard: () => ({ board, modules }),
  loadCollaborationState: () => ({ board, graph, modules, updates: [] }),
  persistCollaborativeUpdate() {
    boardWrites++;
    assert.fail("Reading workflow results must never edit the board");
  },
  async assertWorkflowExecutionAccess(id, actor) {
    if (!await actor.authorizeBoard({}, id, "workflow:execute"))
      throw Object.assign(new Error("Denied"), { status: 403 });
  },
  async loadWorkflowExecutionSnapshot(id, actor) {
    await this.assertWorkflowExecutionAccess(id, actor);
    return { workflowId: id, boardRevision: 1, workflowRevision: 1, graph };
  },
};
const allowedOrigins = new Set();
const release = new Map();
const json = (res, status, data) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
};
const handleRun = createBoardRunHandler({
  boardPersistence: service, boardAclAdapter: aclAdapter, runStore: store,
  boardExecutionOrigins: allowedOrigins, json,
  // Pause each real run at the scheduler boundary until the test releases it.
  // No network requests, arbitrary sleeps or dependence on machine speed.
  watchBoardDeletion(_, controller, req, { id }) {
    const gate = new Promise(resolve => {
      release.set(id, () => resolve(true));
      controller.signal.addEventListener("abort", () => resolve(false), { once: true });
    });
    return Object.assign(() => release.delete(id), { check: () => gate });
  },
});
function api(req, res, next) {
  const path = req.url.split("?")[0];
  if (!/^\/(api|backend)\//.test(path)) return next();
  const id = getSession(null, req)?.id;
  if (!id) return json(res, 401, {});
  const runs = path.match(/^\/api\/boards\/([^/]+)\/runs(?:\/([^/]+)(\/cancel)?)?$/);
  if (runs) return handleRun(req, res, runs);
  if (path === "/backend/api/auth/board-session")
    return json(res, 200, { kind: "member", principalId: id, displayName: id, canCreateServer: true });
  const accessRole = roles[id];
  if (!accessRole) return json(res, 403, {});
  const base = "/backend/api/boards/" + boardId;
  if (path === base + "/access")
    return json(res, 200, { boardId, accountId: id, projectId: board.projectId, directTeamId: null, accessRole });
  if (path === base && req.method === "GET")
    return json(res, 200, { board: { ...board, accessRole }, graph, moduleRevisions: { canvas: 1, workflow: 1 } });
  json(res, 404, {});
}

const vite = await createServer({
  root: fileURLToPath(new URL("../../", import.meta.url)), envDir: false, configFile: false,
  cacheDir: "node_modules/.vite-collaborative-results",
  server: { host: "127.0.0.1", port: 0, hmr: false },
  plugins: [{
    name: "collaborative-results",
    configureServer(server) { server.middlewares.use(api); },
    transformIndexHtml: {
      order: "pre",
      handler: html => html.replace("/src/main.tsx", "/test/browser/board-lock-entry.tsx"),
    },
  }],
});
const sockets = new Map();
const stream = new EventEmitter();
let blockViewerEvents = false;
let blockedConnections = 0;
let browser, collab, events;
try {
  await vite.listen();
  const base = vite.resolvedUrls.local[0];
  allowedOrigins.add(new URL(base).origin);
  vite.httpServer.on("upgrade", (req, socket, head) => {
    const id = getSession(null, req)?.id;
    if (req.url.startsWith("/api/")) {
      if (id === "Carol" && blockViewerEvents) {
        blockedConnections++;
        return socket.destroy();
      }
      stream.emit("upgrade", req, socket, head);
    }
    if (req.url.startsWith("/collab/overdrive-")) sockets.set(id, socket);
  });
  collab = attachBoardCollaborationGateway(vite.httpServer, {
    allowedOrigins: [...allowedOrigins], getSession, aclAdapter, service,
  });
  events = attachRunEventsGateway(stream, {
    boardStore: store, localStore: new RunStore(), allowedOrigins, localAllowed: () => false,
    authorize(req) {
      const session = getSession(null, req);
      return roles[session?.id] && session;
    },
  });
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  const errors = [];
  const [a, b, c] = await Promise.all(Object.keys(roles).map(async id => {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    await ctx.addCookies([{ url: base, name: "fixture", value: id }]);
    await ctx.addInitScript(id => localStorage.setItem("overdrive:registered-account-id", id), id);
    await ctx.route("**/*", route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    const page = await ctx.newPage();
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(8000);
    await page.goto(base + "workflows/" + boardId);
    await page.locator(".editor-durability-status[data-saved=true]").waitFor({ timeout: 15000 });
    return page;
  }));
  const run = page => page.locator(".editor-run-button");
  const panel = page => page.locator(".execution-panel");
  const active = page => panel(page).locator("aside button.active");
  const detail = page => panel(page).locator(".execution-data");
  const close = page => panel(page).locator("header button").last().click();
  const status = (page, value) => expect(panel(page).locator(".execution-run-status")).toHaveAttribute("data-status", value);
  const runs = () => store.boardSummaries(boardId);
  const reconnect = async (page, id) => {
    const old = sockets.get(id);
    old.destroy();
    await expect.poll(() => sockets.get(id) !== old).toBe(true);
    await page.locator(".editor-durability-status[data-saved=true]").waitFor();
  };
  await expect(run(c)).toBeDisabled();
  const recheck = async page => {
    const url = base + "backend/api/boards/" + boardId + "/access";
    let denied = false;
    await page.route(url, route => {
      denied = true;
      return route.fulfill({ status: 403, json: {} });
    }, { times: 1 });
    const resumed = page.waitForResponse(response => denied && response.url() === url && response.ok());
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await resumed;
  };
  await expect(run(c)).toHaveText("尚無執行結果");
  await run(a).click();
  await status(a, "running");
  for (const peer of [b, c]) {
    await expect(run(peer)).toHaveText("查看執行進度");
    await expect(panel(peer)).toHaveCount(0);
  }
  // Reject new run-event sockets, but leave the viewer's Yjs channel intact.
  // The already connected summary stream cannot deliver detailed results.
  const viewerSocket = sockets.get("Carol");
  blockViewerEvents = true;
  await run(c).click();
  await status(c, "running");
  await expect.poll(() => blockedConnections).toBeGreaterThan(0);
  await expect(panel(c).getByRole("button", { name: /Stop|停止/ })).toHaveCount(0);
  await expect(c.locator(".editor-run-more")).toHaveCount(0);
  const runsUrl = base + "api/boards/" + boardId + "/runs";
  const firstRunUrl = runsUrl + "/" + runs()[0].id;
  const resumed = a.waitForResponse(response => response.url() === firstRunUrl && response.ok());
  const commands = [];
  a.on("request", req => {
    if (req.method() === "POST" && req.url().startsWith(runsUrl)) commands.push(req.url());
  });
  await recheck(a);
  await resumed;
  await status(a, "running");
  assert.deepEqual(commands, [], "Revalidation must only read the existing execution");
  assert.equal(runs().length, 1);
  console.log("PASS transient denial during execution resumes the same run without another POST");
  assert.equal((await c.request.post(runsUrl, {
    data: { triggerId: "trigger", expectedVersion: { boardRevision: 1, workflowRevision: 1 } },
  })).status(), 403);
  assert.equal((await c.request.post(firstRunUrl + "/cancel")).status(), 403);
  await expect(b.locator(".editor-run-live summary")).toHaveText("執行紀錄 · 1 進行中");
  await run(b).click();
  await status(b, "running");
  assert.equal(runs().length, 1, "Viewing progress must not start a second run");
  await close(b);
  await b.locator(".editor-run-more").click();
  await expect(b.locator(".editor-run-alternate")).toHaveText("另外執行一次");
  await b.locator(".editor-run-alternate").click();
  await status(b, "running");
  assert.deepEqual(runs().map(r => r.executorName), ["Alice", "Bob"]);
  await b.locator(".editor-run-cancel").click();
  await status(b, "cancelled");
  assert.equal(runs()[0].status, "running");
  const viaRest = c.waitForResponse(response => response.ok() && response.url().startsWith(firstRunUrl + "?revision="));
  release.get("Alice")();
  await viaRest;
  for (const page of [a, c]) {
    await status(page, "success");
    await expect(active(page)).toContainText("Output · Result");
    await expect(detail(page)).toContainText("top-5");
    // The auto-expanded Output must be selectable again with a single click.
    const rows = panel(page).locator("aside button");
    await rows.nth(1).click();
    await expect(detail(page)).toContainText("· Rank");
    await expect(rows.last()).toHaveAttribute("aria-expanded", "true");
    await rows.last().click();
    await expect(rows.last()).toHaveAttribute("aria-pressed", "true");
    await expect(detail(page)).toContainText("Output · Result");
  }
  assert.equal(sockets.get("Carol"), viewerSocket);
  blockViewerEvents = false;
  console.log("PASS two independent runs, cancellation, read-only output and HTTP fallback");

  await reconnect(a, "Alice");
  await expect(detail(a)).toContainText("top-5");
  assert.equal(runs().length, 2);
  console.log("PASS completed result survives Yjs reconnection");

  await close(c);
  // Bob started later, but Alice finished last. Reopening must show her result.
  await expect(run(c)).toHaveText("查看執行結果");
  await run(c).click();
  await expect(detail(c)).toContainText("top-5");
  await close(c);
  await run(a).click();
  await status(a, "running");
  await expect(run(c)).toHaveText("查看執行進度");
  await reconnect(a, "Alice");
  await status(a, "running");
  assert.equal(runs().length, 3);
  release.get("Alice")();
  await status(a, "success");
  await expect(run(c)).toHaveText("查看執行結果");
  await c.evaluate(async () => {
    const { updatePreferences } = await import("/src/features/preferences/preferences.ts");
    updatePreferences({ language: "en" });
  });
  await expect(run(c)).toHaveText("View results");
  await run(c).click();
  await expect(active(c)).toContainText("Output");
  await expect(detail(c)).toContainText("top-5");
  await close(c);
  await c.locator('.react-flow__node[data-id="set"]').dblclick();
  await expect(active(c)).toContainText("Set");
  await expect(detail(c)).toContainText("Park");
  await expect(detail(c)).toContainText("top-5");
  await expect(c.locator(".nce-overlay, .nce-pin-data, .nce-execute")).toHaveCount(0);
  console.log("PASS latest output and viewer double-click to read node data");
  await close(c);
  const history = c.locator(".editor-run-live");
  await history.locator("summary").click();
  await expect(history.locator("time")).toHaveCount(3);
  const historical = history.locator("button").filter({ hasText: "Alice" }).last();
  await historical.click();
  await status(c, "success");
  await expect(active(c)).toHaveCount(0);
  await panel(c).locator("aside button").first().click();
  await expect(detail(c)).toContainText("Park");
  await run(a).click();
  await status(a, "running");
  release.get("Alice")();
  await status(a, "success");
  await expect(history.locator("button")).toHaveCount(4);
  await expect(historical).toHaveAttribute("aria-pressed", "true");
  await expect(active(c)).toContainText("Manual Trigger");
  await expect(detail(c)).toContainText("Park");
  await recheck(c);
  await expect(active(c)).toContainText("Manual Trigger");
  await expect(detail(c)).toContainText("Park");
  console.log("PASS viewer keeps the selected node in the same historical result");
  delete roles.Carol;
  events.recheck(new Set(["Carol"]));
  assert.equal((await c.request.get(firstRunUrl)).status(), 403);
  await expect(panel(c).locator("aside button")).toHaveCount(0);
  await expect(c.locator("body")).not.toContainText("Park");
  await expect(c.locator('h2[role="alert"]')).toHaveText(/你已無法存取此白板|You no longer have access to this board/);
  await expect(run(c)).toHaveCount(0);
  await expect(c.locator(".react-flow__node")).toHaveCount(0);
  console.log("PASS history selection, access revocation and isolation");

  await close(b);
  const records = b.locator(".editor-run-live");
  await records.locator("summary").click();
  await records.locator("button").first().click();
  await expect(detail(b)).toContainText("top-5");
  await expect(detail(b)).toContainText("Output · Result");
  // The summaries are limited to eight. Falling out of this list is not expiry.
  const rechecked = a.waitForResponse(response => response.ok() && response.url() === runsUrl + "/history");
  for (let index = 0; index < 8; index++) {
    const id = crypto.randomUUID();
    assert.equal(store.begin({ id, owner: { kind: "account", id: "Bob", boardId },
      workflowId: boardId, controller: new AbortController(), executorName: "Bob" }), true);
    store.update(id, { id, status: "success", nodeRuns: [] });
    store.finish(id);
  }
  await rechecked;
  await expect(records.locator("button")).toHaveCount(8);
  for (const page of [a, b]) await expect(detail(page)).toContainText("top-5");
  console.log("PASS recent list rollover keeps accessible results");
  elapsedMs += store.ttlMs + 1;
  store.prune();
  await expect(panel(b)).toContainText("執行紀錄已過期或無法取得");
  await expect(panel(b)).not.toContainText("top-5");
  await expect(panel(a)).toContainText("執行紀錄已過期或無法取得");
  await expect(panel(a)).not.toContainText("top-5");
  console.log("PASS expired run loses its payload and shows a different message");

  // A misconfigured execution service can keep returning 403 even when the
  // main API confirms membership. It must not cause an endless board reload.
  let denials = 0;
  const live = runsUrl + "/live";
  await a.route(live, route => {
    denials++;
    return route.fulfill({ status: 403, json: {} });
  });
  await recheck(a);
  await expect.poll(() => denials).toBeGreaterThanOrEqual(2);
  await expect(run(a)).toBeDisabled();
  await expect(a.locator(".react-flow__node").first()).toBeVisible();
  await a.unroute(live);
  await a.getByRole("button", { name: "重新確認工作流程權限" }).click();
  await expect(run(a)).toBeEnabled();
  assert.equal(denials, 2);
  assert.equal(boardWrites, 0);
  assert.deepEqual(errors, []);
  console.log("PASS persistent run denial stops automatically and keeps the authorized board accessible");
} finally {
  for (const resume of release.values()) resume();
  await browser?.close();
  events?.close();
  collab?.close();
  await vite.close();
}
