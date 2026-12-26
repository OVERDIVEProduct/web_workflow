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
        createRoot(document.getElementById("root")).render(React.createElement(AutomaticTriggers, {
          boardId: "test-board", apiBase: "/api", node: { id: "start", type, data: {} },
          getExecutionVersion: async () => ({ boardRevision: ++revision, workflowRevision: 2 })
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
  const page = await browser.newPage();
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async text => { window.copied = text; } },
  }));
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const attempts = [];
  const token = "test-only-placeholder";
  let state = { enabled: false };
  let discord = false;
  await page.route("**/*", route => {
    const request = route.request();
    if (!request.url().startsWith(base)) return route.abort();
    if (request.url() !== base + "api/boards/test-board/trigger") return route.continue();
    if (request.method() === "GET") return route.fulfill({ json: state });
    const body = request.postDataJSON();
    attempts.push(body);
    if (!body.enabled) {
      if (body.activationId !== state.activationId) return route.fulfill({ status: 409, json: { code: "TRIGGER_CHANGED" } });
      state = { enabled: false };
      return route.fulfill({ json: state });
    }
    if (!body.confirmWrites) return route.fulfill({ status: 409, json: { code: "CONFIRM_WRITES", discord } });
    state = { enabled: true, activationId: "current", events: [], method: "POST", webhookPath: "/api/webhooks/example" };
    return route.fulfill({ json: { ...state, token } });
  });
  const button = name => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  await page.goto(base);
  await button("自動觸發").click();
  page.once("dialog", d => d.dismiss());
  await button("啟用").click();
  await expect(button("啟用")).toBeEnabled();
  assert.equal(attempts.length, 1);
  page.once("dialog", d => d.accept());
  await button("啟用").click();
  await expect(button("停用")).toBeVisible();
  assert.deepEqual(attempts[1], { enabled: true, triggerId: "start", expectedVersion: { boardRevision: 2, workflowRevision: 2 }, confirmWrites: false });
  assert.deepEqual(attempts[2], { ...attempts[1], confirmWrites: true });
  await expect(dialog.getByLabel("驗證標頭", { exact: true })).toHaveAttribute("type", "password");
  await button("複製驗證標頭").click();
  assert.equal(await page.evaluate(() => window.copied), "Authorization: Bearer " + token);
  await button("複製POST · Webhook 網址").click();
  assert.equal(await page.evaluate(() => window.copied), base + "api/webhooks/example");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  state.events.push({ at: "2030-05-06T00:00:00Z", runId: "abcd1234", status: "success" });
  await button("自動觸發").click();
  await expect(dialog).toContainText("成功");
  await expect(button("複製驗證標頭")).toHaveCount(0);
  assert.equal(await page.evaluate(value => JSON.stringify([localStorage, sessionStorage]).includes(value), token), false);
  state.activationId = "another-tab";
  await button("停用").click();
  await expect(dialog.getByRole("alert")).toContainText("狀態已變更");
  await button("重新整理").click();
  await button("停用").click();
  await expect(button("啟用")).toBeVisible();
  assert.equal(attempts.at(-1).activationId, "another-tab");
  discord = true;
  let confirmation;
  page.once("dialog", d => { confirmation = d.message(); return d.dismiss(); });
  await button("啟用").click();
  await expect(button("啟用")).toBeEnabled();
  assert.match(confirmation, /Discord/);
  assert.equal(state.enabled, false);
  page.once("dialog", d => d.accept());
  await button("啟用").click();
  await expect(button("停用")).toBeVisible();
  state.events.push({ at: "2030-05-06T00:00:00Z", runId: "abcd5678", status: "failed" });
  await button("重新整理").click();
  await expect(dialog).toContainText("失敗");
  await expect(button("複製驗證標頭")).toBeVisible();
  await button("停用").click();
  await expect(button("啟用")).toBeVisible();
  assert.deepEqual(errors, []);
  console.log("PASS activation, version-bound consent, one-time header, history, stale tab and Discord confirmation");
} finally {
  await browser?.close();
  await server.close();
}
