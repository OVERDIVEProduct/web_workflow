import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "playwright/test";
import { createServer } from "vite";
import { localBoards } from "./board-lock-local.mjs";
import { runWorkflow, runNodeStep } from "../../../worker/src/engine.js";
import { chain, fetchProducts, expectedRows } from "../../../worker/test/support/workflow-fixture.js";

// Use the actual scheduler and the board editor. No network, MySQL, or live execution service.
const server = await createServer({
  root: fileURLToPath(new URL("../../", import.meta.url)),
  plugins: [localBoards], envDir: false,
  server: { host: "127.0.0.1", port: 0, hmr: false },
});
let browser;
try {
  await server.listen();
  const base = server.resolvedUrls.local[0];
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const results = new Map();
  let empty = false;
  let rejectRun = false;
  const fetchImpl = url => empty
    ? new Response(JSON.stringify({ products: [{ price: 12, active: false }] }))
    : fetchProducts(url);
  await page.route("**/*", async route => {
    const req = route.request();
    if (!req.url().startsWith(base)) return route.abort();
    const path = new URL(req.url()).pathname;
    if (path === "/api/runs/history") return route.fulfill({ json: { runs: [] } });
    if (path === "/api/runs" && req.method() === "POST") {
      if (rejectRun) return route.fulfill({ status: 429, json: { code: "RUN_BUSY" } });
      const { graph, triggerId, targetNodeId } = req.postDataJSON();
      const result = await runWorkflow(graph, { triggerId, targetNodeId, fetchImpl, usePinnedData: true });
      results.set(result.id, result);
      return route.fulfill({ status: 202, json: { runId: result.id } });
    }
    if (path === "/api/steps") {
      const { node, inputItems } = req.postDataJSON();
      return route.fulfill({ json: await runNodeStep(node, inputItems, { fetchImpl, usePinnedData: true }) });
    }
    if (path.startsWith("/api/runs/")) return route.fulfill({ json: results.get(path.split("/").at(-1)) });
    return /^\/(api|backend|collab)\//.test(path) ? route.abort() : route.continue();
  });
  await page.routeWebSocket("**/*", ws => ws.close());
  await page.goto(base + "workflows/demo");
  await page.locator(".editor-run-button").waitFor();
  await page.evaluate(async graph => {
    const { createLocalBoard } = await import("/src/features/workflow/boards.ts");
    const id = "local-s21";
    graph.nodes.forEach((n, i) => {
      n.position = { x: 120 + i % 3 * 310, y: 120 + Math.floor(i / 3) * 180 };
      n.data.label = n.type;
    });
    await createLocalBoard({ id, name: "S21", storage: "local", owner: "self", createdAt: 1 }, { ...graph, id });
  }, chain());
  await page.goto(base + "workflows/local-s21");
  const open = id => page.locator('.react-flow__node[data-id="' + id + '"]').dblclick();
  const start = () => page.locator(".editor-run-button").click();
  const close = () => page.locator(".execution-panel header button").last().click();
  const back = () => page.locator(".nce-back").click();
  const detail = page.locator(".execution-data");
  const selected = page.locator(".execution-columns aside button.active");
  const output = page.locator(".nce-output");
  const input = page.locator(".nce-input");
  await open("t");
  await page.locator(".nce-execute").click();
  await expect(output.locator(".dv-table tbody tr")).toHaveCount(2);
  await back();
  await open("h");
  await expect(input.locator(".nce-viewer-context")).toContainText("上游預覽");
  await expect(input.locator(".dv-table tbody tr")).toHaveCount(2);
  await expect(output.locator(".nce-pin-data")).toBeDisabled();
  await back();
  await start();
  await expect(page.locator(".execution-run-status")).toHaveText("success");
  const first = [...results.values()][0];
  assert.equal(first.nodeRuns.filter(n => n.nodeId === "out").length, 2);
  await expect(selected).toContainText("Output");
  await expect(detail).toContainText("終點收到的資料");
  await expect(detail.locator(".dv-viewer")).toHaveCount(1);
  await detail.getByRole("button", { name: "JSON", exact: true }).click();
  assert.deepEqual(JSON.parse(await detail.locator(".dv-json").textContent()), expectedRows.slice(-1));
  await selected.click();
  await expect(selected).toHaveCount(0);
  await close();
  await open("out");
  await output.getByRole("button", { name: "JSON", exact: true }).click();
  assert.deepEqual(JSON.parse(await output.locator(".dv-json").textContent()), expectedRows.slice(-1));
  await output.locator("select.nce-run-select").selectOption(first.nodeRuns.find(n => n.nodeId === "out").id);
  assert.deepEqual(JSON.parse(await output.locator(".dv-json").textContent()), expectedRows.slice(0, 1));
  await back();
  await open("if");
  await expect(output.locator(".ns-port button").first()).toHaveAttribute("aria-pressed", "true");
  await output.locator(".ns-port button").last().click();
  await expect(output.locator(".dv-table tbody tr")).toHaveCount(2);
  await input.locator(".ns-mock-toggle input").check();
  await input.locator("textarea").fill("[broken");
  await page.locator(".nce-execute").click();
  await expect(output.getByRole("alert")).toContainText("JSON");
  await expect(output.locator(".dv-table")).toHaveCount(0);
  await expect(output.locator(".nce-pin-data")).toBeDisabled();
  await back();

  empty = true;
  await start();
  await expect(page.locator(".execution-run-status")).toHaveText("success");
  await expect(selected).toContainText("Filter");
  await expect(page.locator('[data-id="out"] .workflow-node')).toHaveAttribute("data-state", "enable");
  await close();
  await open("out");
  await expect(output.locator(".ns-empty")).toContainText("沒有資料抵達");
  await expect(output.locator(".dv-json")).toHaveCount(0);
  await page.locator(".nce-workflow-run-select").selectOption(first.id);
  await expect(output.locator(".dv-json")).toBeVisible();
  await back();
  await open("if");
  await expect(input.locator(".nce-viewer-context")).toContainText("上游預覽");
  await expect(input.locator(".ns-empty")).toContainText("0");
  await expect(output.locator(".ns-port button")).toHaveCount(0);
  await back();
  await open("f");
  await expect(output.locator(".ns-port button").first()).toContainText("Kept (0)");
  await expect(output.locator(".ns-port button").last()).toHaveAttribute("aria-pressed", "true");
  await output.locator(".ns-port button").first().click();
  await expect(output.locator(".ns-empty")).toContainText("0");
  await expect(output.locator(".nce-pin-data")).toBeEnabled();
  await output.locator(".nce-pin-data").click();
  await expect(output.locator(".nce-pin-status")).toBeVisible();
  await output.locator(".nce-pin-data").click();
  await expect(output.locator(".nce-pin-status")).toHaveCount(0);
  await back();
  await page.locator(".editor-run-history").click();
  await page.locator(".execution-history-select select").selectOption(first.id);
  await page.locator(".execution-columns aside button").last().click();
  await expect(detail.locator(".dv-json")).toBeVisible();
  await start();
  await expect(page.getByRole("button", {name:"查看新結果"})).toBeVisible();
  await expect(selected).toContainText("Output");
  await expect(page.locator(".execution-history-select select")).toHaveValue(first.id);
  await page.getByRole("button", {name:"查看新結果"}).click();
  await expect(selected).toContainText("Filter");
  await close();
  rejectRun = true;
  await start();
  await expect(page.locator(".execution-error")).toContainText("請稍後再試");
  await expect(page.locator(".execution-columns aside button")).toHaveCount(0);
  await page.locator(".execution-history-select select").selectOption(first.id);
  await page.locator(".execution-columns aside button").last().click();
  await expect(detail.locator(".dv-json")).toBeVisible();
  await expect(page.locator(".execution-run-status")).toHaveText("success");
  await expect(page.locator(".execution-error")).toContainText("最新執行");
  assert.deepEqual(errors, []);
  console.log("PASS S21: nine-node Worker results, repeated terminal nodes, skipped branch, history, preview, Filter and pins");
} finally {
  await browser?.close();
  await server.close();
}
