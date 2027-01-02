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
        if (params.has("member")) config.memberIds = [params.get("member")];
        if (params.has("mentionMode")) config.mentionMode = params.get("mentionMode");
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
  const otherId = "12345678-1234-4234-9234-123456789abd";
  const memberIds = ["12345678-1234-4234-9234-123456789001", "12345678-1234-4234-9234-123456789002", "12345678-1234-4234-9234-123456789003"];
  const userIds = ["1".repeat(18), "2".repeat(18), "3".repeat(18)];
  const fakeUrl = "https://discord.com/api/webhooks/" + "1".repeat(18) + "/" + "fake".repeat(12);
  const replacement = fakeUrl.replace("fake", "next");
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
    if (body.action === "test" && [fakeUrl, replacement].includes(body.url))
      return route.fulfill({ json: { ok: true, webhookName: "Demo" } });
    if (body.action === "create" && body.url === fakeUrl) {
      const connection = { id, name: body.name, revision: "1", members: [] };
      connections.push(connection);
      return route.fulfill({ status: 201, json: { connection } });
    }
    const current = connections.find(entry => entry.id === body.id);
    if (!current || body.revision !== current.revision)
      return route.fulfill({ status: 409, json: { code: "DISCORD_CHANGED" } });
    if (body.action === "delete") {
      connections = connections.filter(entry => entry !== current);
      return route.fulfill({ json: { ok: true } });
    }
    if (body.action === "update") {
      if (body.url !== undefined && (!body.confirmChange || body.url !== replacement)) return route.abort();
      current.name = body.name;
    } else if (body.action === "deleteMember") {
      current.members = current.members.filter(member => member.id !== body.memberId);
    } else if (["addMember", "updateMember"].includes(body.action)) {
      const member = { id: memberIds[userIds.indexOf(body.userId)], name: body.name, userId: body.userId };
      if (!member.id) return route.abort();
      if (current.members.some(entry => entry.id === member.id && entry.id !== body.memberId))
        return route.fulfill({ status: 409, json: { code: "DISCORD_DUPLICATE_MEMBER" } });
      if (body.action === "addMember") current.members.push(member);
      else current.members = current.members.map(entry => entry.id === body.memberId ? member : entry);
    } else return route.abort();
    current.revision = String(Number(current.revision) + 1);
    return route.fulfill({ json: { connection: current } });
  });
  const button = name => page.getByRole("button", { name, exact: true });
  const preview = page.locator(".discord-preview");
  const input = page.getByLabel("內容", { exact: true });
  const connection = page.getByLabel("傳送至", { exact: true });
  const mode = page.locator("#discord-mention-mode");
  const combine = page.getByRole("checkbox", { name: "合併訊息，超長時自動分批", exact: true });
  await page.goto(base);
  const templates = page.locator("#discord-template");
  await expect(templates.locator("option")).toHaveCount(7);
  await expect(button("套用範本")).toBeDisabled();
  const original = await input.inputValue();
  await templates.selectOption("stock");
  await expect(input).toHaveValue(original);
  await button("套用範本").click();
  await expect(input).toHaveValue(/\$json\.stock/);
  await templates.selectOption("live");
  await button("套用範本").click();
  await expect(input).toHaveValue(original);
  assert.deepEqual(actions, []);
  await expect(mode).toBeDisabled();
  await expect(mode).toHaveValue("none");
  await expect(button("測試傳送")).toBeDisabled();
  await expect(preview).toContainText("大安站");
  await expect(preview).toContainText("和平站");
  await expect(preview.locator("article")).toHaveCount(1);
  await expect(preview).toContainText("預覽不會傳送訊息");
  await combine.uncheck();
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
  await page.locator(".nce-input").getByRole("button", { name: "表格", exact: true }).click();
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
  await expect(templates).toHaveCount(0);
  await expect(button("新增連線")).toHaveCount(0);
  await expect(button("測試傳送")).toBeDisabled();
  assert.equal(gets, 2);
  connections = [{ id, name: "YouBike", revision: "1", members: [] }, { id: otherId, name: "Orders", revision: "1", members: [] }];
  await page.goto(base + "?standalone");
  await connection.selectOption(id);
  await templates.selectOption("highOrder");
  await button("套用範本").click();
  await expect(input).toHaveValue(/\$json\.amount/);
  await expect(connection).toHaveValue(id);
  await expect(mode).toHaveValue("none");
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

  // Changing a label preserves every workflow's connection ID. Only changing the URL needs confirmation.
  await page.goto(base + "?connection=" + id);
  const edit = page.getByRole("dialog", { name: "編輯 Discord 連線", exact: true });
  const editUrl = edit.getByLabel("Discord Webhook 網址", { exact: true });
  await button("編輯連線").click();
  await expect(editUrl).toHaveJSProperty("readOnly", true);
  await expect(editUrl).not.toHaveValue(fakeUrl);
  await edit.getByLabel("連線名稱").fill("車站通知");
  await button("儲存變更").click();
  await expect(connection.locator("option:checked")).toHaveText("車站通知");
  await expect(connection).toHaveValue(id);
  await button("編輯連線").click();
  await button("更換網址").click();
  await expect(editUrl).toHaveValue("");
  await editUrl.fill(replacement);
  const confirm = async (action, accept, pattern) => {
    const response = page.waitForEvent("dialog").then(async dialog => {
      const message = dialog.message();
      if (accept) await dialog.accept(); else await dialog.dismiss();
      return message;
    });
    if (typeof action === "string") await button(action).click();
    else await action();
    assert.match(await response, pattern);
  };
  const prior = actions.length;
  await confirm("儲存變更", false, /所有使用這組連線的工作流程/);
  assert.equal(actions.length, prior);
  await button("保留原網址").click();
  await button("更換網址").click();
  await expect(editUrl).toHaveValue("");
  await editUrl.fill(replacement);
  await button("測試連線").click();
  await expect(edit.getByRole("status")).toContainText("Demo");
  await confirm("儲存變更", true, /所有使用這組連線的工作流程/);
  await expect(edit).toBeHidden();
  await expect(connection).toHaveValue(id);
  assert.deepEqual(actions.slice(prior), ["test", "update"]);

  const memberName = page.getByLabel("成員名稱", { exact: true });
  const userId = page.getByLabel("Discord 使用者 ID", { exact: true });
  const member = name => page.getByRole("checkbox", { name, exact: true });
  await expect(mode).toHaveValue("none");
  await expect(button("新增成員")).toHaveCount(0);
  await mode.selectOption("members");
  await expect(button("測試傳送")).toBeEnabled();
  await button("新增成員").click();
  await memberName.fill("＠everyone");
  await userId.fill(userIds[0]);
  await button("儲存").click();
  await expect(memberName).toHaveAttribute("aria-invalid", "true");
  await memberName.fill("小明");
  await userId.fill("{{$json.id}}");
  await button("儲存").click();
  await expect(page.getByRole("alert")).toContainText("Discord 使用者 ID");
  await userId.fill(userIds[0]);
  await button("儲存").click();
  await expect(member("小明")).not.toBeChecked();
  await member("全選").check();
  await expect(member("小明")).toBeChecked();
  await button("新增成員").click();
  await memberName.fill("小華");
  await userId.fill(userIds[0]);
  await button("儲存").click();
  await expect(page.getByRole("alert")).toContainText("已存在");
  await userId.fill(userIds[1]);
  await button("儲存").click();
  // Select all stores a fixed list. Adding another contact must not opt them in.
  await expect(member("小華")).not.toBeChecked();
  await expect(member("全選")).toHaveJSProperty("indeterminate", true);
  await member("全選").click();
  await expect(member("小華")).toBeChecked();
  await member("全選").uncheck();
  await expect(member("小明")).not.toBeChecked();
  await expect(member("小華")).not.toBeChecked();
  await member("小明").check();
  await member("小華").check();
  await expect(member("全選")).toBeChecked();
  await expect(preview).toContainText("@小明");
  await expect(preview).toContainText("@小華");
  await page.waitForFunction(() => window.saved.mentionMode === "members" && window.saved.memberIds?.length === 2);
  assert.deepEqual(await page.evaluate(() => window.saved.memberIds), memberIds.slice(0, 2));
  const stored = await page.evaluate(() => JSON.stringify([window.saved, localStorage, sessionStorage]));
  for (const privateValue of [replacement, ...userIds, "小明", "小華"]) assert.ok(!stored.includes(privateValue));
  await combine.uncheck();
  await button("純文字").click();
  await expect(preview.locator("article").filter({ hasText: "@小華" })).toHaveCount(2);
  await button("編輯 小明").click();
  await memberName.fill("everyone");
  await button("儲存變更").click();
  await expect(preview).toContainText("@“everyone”");
  await expect(preview).not.toContainText("@everyone");
  await button("編輯 everyone").click();
  await memberName.fill("小敏");
  await button("儲存變更").click();
  await expect(member("小敏")).toBeChecked();
  await expect(preview).toContainText("@小敏");
  await button("編輯 小敏").click();
  await userId.fill(userIds[2]);
  await confirm("儲存變更", true, /重新選擇/);
  await expect(member("小敏")).not.toBeChecked();
  await expect(preview).not.toContainText("@小敏");
  await confirm("刪除 小華", true, /更新通知名單/);
  await expect(member("小華")).toHaveCount(0);
  await expect(preview).not.toContainText("@小華");
  await member("小敏").check();
  await expect(preview).toContainText("@小敏");
  await confirm(() => mode.selectOption("everyone"), false, /@everyone/);
  await expect(mode).toHaveValue("members");
  await expect(combine).not.toBeChecked();
  await expect(member("小敏")).toBeChecked();
  await confirm(() => mode.selectOption("everyone"), true, /@everyone/);
  await expect(combine).toBeChecked();
  await expect(combine).toBeDisabled();
  await expect(preview.locator("article")).toHaveCount(1);
  await expect(preview.locator(".discord-mentions")).toHaveText("@everyone");
  await expect(preview).not.toContainText("@小敏");
  await page.waitForFunction(() => window.saved.mentionMode === "everyone" && window.saved.combine === true && window.saved.memberIds?.length === 0);
  await input.fill("@here @everyone");
  await expect(preview).toContainText("＠here ＠everyone");
  await confirm(() => mode.selectOption("here"), true, /@here/);
  await button("圖文卡片").click();
  await expect(preview.locator(".discord-mentions")).toHaveText("@here");
  await expect(preview.locator(".discord-card")).toContainText("＠here ＠everyone");
  await expect(combine).toBeDisabled();
  await connection.selectOption(otherId);
  await expect(mode).toHaveValue("none");
  await expect(preview.locator(".discord-mentions")).toHaveCount(0);
  await expect(combine).toBeEnabled();
  await connection.selectOption(id);
  await mode.selectOption("members");
  await expect(member("小敏")).not.toBeChecked();
  await page.waitForFunction(() => window.saved.memberIds?.length === 0);

  await page.goto(base + "?connection=" + id + "&mentionMode=here");
  await expect(mode).toHaveValue("here");
  await expect(preview.locator(".discord-mentions")).toHaveText("@here");

  // Preview every station in order, with one mention across all batches.
  const stations = Array.from({ length: 107 }, (_, index) =>
    "YouBike2.0_臺北市大安區和平東路測試站" + String(index + 1).padStart(3, "0"));
  const rows = stations.map(站點 => ({ json: { 站點, 可借車輛: 12, 可還車位: 7 } }));
  const beforePreview = actions.length;
  await page.getByText("使用測試輸入", { exact: false }).click();
  await page.getByLabel("測試輸入 JSON").fill(JSON.stringify(rows));
  const checkBatches = async (count, mention) => {
    const articles = preview.locator("article");
    await expect(preview).toContainText(`107 筆資料 · ${count} 則訊息`);
    await expect(articles).toHaveCount(count);
    await expect(preview.locator(".discord-mentions")).toHaveCount(1);
    await expect(articles.first().locator(".discord-mentions")).toHaveText(mention);
    const texts = await articles.allTextContents();
    assert.deepEqual(texts.flatMap(text => text.match(/YouBike2\.0_臺北市大安區和平東路測試站\d{3}/g) ?? []), stations);
    assert.equal(await page.evaluate(() => window.received), undefined);
    assert.equal(actions.length, beforePreview);
  };
  await checkBatches(2, "@here");
  await button("純文字").click();
  await checkBatches(3, "@here");
  await mode.selectOption("none");
  await expect(preview.locator(".discord-mentions")).toHaveCount(0);
  await mode.selectOption("members");
  await member("小敏").check();
  await checkBatches(3, "@小敏");

  // Saved before mentionMode was added.
  await page.goto(base + "?connection=" + id + "&member=" + memberIds[2]);
  await expect(mode).toHaveValue("members");
  await expect(member("小敏")).toBeChecked();
  await expect(preview).toContainText("@小敏");
  await page.goto(base + "?connection=" + id + "&member=" + memberIds[2] + "&mentionMode=everyone");
  await expect(connection).toBeEnabled();
  await expect(button("測試傳送")).toBeDisabled();
  await page.goto(base + "?connection=" + id + "&member=" + memberIds[0]);
  await expect(page.getByRole("alert")).toContainText("失效");
  await expect(button("測試傳送")).toBeDisabled();
  await button("移除失效成員").click();
  await expect(button("測試傳送")).toBeEnabled();
  await button("編輯連線").click();
  connections[0].revision = "88";
  await edit.getByLabel("連線名稱").fill("過期名稱");
  await button("儲存變更").click();
  await expect(page.getByRole("alert")).toContainText("其他地方");
  await expect(button("測試傳送")).toBeDisabled();
  await button("重新載入連線").click();
  await expect(connection.locator("option:checked")).toHaveText("車站通知");
  const beforeViewer = gets;
  await page.goto(base + "?viewer&connection=" + id + "&member=" + memberIds[2]);
  await expect(preview).toContainText("大安站");
  await expect(preview).not.toContainText("@小敏");
  await expect(button("新增成員")).toHaveCount(0);
  assert.equal(gets, beforeViewer);
  fail = true;
  await page.evaluate(() => localStorage.setItem("overdrive:preferences", JSON.stringify({ language: "en" })));
  await page.goto(base);
  await expect(page.getByRole("alert")).toContainText("unavailable");
  fail = false;
  await button("Retry").click();
  await expect(button("Add connection")).toBeEnabled();
  await page.locator("#discord-connection").selectOption(id);
  await page.getByLabel("Who to notify").selectOption("members");
  await expect(member("Select all")).toBeVisible();
  await confirm(() => mode.selectOption("here"), false, /@here/);
  await expect(mode).toHaveValue("members");
  await button("Add member").click();
  await expect(page.getByLabel("Discord user ID", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await button("Edit connection").click();
  await button("Replace URL").click();
  await expect(page.getByText("All workflows using this connection", { exact: false })).toBeVisible();
  await button("Cancel").click();
  assert.deepEqual(errors, []);
  assert.equal(remoteImages, 0);
  console.log("Discord node browser checks passed");
} finally {
  await browser?.close();
  await server.close();
}
