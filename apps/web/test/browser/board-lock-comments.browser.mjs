import assert from "node:assert/strict";
import { expect } from "playwright/test";
import { runBoardTest, BASE, isolate } from "./board-lock-support.mjs";

runBoardTest("comment avatars skip defaults and scope offline lookups to the viewer and board", async browser => {
  const ctx = await browser.newContext();
  await ctx.route("**/*", isolate);
  await ctx.routeWebSocket("**/collab/**", ws => ws.close());
  const page = await ctx.newPage();
  const misses = [];
  await page.route("**/avatars/**", route => {
    const url = new URL(route.request().url());
    if (url.search) return route.fulfill({ body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>', contentType: "image/svg+xml" });
    misses.push(url.pathname);
    return route.fulfill({ status: 404 });
  });
  await page.goto(BASE + "/workflows/demo");
  await page.evaluate(async () => {
    const { mountAvatars } = await import("/test/browser/board-avatar-fixture.tsx");
    window.showAvatars = mountAvatars();
  });
  const render = options => page.evaluate(options => window.showAvatars(options), options);
  const peer = page.locator("#avatar-probe img").nth(1);
  await render({});
  await expect(peer).toHaveAttribute("src", /userimag/);
  await render({ version: 1 });
  await expect(peer).toHaveAttribute("src", /avatars\/.*v=1$/);
  assert.equal(misses.length, 0);
  await render({ online: false });
  await expect.poll(() => misses.length).toBe(1);
  await render({ online: false, sequence: 1 });
  await render({ viewer: "00000000-0000-4000-8000-000000000003", online: false });
  await expect.poll(() => misses.length).toBe(2);
  await render({ board: "board-B", online: false });
  await expect.poll(() => misses.length).toBe(3);
  await render({ version: 2 });
  await expect(peer).toHaveAttribute("src", /avatars\/.*v=2$/);
  await render({});
  await expect(peer).toHaveAttribute("src", /userimag/);
  await page.clock.setFixedTime(new Date(Date.now() + 31_000));
  await render({ online: false });
  await expect.poll(() => misses.length).toBe(4);
  assert.deepEqual(misses.map(path => path.split("/").at(-3)), ["board-A", "board-A", "board-B", "board-A"]);
});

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
  async function checkPanels(count) {
    await expect(page.locator(".board-comment-panel")).toHaveCount(count);
    await expect.poll(() => page.evaluate(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
      const board = rect(".editor-wrap");
      const dock = rect(".editor-dock");
      const panels = [...document.querySelectorAll(".board-comment-panel")];
      const overlaps = (a, b) => a.left < b.right && a.right > b.left &&
        a.top < b.bottom && a.bottom > b.top;
      return panels.every((panel, i) => {
        const box = panel.getBoundingClientRect();
        const heading = panel.querySelector(".board-comment-heading").getBoundingClientRect();
        return box.left >= Math.max(0, board.left) && box.top >= Math.max(0, board.top) &&
          box.right <= Math.min(innerWidth, board.right) && box.bottom <= Math.min(innerHeight, board.bottom) &&
          heading.top >= box.top && heading.bottom <= box.bottom &&
          !overlaps(box, dock) && (!i || !overlaps(box, panels[0].getBoundingClientRect()));
      });
    })).toBe(true);
  }

  async function switchToolbar(toolbarPosition) {
    await page.evaluate(async (toolbarPosition) => {
      const { updatePreferences } = await import("/src/features/preferences/preferences.ts");
      updatePreferences({ toolbarPosition });
    }, toolbarPosition);
    await expect(page.locator(".editor-dock")).toHaveAttribute("data-position", toolbarPosition);
  }

  await click("全部");
  for (const width of [1440, 640, 400]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 620 });
    for (const position of ["bottom", "side"]) {
      await switchToolbar(position);
      await checkPanels(1);
    }
  }
  await items.first().click();
  await checkPanels(2);
  await click("展開留言總覽");
  await checkPanels(2);
  await page.setViewportSize({ width: 1440, height: 900 });
  await checkPanels(2);
  await switchToolbar("bottom");
  await checkPanels(2);
  await page.setViewportSize({ width: 640, height: 520 });
  await checkPanels(2);
  await click("收折留言總覽");
  await click("關閉留言總覽");
  await checkPanels(1);
  await page.setViewportSize({ width: 1440, height: 900 });
  await click("關閉留言討論");

  for (const position of ["bottom", "side"]) {
    await switchToolbar(position);
    const board = await page.locator(".editor-wrap").boundingBox();
    for (const x of [12, board.width - 12]) {
      for (const y of [12, board.height - 12]) {
        await click("新增留言");
        await page.getByLabel("在白板選擇留言位置").click({ position: { x, y } });
        await checkPanels(1);
        const panel = await page.locator(".board-comment-floating").boundingBox();
        assert(x === 12 ? panel.x > board.x + x : panel.x + panel.width < board.x + x);
        await page.locator(".board-comment-form textarea").fill("邊界測試");
        await click("送出留言");
        await expect(page.locator(".board-comment-messages")).toContainText("邊界測試");
        await checkPanels(1);
        const discussion = await page.locator(".board-comment-floating").boundingBox();
        assert(x === 12 ? discussion.x > board.x + x : discussion.x + discussion.width < board.x + x);
        await click("關閉留言討論");
      }
    }
  }
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  assert.deepEqual(await graph(), before);
  console.log("PASS local Markdown, filters, pages and IndexedDB isolation");
});
