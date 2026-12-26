import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "playwright/test";
import { createServer } from "vite";
import { runNodeStep, runWorkflow } from "../../../worker/src/engine.js";
import { localBoards } from "./board-lock-local.mjs";

// Exercise the editor and real Worker on isolated browser boards. No active endpoint or MySQL.
const server = await createServer({
  root: fileURLToPath(new URL("../../", import.meta.url)),
  plugins: [localBoards], envDir: false, cacheDir: "node_modules/.vite-automatic-triggers",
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
  // The second fixture simulates the event supplied by the authenticated endpoint.
  const event = {
    method: "POST", body: { station: "大安站" }, query: { district: "大安區" },
    headers: { "x-event-id": "evt-133" }, receivedAt: "2030-05-06T00:00:00Z",
  };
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
      const run = await runWorkflow(graph, { triggerId, triggerData: triggerId === "hook" ? event : undefined });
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
  await expect(card.filter({ hasText: "Webhook 觸發" })).toHaveCount(0);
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

  await create("webhookTrigger", "Webhook 觸發");
  await expect(field("接收的 HTTP 方法")).toHaveValue("POST");
  const advanced = page.locator(".nce-advanced");
  const json = page.locator(".nce-json");
  await advanced.click();
  await json.fill('{"method":"GET","enabled":true}');
  await advanced.click();
  await expect(page.locator(".nce-main")).toContainText("表單支援的欄位");
  await json.fill('{"method":"PUT"}');
  await advanced.click();
  await expect(page.locator(".nce-main")).toContainText("請選擇 GET 或 POST");
  await json.fill('{"method":"POST"}');
  await advanced.click();
  await field("接收的 HTTP 方法").selectOption("GET");
  const webhook = await testStep({ method: "GET" });
  assert.equal(webhook.method, "GET");
  assert.equal(webhook.body, null);
  assert.deepEqual(webhook.query, {});
  await page.reload();
  await node.dblclick();
  await expect(field("接收的 HTTP 方法")).toHaveValue("GET");
  await field("接收的 HTTP 方法").selectOption("POST");
  const post = await testStep({ method: "POST" });
  assert.equal(post.method, "POST");
  assert.deepEqual(post.body, {});

  // Local actions can permanently revoke an endpoint. Cancel must leave the node and undo stack intact.
  const prompts = [];
  const remove = async (shortcut, accept) => {
    const count = prompts.length;
    page.once("dialog", dialog => {
      prompts.push(dialog.message());
      return accept ? dialog.accept() : dialog.dismiss();
    });
    await page.keyboard.press(shortcut);
    assert.equal(prompts.length, count + 1);
    assert.match(prompts.at(-1), /Webhook/);
    await expect(node).toHaveCount(accept ? 0 : 1);
  };
  await node.click();
  await remove("Delete", false);
  await remove("Backspace", true);
  await page.locator(".editor-wrap").focus();
  await page.keyboard.press("Control+z");
  await expect(node).toHaveCount(1);
  await remove("Control+y", false);
  await remove("Control+y", true);
  await page.keyboard.press("Control+z");
  await expect(node).toHaveCount(1);
  await page.locator(".editor-durability-status button").first().click();
  await expect(page.locator(".editor-durability-status")).toHaveAttribute("data-saved", "true");

  await page.reload();
  await node.dblclick();
  await page.evaluate(async () => {
    const { updatePreferences } = await import("/src/features/preferences/preferences.ts");
    updatePreferences({ language: "en" });
  });
  await expect(field("Incoming HTTP method")).toHaveValue("POST");
  await expect(page.locator(".nce-main")).toContainText("Automatic triggers");
  await back();
  await page.locator(".editor-run-button").click();
  await expect(page.locator(".execution-data")).toContainText("receivedAt");
  assert.equal([...runs.values()].at(-1).status, "success");
  // Both direct input and a named node reference must resolve from the same invocation.
  await page.evaluate(async () => {
    const { createLocalBoard } = await import("/src/features/workflow/boards.ts");
    const id = "local-trigger-fields";
    const make = (id, type, x, config) => ({ id, type, position: { x, y: 150 }, data: { label: type, config } });
    await createLocalBoard({ id, name: "Mapping", storage: "local", owner: "self", createdAt: 1 }, {
      id, nodes: [
        make("hook", "webhookTrigger", 80, { method: "POST" }),
        make("fields", "set", 320, { keepOtherFields: false, fields: [
          { name: "fromInput", value: "{{$json.method}}" },
          { name: "fromSource", value: '{{$node["hook"].item.json.method}}' },
          { name: "station", value: "{{$json.body.station}}" },
          { name: "district", value: '{{$node["hook"].item.json.query.district}}' },
          { name: "eventId", value: '{{$json.headers["x-event-id"]}}' },
        ] }),
        make("out", "output", 560, {}),
      ],
      edges: [{ id: "a", source: "hook", target: "fields" }, { id: "b", source: "fields", target: "out" }],
    });
  });
  await page.goto(base + "workflows/local-trigger-fields");
  await page.locator('[data-kind="webhookTrigger"]').dblclick();
  await page.locator(".nce-execute").click();
  await expect(page.locator(".nce-output")).toContainText("receivedAt");
  await back();
  await page.locator('[data-kind="set"]').dblclick();
  await expect(page.locator(".nce-input")).toContainText("receivedAt");
  await back();
  await page.locator(".editor-run-button").click();
  await expect(page.locator(".execution-data")).toContainText("fromSource");
  const result = [...runs.values()].at(-1);
  assert.equal(result.status, "success");
  assert.deepEqual(result.nodeRuns.at(-1).inputItems[0].json, {
    fromInput: "POST", fromSource: "POST", station: "大安站", district: "大安區", eventId: "evt-133",
  });
  assert.deepEqual(errors, []);
  console.log("Webhook: picker, single start, settings, persistence, transfer and manual tests passed");
} finally {
  await browser?.close();
  await server.close();
}
