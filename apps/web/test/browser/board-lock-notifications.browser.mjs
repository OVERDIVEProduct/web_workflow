import { expect } from "playwright/test";
import { runBoardTest, LIVE, db } from "./board-lock-support.mjs";

runBoardTest("comment inbox across boards and sessions", async browser => {
  const { id, a, b, guests } = db("seed");
  const client = async (user, path) => {
    const context = await browser.newContext({ viewport: { width: 1540, height: 1100 } });
    await context.addCookies([{ url: LIVE, name: "overdrive_account_session", value: user.token }]);
    await context.route("**/*", r => r.request().url().startsWith(LIVE + "/") ? r.continue() : r.abort());
    const page = await context.newPage();
    await page.goto(LIVE + path);
    return page;
  };
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const editor = await client(a, "/workflows/" + id);
  await expect(editor.locator(".editor-durability-status")).toHaveAttribute("data-saved","true",{timeout:20000});
  await button(editor,"新增留言").click();
  await editor.getByLabel("在白板選擇留言位置").click({ position: { x: 400, y: 280 } });
  await editor.locator(".board-comment-form textarea").fill("通知定位測試");
  await button(editor,"送出留言").click();
  await expect(editor.locator("button.board-comment-marker")).toHaveCount(1);
  const owner = await client(b, "/workflows");
  await button(owner,"通知中心，1 則未讀").click({timeout:20000});
  await owner.locator(".notice-body").filter({hasText:"通知定位測試"}).click();
  await expect(owner).toHaveURL(new RegExp(id + "[?]comment="));
  await expect(owner.locator(".board-comment-messages")).toContainText("通知定位測試",{timeout:15000});
  await owner.locator(".board-comment-reply textarea").fill("回覆測試");
  await button(owner,"送出回覆").click();
  await expect(editor.locator(".board-comment-messages")).toContainText("回覆測試");
  await button(owner,"標記為已解決").click();
  await expect(editor.locator("button.board-comment-marker")).toHaveCount(0);
  await editor.locator(".comment-bell > button").click();
  await expect(editor.locator(".notice-body")).toHaveCount(2);
  await expect(editor.locator(".notice-body").first()).toContainText("已解決");
  await button(editor,"全部標為已讀").click();
  await expect(button(editor,"通知中心，0 則未讀")).toBeEnabled();
  const tab = await client(a,"/workflows");
  await tab.locator(".comment-bell > button").click();
  await expect(tab.locator(".notice-body")).toHaveCount(2);
  await expect(tab.locator("[data-unread=true]")).toHaveCount(0);
  const viewer = await client(guests[1],"/workflows");
  await viewer.locator(".comment-bell > button").click();
  await expect(viewer.locator(".comment-inbox")).toContainText("目前沒有通知");
  // Hold the first response until a second invalidation burst. No overlapping
  // requests, and the trailing refresh must show data created after the first GET.
  let calls = 0;
  let held = false;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const url = "**/api/notifications?*";
  const onInbox = async route => {
    const first = ++calls === 1;
    const response = await route.fetch();
    if (first) {
      held = true;
      await gate;
    }
    await route.fulfill({response});
  };
  await viewer.route(url, onInbox);
  const invalidate = () => viewer.evaluate(() => {
    for (let i=0; i<12; i++) window.dispatchEvent(new Event("overdrive:metadata-invalidated"));
  });
  await invalidate();
  await expect.poll(() => held).toBe(true);
  expect(calls).toBe(1);
  await invalidate();
  db("s22-notice-pages", id, guests[1].userId);
  const panel = viewer.locator(".comment-inbox");
  expect(calls).toBe(1);
  release();
  await expect.poll(() => calls).toBe(2);
  await expect(panel.locator(".notice-body")).toHaveCount(20);
  await viewer.unroute(url, onInbox);
  await button(panel, "邀請").click();
  await expect(panel.locator(".notice-body")).toHaveCount(20);
  await expect(panel).not.toContainText("白板邀請已過期");
  await button(panel, "下一頁").click();
  await expect(panel.locator(".notice-body")).toHaveCount(1);
  await expect(panel.locator(".notice-body")).toContainText("白板邀請已過期");
  await expect(button(panel, "下一頁")).toHaveCount(0);
  await button(panel, "上一頁").click();
  await expect(panel.locator(".notice-body")).toHaveCount(20);
  await expect(panel).not.toContainText("白板邀請已過期");
  const received = [];
  viewer.on("websocket", socket => socket.on("framereceived", ({payload}) => {
    if (Buffer.isBuffer(payload)) received.push(payload.toString());
  }));
  await viewer.goto(LIVE + "/workflows/" + id);
  await expect(viewer.locator(".react-flow__node").first()).toBeVisible({timeout:15000});
  await expect(button(viewer,"新增留言")).not.toBeEnabled();
  expect(received.some(frame => frame.includes("通知定位測試") || frame.includes("回覆測試"))).toBe(false);
  await tab.context().clearCookies();
  const expired = await tab.request.get(LIVE + "/backend/api/comment-notifications?account=" + a.userId);
  expect(expired.status()).toBe(401);
  await tab.reload();
  await expect(tab.locator(".comment-bell")).toHaveCount(0);
});
