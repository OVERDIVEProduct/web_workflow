import assert from "node:assert/strict";
import { expect } from "playwright/test";
import {
  runBoardTest,
  BASE,
  isolate,
  transport,
} from "./board-lock-support.mjs";
import { readFile } from "node:fs/promises";

runBoardTest("board-lock-tools", async (browser) => {
  function note(kind, x) {
    return {
      id: kind,
      type: "stickyNote",
      position: { x, y: 360 },
      width: 160,
      height: 160,
      draggable: true,
      connectable: true,
      data: { label: kind, config: { kind, fontSize: 16 } },
    };
  }
  const context = await browser.newContext({
    viewport: { width: 1540, height: 1000 },
  });
  await context.route("**/*", isolate);
  await context.routeWebSocket("**/collab/**", async (ws) => await ws.close());
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const [errors, alerts] = [[], []];
  page.on("pageerror", async (e) => errors.push(String(e)));
  page.on("dialog", async (d) => [alerts.push(d.message()), await d.accept()]);
  await page.goto(BASE + "/workflows/demo");
  await page.locator(".react-flow__node").first().waitFor();
  await page.waitForTimeout(900);
  const seed = await page.evaluate(async () =>
    (
      await import("/src/features/workflow/localBoardStore.ts")
    ).readLocalDocument("demo"),
  );
  seed.id = "local-tools";
  seed.nodes.push(
    ...[note("sticky", 80), note("text", 390), note("shape", 700)],
  );
  await page.evaluate(async (graph) => {
    localStorage.setItem(
      "overdrive:boards",
      JSON.stringify([
        {
          id: graph.id,
          name: "tools",
          storage: "local",
          owner: "self",
          createdAt: 1,
        },
      ]),
    );
    await (
      await import("/src/features/workflow/localBoardStore.ts")
    ).writeLocalDocument(graph);
  }, seed);
  await page.goto(BASE + "/workflows/local-tools");
  const lock = page.locator("[data-board-lock]");
  const editor = page.locator(".sticky-note-input");
  const nodes = page.locator(".react-flow__node");
  function button(label) {
    return page.getByRole("button", { name: label, exact: true }).first();
  }
  function item(kind) {
    return page.locator(`.react-flow__node[data-id="${kind}"]`);
  }
  async function toggle(pressed) {
    await lock.click();
    await expect(lock).toHaveAttribute(
      "aria-pressed",
      String(pressed).toLowerCase(),
    );
  }
  async function key(k) {
    await lock.focus();
    await page.keyboard.press(k);
  }
  async function graph() {
    return await page.evaluate(async () =>
      (
        await import("/src/features/workflow/localBoardStore.ts")
      ).readLocalDocument("local-tools"),
    );
  }
  async function exportBoard() {
    await button("匯出白板 JSON").click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      button("下載目前畫面 JSON").click(),
    ]);
    const result = JSON.parse(await readFile(await download.path(), "utf8"));
    await button("關閉").click();
    return result;
  }
  await expect(nodes).toHaveCount(6);
  await page.waitForTimeout(650);
  const sticky = item("sticky");
  await sticky.click();
  await button("超連結").click();
  const link = page.getByLabel("連結網址");
  await link.fill("invalid");
  await toggle(false);
  await expect(link).toHaveValue("invalid");
  await link.fill("https://example.org/");
  await toggle(true);
  await expect(sticky.locator("a")).toHaveAttribute(
    "href",
    "https://example.org/",
  );
  await toggle(false);
  await sticky.dblclick();
  const saveStatus = page.locator(".editor-durability-status");
  const guarded = () => page.evaluate(() =>
    !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
  );
  await expect(saveStatus).toHaveAttribute("data-saved", "true");
  assert.equal(await guarded(), false);
  await editor.fill("測試未儲存");
  await expect(saveStatus).toContainText("文字尚未儲存");
  await expect(saveStatus).toHaveAttribute("data-saved", "false");
  assert.equal(await guarded(), true);
  await editor.fill("sticky");
  await expect(saveStatus).toHaveAttribute("data-saved", "true");
  assert.equal(await guarded(), false);
  await editor.fill("有效文字");
  await toggle(true);
  await expect(sticky).toContainText("有效文字");
  await toggle(false);
  await sticky.dblclick();
  await editor.fill("取消");
  await editor.press("Escape");
  await expect(sticky).toContainText("有效文字");
  await expect(saveStatus).toHaveAttribute("data-saved", "true");
  assert.equal(await guarded(), false);
  await sticky.dblclick();
  await editor.fill("失焦");
  await editor.blur();
  await expect(sticky).toContainText("失焦");
  await sticky.dblclick();
  await editor.fill("完成");
  await editor.press("End");
  await editor.press("Enter");
  await page.keyboard.insertText("第二行");
  await expect(editor).toHaveValue("完成\n第二行");
  await editor.press("Control+Enter");
  await expect(sticky).toContainText("完成");
  await sticky.dblclick();
  await editor.fill("");
  const cdp = await context.newCDPSession(page);
  await cdp.send("Input.imeSetComposition", {
    text: "輸入",
    selectionStart: 2,
    selectionEnd: 2,
  });
  await toggle(false);
  assert(
    alerts.some((message) => message.includes("組字")),
    JSON.stringify(alerts),
  );
  await expect(editor).toHaveValue("輸入");
  await expect(saveStatus).toContainText("文字尚未儲存");
  assert.equal(await guarded(), true);
  await cdp.send("Input.insertText", { text: "輸入完成" });
  await toggle(true);
  await expect(sticky).toContainText("輸入完成");
  await expect(saveStatus).toHaveAttribute("data-saved", "true");
  assert.equal(await guarded(), false);
  console.log("PASS text, Escape, Blur, Enter, IME and lock order");
  await page.waitForTimeout(750);
  const before = await graph();
  for (const label of ["新增便條紙", "文字", "圖形", "匯入白板 JSON"]) {
    const tool = button(label);
    await expect(tool).toBeDisabled();
    assert((await tool.getAttribute("title")).includes("唯讀"));
    assert(
      await tool.evaluate((b) => {
        b.focus();
        b.click();
        return document.activeElement !== b && getComputedStyle(b).opacity < 1;
      }),
    );
  }
  for (const label of [
    "選取",
    "移動畫布",
    "新增留言",
    "預覽",
    "執行工作流程",
    "匯出白板 JSON",
  ]) {
    await expect(button(label)).toBeEnabled();
  }
  await button("節點工具").click();
  await expect(page.locator(".editor-tool-card").first()).toBeVisible();
  assert.deepEqual(await page.locator(".editor-tool-card:enabled").count(), 0);
  await button("範本").click();
  await expect(page.locator(".template-card:disabled")).toHaveCount(6);
  await button("範本").click();
  for (const kind of ["sticky", "text", "shape"]) {
    const obj = item(kind);
    await obj.dblclick();
    await expect(obj).toHaveClass(new RegExp("\\bselected\\b"));
    await expect(editor).toHaveCount(0);
    await expect(page.locator(".annotation-panel").last()).toBeVisible();
    await expect(page.getByLabel("字級")).toBeDisabled();
    await expect(
      page.locator(".annotation-edit-controls :enabled"),
    ).toHaveCount(0);
    await expect(page.locator(".react-flow__resize-control")).toHaveCount(0);
    await expect(page.getByLabel("物件尺寸")).toBeVisible();
    if (kind === "sticky") {
      const source = button("拖曳便利貼到白板");
      await expect(source).toBeDisabled();
      const box = await source.boundingBox();
      await page.mouse.move(box.x + 25, box.y + 25);
      await page.mouse.down();
      await page.mouse.move(520, 470, { steps: 8 });
      await page.mouse.up();
      await expect(nodes).toHaveCount(6);
      await expect(page.locator(".sticky-drag-ghost")).toHaveCount(0);
    }
    const position = await obj.evaluate((n) => n.style.transform);
    const box = await obj.boundingBox();
    await page.mouse.move(box.x + 30, box.y + 30);
    await page.mouse.down();
    await page.mouse.move(box.x + 55, box.y + 65, { steps: 6 });
    await page.mouse.up();
    assert.deepEqual(position, await obj.evaluate((n) => n.style.transform));
  }
  const edge = page.locator(".react-flow__edge-interaction").first();
  const rect = await edge.boundingBox();
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await expect(page.locator(".arrow-text")).toBeDisabled();
  await expect(page.getByLabel("線寬")).toBeDisabled();
  await expect(
    page.locator(".arrow-panel button[aria-pressed]:enabled"),
  ).toHaveCount(0);
  console.log("PASS tools, styles, resize and edges");
  await button("返回畫布").click();
  await key("Control+a");
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(6);
  for (const k of [
    "Control+s",
    "Control+c",
    "Control+v",
    "Delete",
    "Backspace",
    "Control+z",
    "Control+y",
  ]) {
    await key(k);
  }
  await expect(nodes).toHaveCount(6);
  await key("Escape");
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
  await sticky.click();
  await key("Control+c");
  assert.deepEqual(before, await graph());
  const payload = await exportBoard();
  const serialized = JSON.stringify(payload, null, 2);
  assert(!serialized.includes("isBoardLocked"));
  assert(!serialized.includes("nopan"));
  for (const name of ["draggable", "connectable"]) {
    assert(!serialized.includes(`"${name}": false`));
  }
  await toggle(false);
  assert.deepEqual(payload.modules, (await exportBoard()).modules);
  await key("Control+v");
  await expect(nodes).toHaveCount(7);
  await key("Delete");
  await expect(nodes).toHaveCount(6);
  await key("Control+z");
  await expect(nodes).toHaveCount(7);
  await key("Control+y");
  await expect(nodes).toHaveCount(6);
  console.log("PASS keyboard, clipboard, restoration and export");
  await toggle(true);
  await button("新增留言").click();
  await page
    .getByLabel("在白板選擇留言位置")
    .click({ position: { x: 400, y: 280 } });
  const comment = page.locator(".board-comment-form textarea");
  await comment.fill("中文留言");
  await comment.press("Control+a");
  await comment.press("Control+c");
  await comment.press("Backspace");
  await expect(comment).toHaveValue("");
  await comment.press("Control+v");
  await expect(comment).toHaveValue("中文留言");
  await comment.press("Control+a");
  await comment.press("Delete");
  await expect(comment).toHaveValue("");
  await button("取消").click();
  await expect(nodes).toHaveCount(6);
  console.log("PASS comment input");
  await toggle(false);
  const fileInput = page.locator(".board-transfer-dialog input[type=file]");
  const data = {
    name: "tools.json",
    mimeType: "application/json",
    buffer: Buffer.from(serialized),
  };
  const confirm = button("建立新白板");
  async function cancelRead() {
    await button("匯入白板 JSON").click();
    await page.evaluate(() => {
      const original = File.prototype.text;
      File.prototype.text = function () {
        File.prototype.text = original;
        return new Promise((resolve) => {
          window.resume = () => resolve(original.call(this));
        });
      };
    });
    await fileInput.setInputFiles(data);
    await page.waitForFunction("typeof window.resume === 'function'");
    await lock.evaluate((b) => b.click());
    await expect(lock).toHaveAttribute("aria-pressed", "true");
    await expect(fileInput).toHaveCount(0);
    await toggle(false);
    await button("匯入白板 JSON").click();
    await page.evaluate("resume()");
    await page.waitForTimeout(300);
    await expect(confirm).toBeDisabled();
    await button("關閉").click();
  }
  await cancelRead();
  await button("匯入白板 JSON").click();
  await fileInput.setInputFiles(data);
  await expect(confirm).toBeEnabled();
  await confirm.evaluate((b) => {
    b.click();
    b.click();
    document.querySelector("[data-board-lock]").click();
  });
  assert(
    alerts.some((message) => message.includes("正在建立")),
    JSON.stringify(alerts),
  );
  await page.waitForURL(new RegExp(".*/workflows/local-[0-9a-f]{8}-.*"));
  assert.deepEqual(
    await page.evaluate(
      "JSON.parse(localStorage.getItem('overdrive:boards')).length",
    ),
    2,
  );
  console.log("PASS delayed import, duplicate confirm, pending submission");
  await context.route(
    "**/src/features/workflow/collaboration/useCollaborativeWorkflow.ts*",
    transport,
  );
  await context.route(
    "**/api/auth/board-session",
    async (r) =>
      await r.fulfill({
        json: {
          kind: "member",
          canCreateServer: true,
          principalId: "test",
          devAvailable: false,
        },
      }),
  );
  await page.evaluate((seed) => {
    sessionStorage.setItem("seed", JSON.stringify(seed));
    sessionStorage.setItem("mockReceipts", "1");
    localStorage.setItem("overdrive:registered-account-id", "test");
  }, seed);
  const imports = [];
  async function mockImport(route) {
    imports.push(route.request().postDataJSON());
    await route.fulfill({
      status: 409,
      json: { error: "intentional isolated rejection" },
    });
  }
  await context.route("**/api/boards/import", mockImport);
  await context.route(
    "**/api/boards/*/export",
    async (r) => await r.fulfill({ json: payload }),
  );
  const roleErrors = [];
  // The editor distinguishes project/team grants from unscoped guest access.
  const project = { projectId: "test" };
  const cases = [
    { role: "editor", scope: project, execute: true, sharing: true },
    { role: "viewer", scope: project, execute: false },
    { role: "guest-viewer", scope: project, execute: false },
    { role: "guest-editor", scope: project, execute: true },
    { role: "guest-editor", scope: { directTeamId: "team" }, execute: true },
    { role: "guest-editor", scope: {}, execute: false },
    { role: "owner", scope: project, execute: true, sharing: false },
    { role: "owner", scope: project, execute: true, sharing: true },
  ];
  for (const [
    index,
    { role, scope, execute, sharing = false },
  ] of cases.entries()) {
    const bid = "board-tools-" + role + "-" + index;
    try {
      // The editor now reauthorizes on connect and unlock without fetching the full graph.
      await context.route("**/api/boards/"+bid+"/access", route => route.fulfill({
        json:{accountId:"test",boardId:bid,accessRole:role,projectId:null,directTeamId:null,...scope},
      }));
      let sharingRequested = false;
      await context.route(
        "**/api/boards/" + bid + "/sharing",
        async (route) => {
          sharingRequested = true;
          await route.fulfill(
            sharing
              ? { json: { accountId: "test" } }
              : { status: 403, json: { error: "Forbidden" } },
          );
        },
      );
      async function checkHeader() {
        await expect(button(role.endsWith("viewer") ? "尚無執行結果" : "執行工作流程")).toBeEnabled({
          enabled: execute,
        });
        if (sharing) await expect(button("分享")).toBeEnabled();
        else await expect(button("分享")).toHaveCount(0);
        assert.equal(sharingRequested, role === "owner" || role === "editor");
      }
      await context.route(
        "**/api/boards/" + bid,
        async (r) =>
          await r.fulfill({
            json: {
              graph: seed,
              board: {
                id: bid,
                name: "Tools",
                accessRole: role,
                ...scope,
              },
              moduleRevisions: { canvas: 1, workflow: 1 },
            },
          }),
      );
      await context.route("**/api/boards/" + bid + "/runs/live", route =>
        route.fulfill({ json: { runs: [] } }));
      await page.goto(BASE + "/workflows/" + bid);
      await sticky.waitFor();
      await expect(page.locator(".editor-durability-status")).toHaveAttribute(
        "data-saved",
        "true",
      );
      const version = await page.evaluate("documentVersion()");
      await toggle(true);
      await expect(button("匯入白板 JSON")).toBeDisabled();
      await expect(button("新增便條紙")).toBeDisabled();
      await sticky.dblclick();
      await expect(editor).toHaveCount(0);
      await checkHeader();
      if (role === "editor") {
        await expect(button("預覽")).toBeEnabled();
        await button("匯出白板 JSON").click();
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          button("匯出伺服器正式版本").click(),
        ]);
        assert.deepEqual(
          JSON.parse(await readFile(await download.path(), "utf8")),
          payload,
        );
        await button("關閉").click();
      }
      assert.deepEqual(version, await page.evaluate("documentVersion()"));
      await toggle(false);
      await checkHeader();
      if (role === "editor") {
        await cancelRead();
        assert(!imports.length);
        await button("匯入白板 JSON").click();
        await fileInput.setInputFiles(data);
        await expect(confirm).toBeEnabled();
        await expect(page.locator(".editor-durability-status")).toHaveAttribute(
          "data-saved",
          "true",
        );
        await confirm.evaluate((b) => {
          b.click();
          b.click();
          document.querySelector("[data-board-lock]").click();
        });
        await expect(page.locator(".board-transfer-error")).toBeVisible();
        assert.deepEqual(
          imports.length,
          1,
          JSON.stringify([
            await page.locator(".board-transfer-error").innerText(),
            imports.length,
            errors,
          ]),
        );
        await expect(lock).toHaveAttribute("aria-pressed", "false");
        await button("關閉").click();
      } else if (role === "guest-editor" || role === "owner") {
        await expect(button("新增便條紙")).toBeEnabled();
      } else {
        await expect(button("匯入白板 JSON")).toBeDisabled();
        await expect(button("圖形")).toBeDisabled();
      }
      console.log("Checked simulated role", bid);
    } catch (cause) {
      roleErrors.push(new Error(bid + " failed", { cause }));
    }
  }
  assert(!errors.length, JSON.stringify(errors));
  if (roleErrors.length)
    throw new AggregateError(roleErrors, "Board tool permissions");
});
