import assert from "node:assert/strict";
import { expect } from "playwright/test";
import { runBoardTest, LIVE as BASE, db } from "./board-lock-support.mjs";

runBoardTest("board-lock-execute", async (browser) => {
  const seed = db("seed-run");
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  await ctx.addCookies([
    { url: BASE, name: "overdrive_account_session", value: seed.b.token },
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
  page.setDefaultTimeout(20000);
  page.on("dialog", async (d) =>
    d.message().includes("另存") ? await d.accept() : await d.dismiss(),
  );
  page.on("response", async (r) =>
    r.status() >= 400 ? console.log(r.status(), r.url().slice(0, 100)) : null,
  );
  const board = seed.id;
  await page.goto(BASE + "/workflows/" + board);
  await page.locator(".editor-durability-status[data-saved=true]").waitFor();
  const lock = page.locator("[data-board-lock]");
  const saved = db("snapshot", board);
  assert(!saved.comments.length);
  assert.deepEqual(saved.graph.nodes.map((n) => n.type).sort(), [
    "manualTrigger",
    "output",
  ]);
  assert(!JSON.stringify(saved).includes("isBoardLocked"));
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  const [response] = await Promise.all([
    page.waitForResponse("**/boards/" + board + "/runs"),
    page.getByText("Execute Workflow", { exact: true }).click(),
  ]);
  assert(response.ok(), JSON.stringify((await response.text()).slice(0, 200)));
  const run = (await response.json()).runId;
  await page.waitForTimeout(1800);
  const url = BASE + "/api/boards/" + board + "/runs/";
  const result = await (await ctx.request.get(url + run)).json();
  assert.deepEqual(result.status, "success", JSON.stringify(result.error));
  assert(
    (await (await ctx.request.get(url + "history")).json()).runs.some(
      (item) => item.id === run,
    ),
  );
  assert.deepEqual(saved, db("snapshot", board));
  const exportBoard = await ctx.request.get(
    BASE + "/backend/api/boards/" + board + "/export",
  );
  assert(
    exportBoard.ok() && !(await exportBoard.text()).includes("isBoardLocked"),
  );
  assert(
    saved.graph.nodes.every(
      (n) => !("draggable" in n) && !("connectable" in n),
    ),
  );
  console.log(
    "PASS locked owner workflow, history, export and unchanged MySQL graph",
  );
});
