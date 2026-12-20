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
  await trigger.dblclick();
  await text.fill("[");
  await lock.click({ timeout: 4000 });
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  assert(alerts.length);
  await expect(text).toHaveValue("[");
  await text.fill('[{"check":42}]');
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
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
    page.getByText("Execute Workflow", { exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "預覽", exact: true }).click();
  await page.getByRole("button", { name: "退出展示" }).click();
  await page.getByRole("dialog", { name: "白板預覽" }).waitFor({ state: "hidden" });
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await trigger.dblclick();
  await lock.click();
  await expect(text).toBeEditable();
  assert.deepEqual(await graph(), before);
  console.log(
    "PASS config invalid/valid lock, read-only HTTP and trigger, step/pin, timers and restoration",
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
  console.log("PASS preview and unpin guard");
  assert(!errors.length, JSON.stringify(errors));
});
