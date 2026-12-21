import assert from "node:assert/strict";
import { expect } from "playwright/test";
import {
  runBoardTest,
  BASE,
  isolate,
  transport,
} from "./board-lock-support.mjs";
runBoardTest("board-lock-copy", async (browser) => {
  const ctx = await browser.newContext();
  await ctx.route("**/*", isolate);
  await ctx.routeWebSocket("**/collab/**", async (ws) => await ws.close());
  await ctx.route(
    "**/src/features/workflow/collaboration/useCollaborativeWorkflow.ts*",
    transport,
  );
  await ctx.route(
    "**/api/auth/board-session",
    async (r) =>
      await r.fulfill({
        json: {
          kind: "member",
          canCreateServer: true,
          personal: true,
          principalId: "copy-test",
        },
      }),
  );
  const requests = [];
  async function save(route) {
    requests.push(route.request().postDataJSON().document);
    if (requests.length === 1) {
      await route.fulfill({ status: 409, json: {} });
    } else {
      await route.fulfill({ json: { boardId: "board-testcopy" } });
    }
  }
  await ctx.route("**/api/boards/import", save);
  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  page.on("dialog", async (d) => await d.accept());
  await page.goto(BASE + "/workflows/demo");
  await page.getByText("另存本機白板", { exact: true }).click();
  await page.waitForURL("**/demo/drafts/demo-draft-*");
  const source = page.url().split("/").at(-1);
  const copy = page.getByText("另存至帳號", { exact: true });
  await expect(copy).toBeEnabled();
  await page.waitForTimeout(800);
  // Wait for the initial IndexedDB write before comparing both copy attempts.
  await page.locator(".editor-durability-status[data-saved=true]").waitFor();
  async function graph() {
    return await page.evaluate(
      async (id) =>
        (
          await import("/src/features/workflow/localBoardStore.ts")
        ).readLocalDocument(id),
      source,
    );
  }
  const before = await graph();
  await ctx.route(
    "**/api/boards/board-testcopy",
    async (r) =>
      await r.fulfill({
        json: {
          graph: before,
          board: { id: "board-testcopy", name: "Copy", accessRole: "owner" },
          moduleRevisions: { canvas: 1, workflow: 1 },
        },
      }),
  );
  await page.evaluate(
    (seed) => sessionStorage.setItem("seed", JSON.stringify(seed)),
    before,
  );
  const lock = page.locator("[data-board-lock]");
  await lock.click();
  await copy.evaluate((b) => {
    b.click();
    b.click();
  });
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  assert.equal(requests.length, 0, "locked board must not create an account copy");
  await lock.click();
  await copy.click();
  await expect.poll(() => requests.length).toBe(1);
  await expect(copy).toBeEnabled();
  await copy.click();
  await page.waitForURL("**/workflows/board-testcopy");
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  assert.equal(requests.length, 2);
  assert.deepEqual(await graph(), before);
  assert.deepEqual(requests[0].modules, requests[1].modules);
  assert(
    ["isBoardLocked", "pinnedData", "commentStore"].every(
      (key) => !JSON.stringify(requests).includes(key),
    ),
  );
  console.log("PASS simulated personal account copy, retry and isolation");
});
