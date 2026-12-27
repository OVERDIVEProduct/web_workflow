import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "playwright/test";
import { createServer } from "vite";

// Exercise the real dialog and HTTP client without any user account, database or live URL.
const server = await createServer({
  root: fileURLToPath(new URL("../../", import.meta.url)), envDir: false,
  cacheDir: "node_modules/.vite-schedule-controls",
  server: { host: "127.0.0.1", port: 0, hmr: false },
  plugins: [{
    name: "trigger-control-fixture",
    configResolved(config) { config.server.proxy = undefined; },
    transformIndexHtml: {
      order: "pre",
      handler: html => html.replace('src="/src/main.tsx">', `>
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { ScheduleControls } from "/src/features/workflow/components/ScheduleControls.tsx";
        import "/src/styles/global.css";
        import "/src/features/workflow/components/editorChrome.css";
        const type = "scheduleTrigger";
        let revision = 0;
        createRoot(document.getElementById("root")).render(React.createElement(ScheduleControls, {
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
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const attempts = [];
  let state = { enabled: false };
  let rejection;
  let broadcast;
  await page.route("**/*", route => {
    const request = route.request();
    if (!request.url().startsWith(base)) return route.abort();
    if (request.url() !== base + "api/boards/test-board/schedule") return route.continue();
    if (request.method() === "GET") return route.fulfill({ json: state });
    if (rejection) return route.fulfill({ status: 403, json: { code: rejection } });
    const body = request.postDataJSON();
    attempts.push(body);
    if (!body.enabled) {
      if (body.activationId !== state.activationId) return route.fulfill({ status: 409, json: { code: "TRIGGER_CHANGED" } });
      state = { enabled: false };
      return route.fulfill({ json: state });
    }
    if (!body.confirmWrites) return route.fulfill({ status: 409, json: { code: "CONFIRM_WRITES", discord: Boolean(broadcast), broadcast } });
    state = { enabled: true, activationId: "current", events: [],
      nextRunAt: "2030-05-06T00:00:00Z", timeZone: "Asia/Taipei" };
    return route.fulfill({ json: state });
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
  await expect(dialog).toContainText("Asia/Taipei");
  await expect(dialog.locator("time")).toHaveAttribute("datetime", state.nextRunAt);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  state.events.push({ at: "2030-05-06T00:00:00Z", runId: "abcd1234", status: "success" });
  await button("自動觸發").click();
  await expect(dialog).toContainText("成功");
  state.activationId = "another-tab";
  await button("停用").click();
  await expect(dialog.getByRole("alert")).toContainText("狀態已變更");
  await button("重新整理").click();
  await button("停用").click();
  await expect(button("啟用")).toBeVisible();
  assert.equal(attempts.at(-1).activationId, "another-tab");
  broadcast = "everyone";
  const count = attempts.length;
  const messages = [];
  page.once("dialog", dialog => { messages.push(dialog.message()); return dialog.dismiss(); });
  await button("啟用").click();
  await expect(button("啟用")).toBeEnabled();
  assert.match(messages[0], /@everyone/);
  assert.equal(attempts.length, count + 1);
  assert.equal(state.enabled, false);
  page.once("dialog", dialog => dialog.accept());
  await button("啟用").click();
  await expect(button("停用")).toBeVisible();
  assert.deepEqual(attempts.at(-1), { ...attempts.at(-2), confirmWrites: true, confirmBroadcast: "everyone" });
  await button("停用").click();
  await expect(button("啟用")).toBeVisible();
  rejection = "CSRF_ORIGIN_DENIED";
  await button("啟用").click();
  await expect(dialog.getByRole("alert")).toContainText("目前網站來源未獲授權");
  await expect(button("啟用")).toHaveCount(0);
  await button("重新整理").click();
  rejection = "TRIGGER_FORBIDDEN";
  await button("啟用").click();
  await expect(dialog.getByRole("alert")).toContainText("只有白板擁有者與內部編輯者");
  await expect(button("啟用")).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log("PASS activation, version-bound consent, history, stale tab, origin and permission feedback");
} finally {
  await browser?.close();
  await server.close();
}
