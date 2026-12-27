import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "playwright/test";
import { createServer } from "vite";
import { runNodeStep, runWorkflow } from "../../../worker/src/engine.js";
import { localBoards } from "./board-lock-local.mjs";

// Exercise the editor and real Worker on isolated browser boards. No active endpoint, timer or MySQL.
const server = await createServer({
  root: fileURLToPath(new URL("../../", import.meta.url)),
  plugins: [localBoards], envDir: false, cacheDir: "node_modules/.vite-schedule-trigger",
  server: { host: "127.0.0.1", port: 0, hmr: false },
});
let browser;
try {
  await server.listen();
  const base = server.resolvedUrls.local[0];
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  const runs = new Map();
  const steps = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const request = route.request();
    if (!request.url().startsWith(base)) return route.abort();
    const path = new URL(request.url()).pathname;
    if (path === "/api/runs/history") return route.fulfill({ json: { runs: [] } });
    if (path === "/api/steps") {
      const { node, inputItems } = request.postDataJSON();
      const step = await runNodeStep(node, inputItems);
      steps.push({ node, step });
      return route.fulfill({ json: step });
    }
    if (path === "/api/runs" && request.method() === "POST") {
      const { graph, triggerId } = request.postDataJSON();
      const run = await runWorkflow(graph, { triggerId });
      runs.set(run.id, run);
      return route.fulfill({ status: 202, json: { runId: run.id } });
    }
    if (path.startsWith("/api/runs/")) return route.fulfill({ json: runs.get(path.split("/").at(-1)) });
    return /^\/(api|backend|collab)\//.test(path) ? route.abort() : route.continue();
  });
  await page.routeWebSocket("**/*", ws => ws.close());
  await page.goto(base + "workflows/demo");
  await page.locator(".editor-run-button").waitFor();
  const panel = page.locator('[aria-controls="editor-node-tools"]');
  const card = page.locator(".editor-tool-card");
  await expect(card.filter({ hasText: "手動觸發" })).toBeVisible();
  await expect(card.filter({ hasText: "排程觸發" })).toHaveCount(0);
  const node = page.locator(".workflow-node");
  const field = label => page.getByLabel(label, { exact: true });
  const back = () => page.locator(".nce-back").click();
  const create = async (type, name) => {
    const id = "local-" + type;
    await page.evaluate(async id => {
      const { createLocalBoard } = await import("/src/features/workflow/boards.ts");
      await createLocalBoard({ id, name: "Triggers", storage: "local", owner: "self", createdAt: 1 },
        { id, nodes: [], edges: [], groups: [] });
    }, id);
    await page.goto(base + "workflows/" + id);
    await panel.waitFor();
    if (await panel.getAttribute("aria-expanded") !== "true") await panel.click();
    const trigger = card.filter({ hasText: name });
    await expect(trigger.locator("svg")).toBeVisible();
    await trigger.click();
    await expect(node).toHaveAttribute("data-kind", type);
    await expect(node.locator("svg")).toBeVisible();
    await expect(node.locator(".react-flow__handle.target")).toHaveCount(0);
    await card.filter({ hasText: "手動觸發" }).click();
    await expect(page.locator(".editor-canvas-error")).toContainText("只能有一個起點");
    await expect(node).toHaveCount(1);
    await panel.click();
    await node.dblclick();
    await expect(page.locator(".nce-main")).toContainText("自動觸發");
    await expect(page.locator(".nce-input, .nce-pin-data")).toHaveCount(0);
  };
  const testStep = async config => {
    await page.locator(".nce-execute").click();
    await expect(page.locator(".nce-output .dv-table tbody tr")).toHaveCount(1);
    const { node, step } = steps.at(-1);
    assert.deepEqual(node.data.config, config);
    assert.equal(step.status, "success");
    await back();
    await page.locator(".editor-durability-status button").first().click();
    await expect(page.locator(".editor-durability-status")).toHaveAttribute("data-saved", "true");
    const imported = await page.evaluate(async () => {
      const { exportBoardJson, parseBoardJson, serializeBoardDownload, remapImportedGraph } =
        await import("/src/features/workflow/api/boardTransfer.ts");
      const { readLocalDocument } = await import("/src/features/workflow/localBoardStore.ts");
      const graph = await readLocalDocument(location.pathname.split("/").at(-1));
      const file = exportBoardJson({ boardName: "Test", graph });
      return remapImportedGraph(parseBoardJson(serializeBoardDownload(file)).graph).nodes[0];
    });
    assert.equal(imported.type, node.type);
    assert.deepEqual(imported.data.config, config);
    return step.outputItemsByPort.main[0].json;
  };

  await create("scheduleTrigger", "排程觸發");
  const frequency = field("執行週期");
  await expect(frequency).toHaveValue("minutes");
  await expect(field("時區")).toHaveValue("Asia/Taipei");
  await expect(page.locator(".auto-trigger-open")).toHaveCount(0);
  const advanced = page.locator(".nce-advanced");
  const json = page.locator(".nce-json");
  await advanced.click();
  const initial = JSON.parse(await json.inputValue());
  assert.equal(initial.interval, 15);
  await json.fill(JSON.stringify({ ...initial, enabled: true }));
  await advanced.click();
  await expect(page.locator(".nce-main")).toContainText("表單支援的欄位");
  await json.fill(JSON.stringify({ ...initial, timeZone: "Unknown/Unknown" }));
  await advanced.click();
  await expect(page.locator(".nce-main")).toContainText("請確認執行週期");
  await json.fill(JSON.stringify(initial));
  await advanced.click();
  await field("間隔分鐘數").fill("0");
  await expect(page.locator(".nce-main")).toContainText("正整數");
  await field("間隔分鐘數").fill("5");
  await frequency.selectOption("hours");
  await field("間隔小時數").fill("3");
  await frequency.selectOption("daily");
  await field("執行時間").fill("07:45");
  await field("時區").fill("UTC");
  await frequency.selectOption("weekly");
  await field("星期").selectOption("0");
  await frequency.selectOption("monthly");
  await field("每月幾號").fill("31");
  await expect(page.locator(".nce-main")).toContainText("預計首次執行時間");
  const schedule = await testStep({
    frequency: "monthly", interval: 3, timeZone: "UTC", time: "07:45", weekday: 0, dayOfMonth: 31,
  });
  assert.equal(schedule.timeZone, "UTC");
  assert.ok(Number.isFinite(Date.parse(schedule.scheduledAt)));
  await page.reload();
  await node.dblclick();
  await expect(frequency).toHaveValue("monthly");
  await expect(field("每月幾號")).toHaveValue("31");
  await expect(field("執行時間")).toHaveValue("07:45");
  await page.evaluate(async () => {
    const { updatePreferences } = await import("/src/features/preferences/preferences.ts");
    updatePreferences({ language: "en" });
  });
  await expect(field("Time zone")).toHaveValue("UTC");
  await expect(page.locator(".nce-main")).toContainText("Automatic triggers");
  await back();
  await page.locator(".editor-run-button").click();
  await expect(page.locator(".execution-data")).toContainText("scheduledAt");
  assert.equal([...runs.values()].at(-1).status, "success");
  // Both direct input and a named node reference must resolve from the same invocation.
  await page.evaluate(async () => {
    const { createLocalBoard } = await import("/src/features/workflow/boards.ts");
    const id = "local-trigger-fields";
    const make = (id, type, x, config) => ({ id, type, position: { x, y: 150 }, data: { label: type, config } });
    await createLocalBoard({ id, name: "Mapping", storage: "local", owner: "self", createdAt: 1 }, {
      id, nodes: [
        make("clock", "scheduleTrigger", 80, { frequency: "minutes", interval: 15, timeZone: "UTC" }),
        make("fields", "set", 320, { keepOtherFields: false, fields: [
          { name: "fromInput", value: "{{$json.timeZone}}" },
          { name: "fromSource", value: '{{$node["clock"].item.json.timeZone}}' },
        ] }),
        make("out", "output", 560, {}),
      ],
      edges: [{ id: "a", source: "clock", target: "fields" }, { id: "b", source: "fields", target: "out" }],
    });
  });
  await page.goto(base + "workflows/local-trigger-fields");
  await page.locator('[data-kind="scheduleTrigger"]').dblclick();
  await page.locator(".nce-execute").click();
  await expect(page.locator(".nce-output")).toContainText("scheduledAt");
  await back();
  await page.locator('[data-kind="set"]').dblclick();
  await expect(page.locator(".nce-input")).toContainText("scheduledAt");
  await back();
  await page.locator(".editor-run-button").click();
  await expect(page.locator(".execution-data")).toContainText("fromSource");
  const result = [...runs.values()].at(-1);
  assert.equal(result.status, "success");
  assert.deepEqual(result.nodeRuns.at(-1).inputItems[0].json, { fromInput: "UTC", fromSource: "UTC" });
  assert.deepEqual(errors, []);
  console.log("Schedule trigger: picker, single start, settings, persistence, transfer and manual tests passed");
} finally {
  await browser?.close();
  await server.close();
}
