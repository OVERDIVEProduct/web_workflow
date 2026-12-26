import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "playwright/test";
import { createServer } from "vite";

// Isolated editor. No database, credentials, Discord request, or execution server.
const server = await createServer({
  root: fileURLToPath(new URL("../../", import.meta.url)), envDir: false,
  cacheDir: "node_modules/.vite-discord-node",
  server: { host: "127.0.0.1", port: 0, hmr: false },
  plugins: [{
    name: "discord-editor-fixture",
    configResolved(config) { config.server.proxy = undefined; },
    transformIndexHtml: {
      order: "pre",
      handler: html => html.replace('src="/src/main.tsx">', `>
        import React from "react";
        import { createRoot } from "react-dom/client";
        import NodeConfigEditor from "/src/features/workflow/components/NodeConfigEditor.tsx";
        import "/src/styles/global.css";
        const params = new URLSearchParams(location.search);
        const source = {
          id: "run-source", nodeId: "source", status: "success", inputItems: [],
          outputItemsByPort: { main: [
            { json: { 站點: "大安站", 可借車輛: 12, 可還車位: 7 } },
            { json: { 站點: "和平站", 可借車輛: 8, 可還車位: 2 } },
          ] },
        };
        const config = window.saved = { connectionId: params.get("connection") || "" };
        createRoot(document.getElementById("root")).render(React.createElement(NodeConfigEditor, {
          workflowId: "board", discordBoardId: "board", apiBase: "/api",
          node: { id: "send", type: "discord", data: { label: "Discord", config } },
          edges: params.has("standalone") ? [] : [{ id: "in", source: "source", target: "send" }],
          allNodeRuns: [source],
          nodeLabels: { source: "YouBike" }, readOnly: params.has("viewer"),
          onClose: () => {},
          onChange(changes, defaults) {
            window.saved = { ...window.saved, ...defaults };
            for (const {key, value} of changes) window.saved[key] = value;
            return window.saved;
          },
          onExecuteStep: async (_, items) => ({
            id: "test-step", status: "success", inputItems: window.received = items,
            outputItemsByPort: { main: [{ json: { delivered: true } }] },
          }),
        }));
      `),
    },
  }],
});
let browser;
try {
  await server.listen();
  const base = server.resolvedUrls.local[0];
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const id = "12345678-1234-4234-9234-123456789abc";
  const fakeUrl = "https://discord.com/api/webhooks/" + "1".repeat(18) + "/" + "fake".repeat(12);
  let fail = false, gets = 0, remoteImages = 0, connections = [];
  const actions = [], errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(6000);
  await page.route("**/*", route => {
    const request = route.request();
    if (request.url().startsWith("https://example.invalid/")) remoteImages++;
    if (!request.url().startsWith(base)) return route.abort();
    if (request.url() !== base + "api/boards/board/discord-connections") return route.continue();
    if (request.method() === "GET") {
      gets++;
      if (fail) return route.fulfill({ status: 503, json: { code: "DISCORD_UNAVAILABLE" } });
      return route.fulfill({ json: { accountId: "owner", connections } });
    }
    const body = request.postDataJSON();
    actions.push(body.action);
    if (body.expectedAccountId !== "owner") return route.fulfill({ status: 403, json: { code: "DISCORD_FORBIDDEN" } });
    if (body.action === "delete" && body.id === id) return route.fulfill({ json: { ok: true } });
    if (body.url !== fakeUrl) return route.abort();
    if (body.action === "test") return route.fulfill({ json: { ok: true, webhookName: "Demo" } });
    return route.fulfill({ status: 201, json: { connection: { id, name: body.name } } });
  });
  const button = name => page.getByRole("button", { name, exact: true });
  const preview = page.locator(".discord-preview");
  const input = page.getByLabel("內容", { exact: true });
  const connection = page.getByLabel("傳送至", { exact: true });
  await page.goto(base);
  await expect(button("測試傳送")).toBeDisabled();
  await expect(preview).toContainText("大安站");
  await expect(preview).toContainText("和平站");
  await expect(preview.locator("article")).toHaveCount(1);
  await expect(preview).toContainText("預覽不會傳送訊息");
  await page.getByText("合併為一則訊息").click();
  await expect(preview.locator("article")).toHaveCount(2);
  await button("純文字").click();
  await expect(preview.locator(".discord-card")).toHaveCount(0);
  await button("圖文卡片").click();
  await page.getByText("進階設定", { exact: true }).click();
  const image = page.locator('.discord-settings input[type="url"]');
  await image.fill(fakeUrl);
  await expect(image).toHaveValue("");
  await image.fill("https://example.invalid/image.png");
  await expect(preview).toContainText("example.invalid");
  await page.getByText("進階設定", { exact: true }).click();
  await input.fill(fakeUrl);
  await expect(input).not.toHaveValue(fakeUrl);
  await expect(page.getByRole("alert")).toContainText("Webhook");
  await input.fill("站名 ");
  await page.locator(".nce-input").getByRole("button", { name: "Table", exact: true }).click();
  await button("選取欄位 站點").first().dragTo(input);
  assert.match(await input.inputValue(), /\$json/);
  await expect(preview).toContainText("大安站");
  await button("新增連線").click();
  const modal = page.getByRole("dialog", { name: "新增 Discord 連線", exact: true });
  await modal.getByLabel("連線名稱").fill("YouBike");
  const url = modal.getByLabel("Discord Webhook 網址");
  await expect(url).toHaveAttribute("type", "password");
  await url.fill("https://example.invalid");
  await button("測試連線").click();
  await expect(modal.getByRole("alert")).toContainText("完整");
  assert.deepEqual(actions, []);
  await url.fill(fakeUrl);
  await button("測試連線").click();
  await expect(modal.getByRole("status")).toContainText("Demo");
  await button("儲存連線").click();
  await expect(modal).toBeHidden();
  await expect(connection).toHaveValue(id);
  await expect(button("測試傳送")).toBeEnabled();
  await page.waitForFunction(expected => window.saved.connectionId === expected, id);
  assert.equal(await page.evaluate(secret =>
    JSON.stringify([window.saved, localStorage, sessionStorage]).includes(secret) ||
    [...document.querySelectorAll("input")].some(field => field.value.includes(secret)), fakeUrl), false);
  await page.getByText("使用測試輸入", { exact: false }).click();
  await page.getByLabel("測試輸入 JSON").fill("[]");
  await expect(preview).toContainText("沒有輸入資料");
  await page.getByLabel("測試輸入 JSON").fill('[{"json":{"站點":"測試站"}}]');
  await expect(preview).toContainText("測試站");
  await button("測試傳送").click();
  await expect(button("執行結果")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".nce-output")).toContainText("delivered");
  await button("訊息預覽").click();
  await expect(preview).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  await button("刪除連線").click();
  await expect(connection).toHaveValue("");
  assert.deepEqual(actions, ["test", "create", "delete"]);
  await page.goto(base + "?connection=" + id);
  await expect(connection.locator("option:checked")).toContainText("無法使用");
  await expect(button("測試傳送")).toBeDisabled();
  assert.equal(await page.evaluate(() => window.saved.connectionId), id);
  await expect(button("刪除連線")).toHaveCount(0);
  await page.goto(base + "?viewer");
  await expect(page.locator(".discord-settings")).toContainText("外部編輯者無法使用");
  await expect(input).toHaveJSProperty("readOnly", true);
  await expect(button("新增連線")).toHaveCount(0);
  await expect(button("測試傳送")).toBeDisabled();
  assert.equal(gets, 2);
  connections = [{ id, name: "YouBike" }];
  await page.goto(base + "?standalone");
  await connection.selectOption(id);
  await input.fill("Hello");
  await expect(preview).toContainText("Hello");
  await button("新增連線").click();
  await url.fill(fakeUrl);
  await page.keyboard.press("Escape");
  await button("新增連線").click();
  await expect(url).toHaveValue("");
  await button("取消").click();
  await button("測試傳送").click();
  await expect(button("執行結果")).toHaveAttribute("aria-pressed", "true");
  assert.deepEqual(await page.evaluate(() => window.received), [{ json: {} }]);
  fail = true;
  await page.evaluate(() => localStorage.setItem("overdrive:preferences", JSON.stringify({ language: "en" })));
  await page.goto(base);
  await expect(page.getByRole("alert")).toContainText("unavailable");
  fail = false;
  await button("Retry").click();
  await expect(button("Add connection")).toBeEnabled();
  assert.deepEqual(errors, []);
  assert.equal(remoteImages, 0);
  console.log("Discord node browser checks passed");
} finally {
  await browser?.close();
  await server.close();
}
