import assert from "node:assert/strict";
import { expect } from "playwright/test";
import { runBoardTest, LIVE as BASE, db } from "./board-lock-support.mjs";
import { YJS_DURABILITY_MESSAGE } from "../../../../packages/shared/src/yjsDurability.js";
import { isDeepStrictEqual } from "node:util";
runBoardTest("board-lock-live", async (browser) => {
  let seed = db("seed");
  let bid = seed.id;
  function snapshot() {
    return db("snapshot", bid);
  }
  function button(page, name) {
    return page.getByRole("button", { name, exact: true });
  }
  function lock(page) {
    return page.locator("[data-board-lock]");
  }
  async function expectRunAccess(page, canRun) {
    const run = button(page, "執行工作流程");
    if (canRun) {
      await expect(run).toBeEnabled();
    } else {
      await expect(button(page, "尚無執行結果")).toBeDisabled();
      await expect(run).toHaveCount(0);
      await expect(page.locator(".editor-run-alternate")).toHaveCount(0);
    }
  }
  function note(page) {
    return page.locator('.react-flow__node[data-id="note"]');
  }
  async function edit(page, value) {
    await note(page).dblclick();
    const editor = page.locator(".sticky-note-input");
    await editor.fill(value);
    return editor;
  }
  const alerts = [];
  async function client(user) {
    const ctx = await browser.newContext({
      viewport: { width: 1540, height: 1280 },
    });
    await ctx.addCookies([
      { url: BASE, name: "overdrive_account_session", value: user.token },
    ]);
    await ctx.route("**/*", async (r) =>
      r
        .request()
        .url()
        .startsWith(BASE + "/")
        ? await r.continue()
        : await r.abort(),
    );
    const page = await ctx.newPage();
    // Record protocol metadata only. Never include cookies, graph data or frame contents.
    const trace = { syncReplies: 0, updates: 0, confirmations: 0, receipts: 0 };
    page.on("websocket", (socket) => {
      if (!socket.url().includes("/collab/")) return;
      socket.on("framereceived", ({ payload }) => {
        if (payload[0] === 0 && payload[1] === 1) trace.syncReplies++;
        if (payload[0] === YJS_DURABILITY_MESSAGE) trace.receipts++;
      });
      socket.on("framesent", ({ payload }) => {
        if (payload[0] === 0 && payload[1] === 2) trace.updates++;
        if (payload[0] === YJS_DURABILITY_MESSAGE) trace.confirmations++;
      });
    });
    await page.addInitScript(() => {
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args);
          if (this.url.includes("/collab/")) {
            window.live = this;
            this.addEventListener("close", (event) => {
              window.collabCloseCode = event.code;
            });
          }
        }
      };
    });
    page.setDefaultTimeout(20000);
    page.on("dialog", async (d) => [
      alerts.push(d.message()),
      await d.dismiss(),
    ]);
    page.on("pageerror", async (e) => console.log(String(e).slice(0, 150)));
    page.on("response", async (r) =>
      r.status() >= 400 ? console.log(r.status(), r.url().slice(0, 100)) : null,
    );
    await page.goto(BASE + "/workflows/" + bid);
    await page.waitForTimeout(900);
    const status = page.locator(".editor-durability-status");
    try {
      await expect(status).toHaveAttribute("data-saved", "true", {
        timeout: 20000,
      });
      await expect(status).toBeVisible();
    } catch (error) {
      console.error("Board readiness", {
        ...trace,
        nodes: await page.locator(".react-flow__node").count(),
        status: await status.allTextContents(),
        closeCode: await page.evaluate(() => window.collabCloseCode),
      });
      throw error;
    }
    return page;
  }
  const a = await client(seed.a);
  const b = await client(seed.b);
  await edit(a, "before lock");
  await lock(a).click();
  await expect(lock(a)).toHaveAttribute("aria-pressed", "true");
  await expect(note(b)).toContainText("before lock");
  let before = snapshot().graph;
  await note(a).dblclick();
  await expect(a.locator(".sticky-note-input")).toHaveCount(0);
  await a.keyboard.press("Delete");
  await a.keyboard.press("Control+z");
  await a.keyboard.press("Control+v");
  await expect(button(a, "新增便條紙")).toBeDisabled();
  assert.deepEqual(snapshot().graph, before);
  await (await edit(b, "remote")).press("Control+Enter");
  await expect(note(a)).toContainText("remote");
  assert.notDeepEqual(snapshot().graph, before);
  console.log("PASS two sessions, real Yjs and MySQL");
  before = snapshot().graph;
  await button(a, "新增留言").click();
  await a
    .getByLabel("在白板選擇留言位置")
    .click({ position: { x: 400, y: 280 } });
  await a.locator(".board-comment-form textarea").fill("中文 **測試**");
  await button(a, "送出留言").click();
  await b.locator("button.board-comment-marker").click();
  await b.locator(".board-comment-reply textarea").fill("回覆");
  await button(b, "送出回覆").click();
  await a.getByText("回覆", { exact: true }).first().waitFor();
  await button(a, "留言操作").press("Enter");
  await button(a, "編輯留言").press("Enter");
  await a.locator(".board-comment-messages textarea").fill("編輯後");
  await button(a, "儲存").press("Enter");
  await b.getByText("編輯後", { exact: true }).waitFor();
  await lock(b).click();
  await button(b, "標記為已解決").click();
  await expect(b.locator("button.board-comment-marker")).toHaveCount(0);
  const data = snapshot();
  assert(
    isDeepStrictEqual(data.graph, before) &&
      JSON.stringify(data.comments).includes("編輯後") &&
      JSON.stringify(data.comments).includes("回覆"),
  );
  console.log("PASS real comments", Object.keys(data.comments[0]));
  assert(data.comments.some((row) => row.resolved));
  await expect(lock(a)).toHaveAttribute("aria-pressed", "true");
  await expect(lock(b)).toHaveAttribute("aria-pressed", "true");
  await button(b, "白板留言").click();
  await button(b, "已解決").click();
  await b.locator(".board-comment-list-item").first().click();
  await button(b, "重新開啟留言").click();
  await expect(a.locator("button.board-comment-marker")).toHaveCount(1);
  await button(b, "留言操作").press("Enter");
  await button(b, "刪除留言").press("Enter");
  await button(b, "確認刪除").click();
  await b.waitForTimeout(550);
  const reopened = snapshot();
  assert(reopened.comments.some((row) => row.is_deleted));
  assert(!reopened.comments.some((row) => row.resolved));
  assert.deepEqual(reopened.graph, before);
  console.log("PASS overview, filter, reopen, reply delete");
  await button(b, "關閉留言討論").click();
  await button(b, "關閉留言總覽").click();
  await lock(b).click();
  await expect(lock(b)).toHaveAttribute("aria-pressed", "false");
  await note(b).click();
  await lock(b).focus();
  await b.keyboard.press("Control+c");
  await b.keyboard.press("Control+v");
  await expect(a.locator(".react-flow__node")).toHaveCount(4);
  await b.keyboard.press("Delete");
  await expect(a.locator(".react-flow__node")).toHaveCount(3);
  const originalTransform = await note(b).evaluate((n) => n.style.transform);
  const box = await note(b).boundingBox();
  assert(box);
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await b.mouse.move(x, y);
  await b.mouse.down();
  await b.mouse.move(x + 60, y + 40, { steps: 8 });
  await b.mouse.up();
  const transform = (page) => note(page).evaluate((n) => n.style.transform);
  await expect.poll(() => transform(b)).not.toBe(originalTransform);
  const movedTransform = await transform(b);
  await expect.poll(() => transform(a)).toBe(movedTransform);
  const initialPosition = before.nodes.find((node) => node.id === "note").position;
  await expect.poll(() => snapshot().graph.nodes.find((node) => node.id === "note").position).not.toEqual(initialPosition);
  await a.context().setOffline(true);
  await a.evaluate("window.live.close()");
  await a.waitForTimeout(500);
  await (await edit(b, "offline")).press("Control+Enter");
  await expect(note(a)).toContainText("remote");
  await a.context().setOffline(false);
  await expect(note(a)).toContainText("offline", { timeout: 20000 });
  await expect(lock(a)).toHaveAttribute("aria-pressed", "true");
  console.log("PASS remote create/delete/drag and real reconnect");
  await lock(a).click();
  await expect(lock(a)).toHaveAttribute("aria-pressed", "false");
  const draft = await edit(a, "draft A");
  await (await edit(b, "conflict B")).press("Control+Enter");
  await b.waitForTimeout(650);
  await lock(a).click();
  await expect(lock(a)).toHaveAttribute("aria-pressed", "false");
  await expect(draft).toHaveValue("draft A");
  assert(JSON.stringify(snapshot().graph).includes("conflict B"));
  await note(b).click();
  await lock(b).focus();
  await b.keyboard.press("Delete");
  await expect(a.getByLabel("已刪除物件的文字草稿")).toHaveValue("draft A");
  await lock(a).click();
  await expect(lock(a)).toHaveAttribute("aria-pressed", "false");
  await button(a, "關閉草稿").click();
  await lock(a).click();
  await expect(lock(a)).toHaveAttribute("aria-pressed", "true");
  assert.deepEqual(snapshot().graph.nodes.length, 2);
  console.log("PASS conflict and deletion with draft");
  db("viewer", bid, seed.a.email);
  await lock(a).click();
  await expect(lock(a)).toHaveAttribute("aria-pressed", "false");
  await expect(button(a, "新增便條紙")).toBeDisabled();
  await expect(a.getByText("檢視者（唯讀）", { exact: true })).toBeVisible();
  await lock(b).click();
  await b.reload();
  await expect(lock(b)).toHaveAttribute("aria-pressed", "false");
  await expect(b.locator(".react-flow__node")).toHaveCount(2);
  const changed=a.getByRole("dialog",{name:"你的權限已變更"});
  await expect(changed).toContainText("目前只能查看白板內容");
  await changed.getByRole("button",{name:"我知道了"}).click();
  console.log("PASS viewer transition, reload");
  await lock(a).click();
  await button(b, "範本").click();
  await b.locator(".template-card").filter({ hasText: "組織架構圖" }).click();
  await b
    .locator(".react-flow__pane")
    .dispatchEvent("click", { clientX: 500, clientY: 420 });
  const templates =
    ".react-flow__node[data-id]:not([data-id=trigger]):not([data-id=output])";
  await b.locator(templates).first().waitFor();
  const count = await b.locator(templates).count();
  await expect(a.locator(templates)).toHaveCount(count);
  await b.locator(".editor-durability-status[data-saved=true]").waitFor();
  await b.locator(templates).first().dispatchEvent("click");
  await b
    .locator(".template-expand-button")
    .first()
    .evaluate((el) => el.click());
  await expect(a.locator(templates)).toHaveCount(count + 1, { timeout: 20000 });
  await expect(a.locator(".template-expand-button")).toHaveCount(0);
  const persisted = snapshot().graph;
  assert.deepEqual(persisted.nodes.length, count + 3);
  const expectedEdges = persisted.edges.map((e) => e.id).sort();
  for (const peer of [a, b]) {
    const edges = peer.locator(".react-flow__edge");
    await expect(edges).toHaveCount(expectedEdges.length);
    assert.deepEqual(
      (await edges.evaluateAll((els) => els.map((el) => el.dataset.id))).sort(),
      expectedEdges,
    );
  }
  console.log("PASS remote template expansion and links");
  await a.close();
  await b.close();
  before = snapshot().graph;
  const guestErrors = [];
  for (const [index, guest] of seed.guests.entries()) {
    try {
      const page = await client(guest);
      await lock(page).click();
      await expect(button(page, "自動觸發")).toHaveCount(0);
      await expect(button(page, "新增便條紙")).toBeDisabled();
      await expectRunAccess(page, index === 0);
      await lock(page).click();
      await expect(lock(page)).toHaveAttribute("aria-pressed", "false");
      await expectRunAccess(page, index === 0);
      if (index === 0) {
        await expect(button(page, "新增便條紙")).toBeEnabled();
      } else {
        await expect(button(page, "新增便條紙")).toBeDisabled();
      }
      await expect(button(page, "自動觸發")).toHaveCount(0);
      assert.deepEqual(snapshot().graph, before);
      await page.close();
      console.log("PASS invited", index === 0 ? "editor" : "viewer");
    } catch (cause) {
      guestErrors.push(
        new Error("Invited " + (index === 0 ? "editor" : "viewer"), { cause }),
      );
    }
  }
  // A fresh board has no prior undo history.
  seed = db("seed");
  bid = seed.id;
  const page = await client(seed.a);
  await lock(page).click();
  await expect(lock(page)).toHaveAttribute("aria-pressed", "true");
  before = snapshot().graph;
  await note(page).click();
  assert((await note(page).getAttribute("class")).includes("selected"));
  await lock(page).focus();
  for (const key of [
    "Control+c",
    "Control+v",
    "Delete",
    "Control+z",
    "Control+y",
  ]) {
    await page.keyboard.press(key);
  }
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  const viewport = page.locator(".react-flow__viewport").first();
  const old = await viewport.getAttribute("style");
  await page.mouse.move(1050, 680);
  await page.mouse.down();
  await page.mouse.move(1100, 730, { steps: 8 });
  await page.mouse.up();
  assert.notDeepEqual(old, await viewport.getAttribute("style"));
  assert.deepEqual(snapshot().graph, before);
  await lock(page).click();
  await expect(lock(page)).toHaveAttribute("aria-pressed", "false");
  await lock(page).focus();
  for (const [key, count] of [
    ["Control+v", 4],
    ["Control+z", 3],
    ["Control+y", 4],
  ]) {
    await page.keyboard.press(key);
    await expect(page.locator(".react-flow__node")).toHaveCount(count);
    await page.locator(".editor-durability-status[data-saved=true]").waitFor();
  }
  console.log(
    "PASS locked selection, pan and copy, unlocked paste, undo and redo",
  );
  if (guestErrors.length)
    throw new AggregateError(guestErrors, "Invited board permissions");
});
