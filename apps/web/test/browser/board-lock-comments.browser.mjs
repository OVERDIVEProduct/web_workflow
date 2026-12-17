import assert from "node:assert/strict";
import { expect } from "playwright/test";
import { runBoardTest, BASE, isolate } from "./board-lock-support.mjs";
runBoardTest("board-lock-comments", async (browser) => {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  await ctx.route("**/*", isolate);
  await ctx.routeWebSocket("**/collab/**", async (ws) => await ws.close());
  const page = await ctx.newPage();
  await page.goto(BASE + "/workflows/demo");
  async function click(name) {
    await page.getByRole("button", { name, exact: true }).click();
  }
  async function graph() {
    return await page.evaluate(async () =>
      (
        await import("/src/features/workflow/localBoardStore.ts")
      ).readLocalDocument("demo"),
    );
  }
  const lock = page.locator("[data-board-lock]");
  await page.locator(".react-flow__node").first().waitFor();
  await page.waitForTimeout(900);
  const before = await graph();
  assert(before);
  await lock.click();
  for (let i = 0; i < 6; i++) {
    await click("新增留言");
    await page
      .getByLabel("在白板選擇留言位置")
      .click({ position: { x: 180 + i * 70, y: 240 } });
    await page.locator(".board-comment-form textarea").fill(`**第${i}則**`);
    await click("送出留言");
    await expect(
      page.locator(".board-comment-messages strong").last(),
    ).toHaveText(`第${i}則`);
    await click("關閉留言討論");
  }
  await click("白板留言");
  await click("未解決");
  const items = page.locator(".board-comment-list-item");
  await expect(items).toHaveCount(5);
  await click("下一頁");
  await expect(items).toHaveCount(1);
  await click("上一頁");
  await expect(items).toHaveCount(5);
  await click("已解決");
  await expect(items).toHaveCount(0);
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  assert.deepEqual(await graph(), before);
  console.log("PASS local Markdown, filters, pages and IndexedDB isolation");
});
