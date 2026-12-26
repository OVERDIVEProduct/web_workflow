import { paidTemplates } from "../../../../packages/shared/src/templateAccess.js";
import assert from "node:assert/strict";
import { expect } from "playwright/test";
import {
  runBoardTest,
  BASE,
  isolate,
  transport,
} from "./board-lock-support.mjs";

runBoardTest("board-lock-templates", async (browser) => {
  let before, i;
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  await ctx.route("**/*", isolate);
  await ctx.routeWebSocket("**/collab/**", async (ws) => await ws.close());
  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(BASE + "/workflows/demo");
  await ctx.route("**/api/templates/entitlements", (route) =>
    route.fulfill({
      json: {
        accountId: "lock-template",
        environment: "stage",
        checkoutEnabled: false,
        unlocked: paidTemplates.map((t) => t.id),
      },
    }),
  );
  const boards = await page.evaluate(async () => {
    const { boardTemplates } =
      await import("/src/features/workflow/templates/catalog.ts");
    const { instantiateTemplate } =
      await import("/src/features/workflow/templates/instantiate.ts");
    const { writeLocalDocument } =
      await import("/src/features/workflow/localBoardStore.ts");
    const list = [];
    for (const t of boardTemplates) {
      const id = "local-" + t.id;
      const { nodes, edges, group } = instantiateTemplate(t, {
        x: 500,
        y: 400,
      });
      for (const n of nodes) {
        n.data.templateGrouped = true;
        n.draggable = n.connectable = false;
      }
      await writeLocalDocument({ id, nodes, edges, groups: [group] });
      list.push({
        id,
        name: t.name,
        owner: "self",
        storage: "local",
        createdAt: 1,
      });
    }
    localStorage.setItem("overdrive:registered-account-id", "lock-template");
    localStorage.setItem(
      "overdrive:boards:account:lock-template",
      JSON.stringify(list),
    );
    return list;
  });
  const lock = page.locator("[data-board-lock]");
  const add = page.locator(".template-expand-button");
  const panel = page.locator(".template-group-panel");
  const handles = page.locator(".template-group-handle,.template-group-move");
  const nodes = page.locator(".react-flow__node");
  for (const board of boards) {
    console.log(board.id);
    await page.goto(BASE + "/workflows/" + board.id);
    await nodes.first().waitFor();
    await page.waitForTimeout(700);
    async function graph() {
      return await page.evaluate(
        async (id) =>
          (
            await import("/src/features/workflow/localBoardStore.ts")
          ).readLocalDocument(id),
        board.id,
      );
    }
    for (i = 0; i < (await nodes.count()); i++) {
      await nodes.nth(i).dispatchEvent("click");
      await page.waitForTimeout(80);
      if (await add.count()) {
        break;
      }
    }
    await panel.waitFor();
    await handles.first().waitFor();
    before = await graph();
    const count = await nodes.count();
    await add.first().evaluate((b) => {
      window.oldAdd = b;
      b.focus();
    });
    if (board.id === "local-flowchart") {
      await add.first().evaluate((b) => b.click());
      await page.locator(".template-flow-menu").waitFor();
    }
    await lock.click();
    await expect(
      page.locator(".template-expansion-preview,.template-flow-menu"),
    ).toHaveCount(0);
    await nodes.nth(i).dispatchEvent("click");
    await expect(panel.locator("input")).toHaveAttribute("readonly", "");
    await expect(panel.locator("button")).toBeDisabled();
    await expect(handles).toHaveCount(0);
    await expect(add).toHaveCount(0);
    await page.keyboard.press("Control+c");
    await page.keyboard.press("Control+v");
    await page.keyboard.press("Delete");
    await page.evaluate("oldAdd.click()");
    await page.waitForTimeout(650);
    assert.deepEqual(before, await graph());
    await lock.click();
    await page.evaluate("oldAdd.click()");
    await expect(nodes).toHaveCount(count);
    await nodes.nth(i).dispatchEvent("click");
    await handles.first().waitFor();
    await add.first().evaluate((b) => b.click());
    if (await page.locator(".template-flow-menu").count()) {
      await page
        .locator(".template-flow-menu button")
        .first()
        .evaluate((b) => b.click());
    }
    await page.waitForTimeout(900);
    assert((await nodes.count()) > count);
    assert((await graph()).groups[0].nodeIds.length > count);
    await page.keyboard.press("Escape");
    if (["local-flowchart", "local-timeline"].includes(board.id)) {
      const edges = page.locator(".react-flow__edge");
      const insert = page.locator(
        ".template-expand-button:not([data-node-id])",
      );
      let j;
      for (j = 0; j < (await edges.count()); j++) {
        await edges
          .nth(j)
          .dispatchEvent("click", { clientX: 350, clientY: 350 });
        await page.waitForTimeout(90);
        if (await insert.count()) {
          break;
        }
      }
      await insert.first().waitFor();
      const size = await nodes.count();
      await lock.click();
      await expect(insert).toHaveCount(0);
      await edges.nth(j).dispatchEvent("click");
      await expect(insert).toHaveCount(0);
      await expect(nodes).toHaveCount(size);
      await lock.click();
      await edges.nth(j).dispatchEvent("click", { clientX: 350, clientY: 350 });
      await insert.first().evaluate((b) => b.click());
      if (board.id === "local-flowchart") {
        await page
          .locator(".template-flow-menu button")
          .first()
          .evaluate((b) => b.click());
      }
      await page.waitForTimeout(500);
      assert((await nodes.count()) > size);
      await page.keyboard.press("Escape");
      console.log("PASS insertion", board.id);
    }
    await lock.focus();
    const size = await nodes.count();
    await page.keyboard.press("Control+v");
    await expect(nodes).toHaveCount(size + count);
    await page.keyboard.press("Control+z");
    await expect(nodes).toHaveCount(size);
    console.log("PASS", board.name);
  }

  await ctx.route(
    "**/src/features/workflow/collaboration/useCollaborativeWorkflow.ts*",
    transport,
  );
  await ctx.route(
    "**/api/auth/board-session",
    async (r) =>
      await r.fulfill({
        json: { kind: "member", principalId: "lock-template", personal: true, canCreateServer: true },
      }),
  );
  await ctx.route("**/api/boards/board-group/access", route => route.fulfill({
    json:{accountId:"lock-template",boardId:"board-group",accessRole:"editor",projectId:null,directTeamId:null},
  }));
  await ctx.route(
    "**/api/boards/board-group",
    async (r) =>
      await r.fulfill({
        json: {
          graph: before,
          board: { id: "board-group", name: "Group", accessRole: "editor" },
          moduleRevisions: { canvas: 1, workflow: 1 },
        },
      }),
  );
  await page.evaluate(
    (g) => {
      sessionStorage.setItem("seed", JSON.stringify(g));
      sessionStorage.setItem("mockReceipts", "1");
    },
    before,
  );
  for (const path of ["/workflows/board-group", "/template-test.html"]) {
    await page.goto(BASE + path);
    await nodes.first().waitFor();
    await nodes.nth(i).dispatchEvent("click");
    await handles.first().waitFor();
    const version = await page.evaluate("documentVersion()");
    await lock.click();
    await expect(handles).toHaveCount(0);
    await expect(add).toHaveCount(0);
    await expect(panel.locator("button")).toBeDisabled();
    assert.deepEqual(await page.evaluate("documentVersion()"), version);
    await lock.click();
    await handles.first().waitFor();
    console.log("PASS simulated transport", path);
  }
});
