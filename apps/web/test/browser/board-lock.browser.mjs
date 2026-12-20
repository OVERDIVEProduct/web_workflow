import assert from "node:assert/strict";
import { expect } from "playwright/test";
import {
  runBoardTest,
  BASE,
  isolate,
  transport,
} from "./board-lock-support.mjs";

runBoardTest("board-lock", async (browser) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  await context.route("**/*", isolate);
  await context.routeWebSocket("**/collab/**", async (ws) => await ws.close());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", async (error) => errors.push(String(error)));
  page.on("dialog", async (d) =>
    d.type() === "beforeunload" ? await d.accept() : await d.dismiss(),
  );
  page.setDefaultTimeout(30000);
  await page.goto(BASE + "/workflows/demo");
  const buttons = page.locator(".editor-canvas-controls button");
  const lock = buttons.last();
  const node = page.locator('.react-flow__node[data-id="http-1"]');
  const viewport = page.locator(".react-flow__viewport").first();
  async function transform(element) {
    return await element.evaluate((n) => n.style.transform);
  }
  async function drag(x, y) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 64, y + 48, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(180);
  }
  async function moveNode() {
    const box = await node.boundingBox();
    await drag(box.x + 35, box.y + 35);
  }
  async function shortcut(key) {
    await lock.focus();
    await page.keyboard.press(key);
    await page.waitForTimeout(180);
  }
  async function graph() {
    return await page.evaluate(async () =>
      (
        await import("/src/features/workflow/localBoardStore.ts")
      ).readLocalDocument("demo"),
    );
  }
  await node.waitFor();
  await page.waitForTimeout(750);
  await expect(buttons).toHaveCount(4);
  assert.deepEqual(
    new Set(
      await buttons.evaluateAll((ns) =>
        ns.map((n) => n.offsetWidth + "x" + n.offsetHeight),
      ),
    ).size,
    1,
  );
  await expect(lock).toHaveAttribute("aria-label", "鎖定個人白板編輯");
  await expect(lock).toHaveAttribute("title", "鎖定個人白板編輯");
  assert(
    (await buttons.first().boundingBox()).y < (await lock.boundingBox()).y,
  );
  await page.evaluate(async () => {
    const test = await import("/test/browser/board-lock-fixture.ts");
    test.checkLockLifecycle();
  });
  assert((await page.locator(".react-flow__handle.connectable").count()) > 0);
  const start = await transform(node);
  await moveNode();
  const moved = await transform(node);
  assert.notDeepEqual(moved, start);
  await page.waitForTimeout(750);
  const before = await graph();
  assert(before && before.nodes.length === 3);
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "移動畫布" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(lock).toHaveAttribute("aria-label", "解除個人白板鎖定");
  await expect(lock).toHaveAttribute("title", "解除個人白板鎖定");
  assert(!(await node.getAttribute("class")).includes("draggable"));
  await node.click();
  assert((await node.getAttribute("class")).includes("selected"));
  await shortcut("Control+c");
  for (const key of ["Control+v", "Delete", "Control+z", "Control+y"]) {
    await shortcut(key);
    assert.deepEqual(await transform(node), moved);
    await expect(page.locator(".react-flow__node")).toHaveCount(3);
  }
  await moveNode();
  assert.deepEqual(await transform(node), moved);
  assert(!(await page.locator(".react-flow__handle.connectable").count()));
  const source = await page
    .locator('[data-id="trigger-1"] .react-flow__handle.source')
    .first()
    .boundingBox();
  const target = await page
    .locator('[data-id="output-1"] .react-flow__handle.target')
    .first()
    .boundingBox();
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    target.x + target.width / 2,
    target.y + target.height / 2,
    { steps: 8 },
  );
  await expect(page.locator(".react-flow__connection")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator(".react-flow__edge")).toHaveCount(
    before.edges.length,
  );
  for (let i = 0; i < 3; i++) {
    let old = await transform(viewport);
    await buttons.nth(i).click();
    await page.waitForTimeout(450);
    assert.notDeepEqual(await transform(viewport), old);
  }
  let old = await transform(viewport);
  await drag(850, 650);
  assert.notDeepEqual(await transform(viewport), old);
  old = await transform(viewport);
  const mini = await page
    .locator(".react-flow__minimap svg")
    .first()
    .boundingBox();
  await drag(mini.x + 55, mini.y + 46);
  assert.notDeepEqual(await transform(viewport), old);
  await expect(
    page.getByText("Execute Workflow", { exact: true }),
  ).toBeEnabled();
  await expect(page.getByRole("button", { name: "新增留言" })).toBeEnabled();
  assert.deepEqual(before, await graph());
  await lock.click();
  await shortcut("Control+z");
  assert.deepEqual(await transform(node), start);
  await shortcut("Control+y");
  assert.deepEqual(await transform(node), moved);
  for (let _ = 0; _ < 5; _++) {
    await lock.click();
  }
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(
    other.locator(".editor-canvas-controls button").last(),
  ).toHaveAttribute("aria-pressed", "false");
  await other.close();
  await page.reload();
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("另存本機白板", { exact: true })).toBeEnabled();
  await lock.click();
  await expect(page.getByText("恢復預設", { exact: true })).toBeDisabled();
  const saved = await graph();
  await page.getByText("另存本機白板", { exact: true }).evaluate((b) => {
    b.click();
    b.click();
  });
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await lock.click();
  await page.getByText("另存本機白板", { exact: true }).click();
  await page.waitForURL("**/demo/drafts/demo-draft-*");
  await page.locator(".react-flow__node").first().waitFor();
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".react-flow__node.draggable")).toHaveCount(0);
  assert.deepEqual(saved, await graph());
  await page.reload();
  await page.locator(".react-flow__node").first().waitFor();
  assert.deepEqual(saved, await graph());
  assert(!JSON.stringify(await graph()).includes("isBoardLocked"));
  console.log(
    "PASS local controls, selection, history, persistence, tabs and reload",
  );
  await context.route(
    "**/src/features/workflow/collaboration/useCollaborativeWorkflow.ts*",
    transport,
  );
  await page.evaluate(
    (seed) => sessionStorage.setItem("seed", JSON.stringify(seed)),
    before,
  );
  await context.route(
    "**/api/auth/board-session",
    async (r) =>
      await r.fulfill({
        json: { kind: "member", canCreateServer: true, devAvailable: false },
      }),
  );
  for (const role of ["editor", "viewer"]) {
    const bid = "board-lock-" + role;
    await context.route(
      "**/api/boards/" + bid,
      async (r) =>
        await r.fulfill({
          json: {
            graph: before,
            board: { id: bid, name: "Lock", accessRole: role },
            moduleRevisions: { canvas: 0, workflow: 0 },
          },
        }),
    );
    await page.goto(BASE + "/workflows/" + bid);
    await node.waitFor();
    await page.waitForTimeout(350);
    await expect(lock).toHaveAttribute("aria-pressed", "false");
    const version = await page.evaluate("documentVersion()");
    await lock.click();
    await moveNode();
    await shortcut("Control+z");
    assert.deepEqual(version, await page.evaluate("documentVersion()"));
    assert(!(await node.getAttribute("class")).includes("draggable"));
    await page.evaluate("remoteMove()");
    await page.waitForTimeout(250);
    assert((await transform(node)).includes("123px"));
    await lock.click();
    assert.deepEqual(
      (await node.getAttribute("class")).includes("draggable"),
      role === "editor",
    );
    console.log("PASS simulated server role", role);
  }
  assert(!errors.length, JSON.stringify(errors));
});
