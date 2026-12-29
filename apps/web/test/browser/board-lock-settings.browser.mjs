import assert from "node:assert/strict";
import { expect } from "playwright/test";
import { runBoardTest, BASE, isolate } from "./board-lock-support.mjs";
runBoardTest("board-lock-settings", async (browser) => {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  await ctx.route("**/*", isolate);
  await ctx.routeWebSocket("**/collab/**", async (ws) => await ws.close());
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const alerts = [];
  const errors = [];
  page.on("pageerror", async (e) => errors.push(String(e)));
  page.on("dialog", async (d) => [alerts.push(d.message()), await d.dismiss()]);
  await page.goto(BASE + "/workflows/demo");
  const lock = page.locator("[data-board-lock]");
  const trigger = page.locator('[data-id="trigger-1"].react-flow__node');
  const text = page.locator("#initial-items");
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  await trigger.dblclick();
  await expect(lock).toHaveCount(0);
  await expect(page.locator(".config-open")).toHaveCount(0);
  await expect(text).toBeEditable();
  await text.fill("[");
  await page.locator(".nce-back").click();
  assert(alerts.length);
  await expect(text).toHaveValue("[");
  await text.fill('[{"check":42}]');
  await page.locator(".nce-back").click();
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await trigger.dblclick();
  await expect(lock).toHaveCount(0);
  await expect(page.locator(".config-open")).toHaveCount(0);
  await expect(text).not.toBeEditable();
  await expect(page.locator(".nce-execute")).toBeDisabled();
  await expect(page.locator(".nce-pin-data")).toBeDisabled();
  await page.waitForTimeout(800);
  async function graph() {
    return await page.evaluate(async () =>
      (
        await import("/src/features/workflow/localBoardStore.ts")
      ).readLocalDocument("demo"),
    );
  }
  const before = await graph();
  assert.deepEqual(
    before.nodes.find((n) => n.id === "trigger-1").data.config.initialItems,
    [{ check: 42 }],
  );
  await page.locator(".nce-back").click();
  await page.locator('[data-id="http-1"].react-flow__node').dblclick();
  await page
    .locator(".nce-main :is(input,textarea,select)")
    .first()
    .waitFor({ state: "attached" });
  assert(
    !(await page
      .locator(
        ".nce-main .nce-scroll :is(input,textarea):not([readonly]):enabled",
      )
      .count()),
  );
  await page.locator(".nce-tabs button").nth(1).click();
  await page.waitForTimeout(5200);
  await page.locator(".nce-back").click();
  assert.deepEqual(await graph(), before);
  await expect(
    page.getByText("執行工作流程", { exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "預覽", exact: true }).click();
  await page.getByRole("button", { name: "退出展示" }).click();
  await page.getByRole("dialog", { name: "白板預覽" }).waitFor({ state: "hidden" });
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await trigger.dblclick();
  await expect(lock).toHaveCount(0);
  await expect(text).not.toBeEditable();
  await page.locator(".nce-back").click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  await trigger.dblclick();
  await expect(text).toBeEditable();
  assert.deepEqual(await graph(), before);
  console.log(
    "PASS config validation, canvas lock, read-only HTTP and trigger, step/pin, timers and restoration",
  );
  await page.locator(".nce-back").click();
  await page.evaluate(async (graph) => {
    const id = "local-pinned";
    const { createLocalBoard } =
      await import("/src/features/workflow/boards.ts");
    graph.nodes.find((n) => n.id === "trigger-1").data.pinnedData = {
      version: 1,
      outputItemsByPort: { main: [{ json: { check: 1 } }] },
      sourceRunId: "fixture",
      pinnedAt: new Date().toISOString(),
    };
    await createLocalBoard(
      { id, name: "Pinned", storage: "local", owner: "self", createdAt: 1 },
      { ...graph, id },
    );
  }, before);
  await page.goto(BASE + "/workflows/local-pinned");
  await trigger.waitFor();
  await page.waitForTimeout(850);
  await lock.click();
  await trigger.dblclick();
  await expect(page.locator(".nce-pin-data")).toContainText("取消釘選");
  await expect(page.locator(".nce-pin-data")).toBeDisabled();
  await page.locator(".nce-back").click();
  const pinned = await page.evaluate(async () =>
    (
      await import("/src/features/workflow/localBoardStore.ts")
    ).readLocalDocument("local-pinned"),
  );
  assert.deepEqual(
    pinned.nodes.find((n) => n.id === "trigger-1").data.pinnedData.sourceRunId,
    "fixture",
  );
  for (const [language, width, height] of [["zh-TW", 1440, 900], ["en", 740, 700], ["en", 390, 700]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(async (language) => {
      const { updatePreferences } = await import("/src/features/preferences/preferences.ts");
      updatePreferences({ language });
    }, language);
    const toolsToggle = page.locator('[aria-controls="editor-node-tools"]');
    if (await toolsToggle.getAttribute("aria-expanded") === "true") await toolsToggle.click();
    await page.locator(".react-flow__controls-fitview").click();
    for (const locked of [true, false]) {
      if ((await lock.getAttribute("aria-pressed")) !== String(locked)) await lock.click();
      const label = locked
        ? (language === "en" ? "Unlock board editing" : "解除個人白板鎖定")
        : (language === "en" ? "Lock board editing" : "鎖定個人白板編輯");
      await expect(lock).toHaveAttribute("aria-label", label);
      await expect(lock).toHaveAttribute("title", label);
      await trigger.dblclick();
      await expect(lock).toHaveCount(0);
      await expect(page.locator(".config-open")).toHaveCount(0);
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-board-lock")), false);
      await page.locator(".nce-back").click();
      await expect(lock).toHaveCount(1);
      await expect(lock).toHaveAttribute("aria-pressed", String(locked));
    }
  }
  console.log("PASS preview and unpin guard");
  assert(!errors.length, JSON.stringify(errors));
});
