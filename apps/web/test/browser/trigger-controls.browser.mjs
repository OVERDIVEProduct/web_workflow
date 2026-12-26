import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "playwright/test";
import { createServer } from "vite";

// Exercise the real dialog and HTTP client without any user account, database or live URL.
const server = await createServer({
  root: fileURLToPath(new URL("../../", import.meta.url)), envDir: false,
  cacheDir: "node_modules/.vite-trigger-controls",
  server: { host: "127.0.0.1", port: 0, hmr: false },
  plugins: [{
    name: "trigger-control-fixture",
    configResolved(config) { config.server.proxy = undefined; },
    transformIndexHtml: {
      order: "pre",
      handler: html => html.replace('src="/src/main.tsx">', `>
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { AutomaticTriggers } from "/src/features/workflow/components/AutomaticTriggers.tsx";
        import "/src/styles/global.css";
        import "/src/features/workflow/components/editorChrome.css";
        const type = "webhookTrigger";
        let revision = 0;
        const root = createRoot(document.getElementById("root"));
        window.setMethod = method => root.render(React.createElement(AutomaticTriggers, {
          boardId: "test-board", apiBase: "/api", node: { id: "start", type, data: { config: { method } } },
          getExecutionVersion: async () => ({ boardRevision: ++revision, workflowRevision: 2 })
        }));
        window.setMethod("POST");
      `),
    },
  }],
});
let browser;
try {
  await server.listen();
  const base = server.resolvedUrls.local[0];
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  const page = await browser.newPage();
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async text => { window.copied = text; } },
  }));
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const attempts = [];
  const token = "test-only-placeholder";
  let state = { enabled: false };
  let method = "POST";
  let revision = 0;
  let denyOrigin = false;
  let discord = false;
  await page.route("**/*", route => {
    const request = route.request();
    if (!request.url().startsWith(base)) return route.abort();
    if (request.url() !== base + "api/boards/test-board/trigger") return route.continue();
    if (denyOrigin) return route.fulfill({ status: 403, json: { code: "CSRF_ORIGIN_DENIED" } });
    if (request.method() === "GET") return route.fulfill({ json: state });
    const body = request.postDataJSON();
    attempts.push(body);
    if (body.activationId !== state.activationId) return route.fulfill({ status: 409, json: { code: "TRIGGER_CHANGED" } });
    const activationId = String(++revision);
    if (body.action) {
      const key = body.action === "createCredential" ? { id: "second", name: body.name } :
        state.credentials.find(entry => entry.id === body.credentialId);
      if (body.action === "createCredential") state.credentials.push(key);
      state.activationId = activationId;
      if (body.action === "deleteCredential") {
        state.credentials = state.credentials.filter(entry => entry !== key);
        if (key.id === state.credentialId) delete state.credentialId;
        return route.fulfill({ json: state });
      }
      return route.fulfill({ json: { ...state, issuedCredentialId: key.id, token: "generated-" + activationId } });
    }
    if (!body.enabled) {
      state = { ...state, enabled: false, activationId };
      return route.fulfill({ json: state });
    }
    if (body.path === "taken") return route.fulfill({ status: 409, json: { code: "WEBHOOK_PATH_TAKEN" } });
    if (!body.confirmWrites) return route.fulfill({ status: 409, json: { code: "CONFIRM_WRITES", discord,
      ...(discord && { broadcast: "here" }) } });
    const generated = !state.credentials?.length;
    const path = body.path || "example";
    state = { enabled: true, activationId, events: state.events ?? [], method, path, webhookPath: "/api/webhooks/test-board/" + path,
      credentials: generated ? [{ id: "first", name: "First" }] : state.credentials,
      credentialId: body.credentialId || "first" };
    return route.fulfill({ json: generated ? { ...state, issuedCredentialId: "first", token } : state });
  });
  const button = name => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  await page.goto(base);
  await button("自動觸發").click();
  const pathInput = dialog.getByLabel("網址路徑");
  await pathInput.fill("Invalid Path!");
  await button("啟用").click();
  await expect(dialog.getByRole("alert")).toContainText("1 到 64");
  assert.equal(attempts.length, 0);
  await pathInput.fill("");
  page.once("dialog", d => d.dismiss());
  await button("啟用").click();
  await expect(button("啟用")).toBeEnabled();
  assert.equal(attempts.length, 1);
  page.once("dialog", d => d.accept());
  await button("啟用").click();
  await expect(button("暫停")).toBeVisible();
  assert.deepEqual(attempts[1], { enabled: true, path: "", triggerId: "start", expectedVersion: { boardRevision: 2, workflowRevision: 2 }, confirmWrites: false });
  assert.deepEqual(attempts[2], { ...attempts[1], confirmWrites: true });
  await expect(dialog.getByLabel("驗證標頭", { exact: true })).toHaveAttribute("type", "password");
  await button("複製驗證標頭").click();
  assert.equal(await page.evaluate(() => window.copied), "Authorization: Bearer " + token);
  await button("複製POST · Webhook 網址").click();
  assert.equal(await page.evaluate(() => window.copied), base + "api/webhooks/test-board/example");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  state.events.push({ at: "2030-05-06T00:00:00Z", runId: "abcd1234", status: "success" });
  await button("自動觸發").click();
  await expect(dialog).toContainText("成功");
  await expect(button("複製驗證標頭")).toHaveCount(0);
  assert.equal(await page.evaluate(value => JSON.stringify([localStorage, sessionStorage]).includes(value), token), false);
  state.activationId = "another-tab";
  await button("暫停").click();
  await expect(dialog.getByRole("alert")).toContainText("狀態已變更");
  await button("重新整理").click();
  await button("暫停").click();
  await expect(button("重新啟用")).toBeVisible();
  assert.equal(attempts.at(-1).activationId, "another-tab");
  await expect(pathInput).toHaveValue("example");
  await expect(dialog).toContainText("成功");
  method = "GET";
  await page.evaluate(value => window.setMethod(value), method);
  await expect(dialog).toContainText("從 POST 改為 GET");
  await expect(button("複製GET · Webhook 網址")).toBeVisible();
  await pathInput.fill("taken");
  await button("重新啟用").click();
  await expect(dialog.getByRole("alert")).toContainText("已被使用");
  await pathInput.fill("alerts-1");
  await dialog.locator("summary").filter({ hasText: "管理憑證" }).click();
  await dialog.getByLabel("憑證名稱").fill("訂單通知");
  await button("新增憑證").click();
  await expect(dialog.getByRole("combobox")).toHaveValue("second");
  assert.equal(attempts.at(-1).name, "訂單通知");
  await expect(pathInput).toHaveValue("alerts-1");
  await dialog.getByRole("combobox").selectOption("first");
  await expect(dialog).toContainText("以下金鑰屬於「訂單通知」");
  await expect(dialog).toContainText("目前選用的是其他憑證");
  await dialog.getByRole("combobox").selectOption("second");
  await button("複製驗證標頭").click();
  assert.equal(await page.evaluate(() => window.copied), "Authorization: Bearer generated-" + state.activationId);
  discord = true;
  let confirmation;
  page.once("dialog", d => { confirmation = d.message(); return d.dismiss(); });
  await button("重新啟用").click();
  await expect(button("重新啟用")).toBeEnabled();
  assert.match(confirmation, /Discord/);
  assert.match(confirmation, /@here/);
  assert.doesNotMatch(confirmation, /@everyone/);
  assert.equal(state.enabled, false);
  page.once("dialog", d => d.accept());
  await button("重新啟用").click();
  await expect(button("暫停")).toBeVisible();
  assert.equal(state.credentialId, "second");
  assert.equal(attempts.at(-1).confirmBroadcast, "here");
  assert.equal(state.path, "alerts-1");
  await expect(button("複製GET · Webhook 網址")).toBeVisible();
  await expect(dialog).not.toContainText("從 POST 改為 GET");
  await expect(dialog.getByRole("combobox")).toBeDisabled();
  const selected = dialog.locator("details .auto-trigger-row").filter({ hasText: "訂單通知" });
  await expect(selected.getByText("刪除憑證")).toBeDisabled();
  page.once("dialog", d => d.accept());
  await selected.getByText("重新產生").click();
  await expect(selected.getByText("重新產生")).toBeEnabled();
  await button("複製驗證標頭").click();
  assert.equal(attempts.at(-1).action, "rotateCredential");
  assert.equal(await page.evaluate(() => window.copied), "Authorization: Bearer generated-" + state.activationId);
  state.events.push({ at: "2030-05-06T00:00:00Z", runId: "abcd5678", status: "failed" });
  await button("重新整理").click();
  await expect(dialog).toContainText("失敗");
  await expect(button("複製驗證標頭")).toBeVisible();
  await button("暫停").click();
  await expect(button("重新啟用")).toBeVisible();
  page.once("dialog", d => d.accept());
  await selected.getByText("刪除憑證").click();
  await expect(button("複製驗證標頭")).toHaveCount(0);
  assert.equal(attempts.at(-1).action, "deleteCredential");
  await dialog.getByText("重試與避免重複執行").click();
  await expect(dialog.getByText(/Idempotency-Key/)).toBeVisible();
  await expect(dialog).toContainText("不含空白或逗號");
  await page.setViewportSize({ width: 375, height: 720 });
  assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true);
  denyOrigin = true;
  await button("重新整理").click();
  await expect(dialog.getByRole("alert")).toContainText("目前網站來源未獲授權");
  await expect(button("重新啟用")).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log("PASS activation, version-bound consent, one-time header, history, stale tab and Discord confirmation");
} finally {
  await browser?.close();
  await server.close();
}
