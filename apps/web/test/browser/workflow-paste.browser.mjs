import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "playwright/test";
import { createServer } from "vite";
import { runWorkflow } from "../../../worker/src/engine.js";
import { localBoards } from "./board-lock-local.mjs";

const ref = id => `{{$node["${id}"].item.json.value}}`;
const node = (id, type, x, config = {}) => ({
  id, type, position: { x, y: 220 }, data: { label: id, config },
});
const edge = (source, target) => ({ id: source + target, source, target, sourceHandle: "main" });
const a = node("A", "set", 350, { fields: [{ name: "value", value: "from A", valueMode: "fixed" }] });
const b = node("B", "set", 640, { keepOtherFields: false, fields: [
  { name: "internal", value: ref("A"), valueMode: "expression" },
  { name: "external", value: ref("trigger"), valueMode: "expression" },
  { name: "literal", value: ref("A"), valueMode: "fixed" },
] });
const server = await createServer({
  root: fileURLToPath(new URL("../../", import.meta.url)),
  plugins: [localBoards], envDir: false,
  server: { host: "127.0.0.1", port: 0, hmr: false },
});
let browser;
try {
  await server.listen();
  const base = server.resolvedUrls.local[0];
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const url = route.request().url();
    return url.startsWith(base) && !/^\/(api|backend|collab)\//.test(new URL(url).pathname)
      ? route.continue() : route.abort();
  });
  await page.routeWebSocket("**/*", ws => ws.close());
  await page.goto(base + "workflows/demo");
  const nodes = page.locator(".react-flow__node");
  const item = id => page.locator(`.react-flow__node[data-id="${id}"]`);
  const key = async shortcut => {
    await page.locator("[data-board-lock]").focus();
    await page.keyboard.press(shortcut);
  };
  async function open(id, nodesToLoad, edges) {
    await page.evaluate(async graph => {
      const { createLocalBoard } = await import("/src/features/workflow/boards.ts");
      await createLocalBoard({ id: graph.id, name: graph.id, storage: "local", owner: "self", createdAt: 1 }, graph);
    }, { id, nodes: nodesToLoad, edges });
    await page.goto(base + "workflows/" + id);
    await expect(nodes).toHaveCount(nodesToLoad.length);
  }
  async function saved(count) {
    await expect(nodes).toHaveCount(count);
    await key("Control+s");
    const read = () => page.evaluate(async () =>
      (await import("/src/features/workflow/localBoardStore.ts")).readLocalDocument(location.pathname.split("/").at(-1)));
    await expect.poll(async () => (await read()).nodes.length).toBe(count);
    return read();
  }
  async function select(...ids) {
    await key("Escape");
    for (const id of ids) await item(id).click({ modifiers: ["Control"], position: { x: 20, y: 20 } });
    await expect(page.locator(".react-flow__node.selected")).toHaveCount(ids.length);
  }
  async function connect(from, to) {
    const source = await item(from).locator(".react-flow__handle.source").first().boundingBox();
    const target = await item(to).locator(".react-flow__handle.target").first().boundingBox();
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 });
    await page.mouse.up();
  }
  function checkBatch(graph, start) {
    const [copyB, copyA] = graph.nodes.slice(start);
    const values = copyB.data.config.fields.map(field => field.value);
    assert.deepEqual(values, [ref(copyA.id), ref("trigger"), ref("A")]);
    assert.ok(graph.edges.some(e => e.source === copyA.id && e.target === copyB.id));
    assert.deepEqual(graph.nodes.find(n => n.id === "B").data.config, b.data.config);
    return [copyA.id, copyB.id];
  }

  // B precedes its dependency A in the document. Both must use the same fresh ID map.
  await open("local-paste", [
    node("trigger", "manualTrigger", 60, { initialItems: [{ value: "original trigger" }] }),
    node("out", "output", 930), b, a,
  ], [edge("trigger", "A"), edge("A", "B"), edge("B", "out")]);
  await select("B");
  await key("Control+c");
  await key("Control+v");
  assert.deepEqual((await saved(5)).nodes.at(-1).data.config, b.data.config);
  await key("Control+z");
  await expect(nodes).toHaveCount(4);
  await select("A", "B");
  await key("Control+c");
  await key("Control+v");
  checkBatch(await saved(6), 4);
  await key("Control+z");
  await saved(4);
  await select("B", "A");
  await key("Control+c");
  await key("Control+v");
  const first = checkBatch(await saved(6), 4);
  await key("Control+z");
  await expect(nodes).toHaveCount(4);
  await key("Control+y");
  assert.deepEqual(checkBatch(await saved(6), 4), first);
  await key("Control+v");
  const twice = await saved(8);
  assert.deepEqual(checkBatch(twice, 4), first);
  const second = checkBatch(twice, 6);
  assert.equal(new Set([...first, ...second]).size, 4);
  await key("Delete");
  await expect(nodes).toHaveCount(6);
  await select("A", "B");
  await key("Delete");
  await expect(nodes).toHaveCount(4);
  await connect("trigger", first[0]);
  await connect(first[1], "out");
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);
  const graph = await saved(4);
  assert.ok(graph.nodes.every(n => !["A", "B"].includes(n.id)));
  const run = await runWorkflow(graph, { triggerId: "trigger" });
  assert.equal(run.status, "success");
  assert.deepEqual(run.nodeRuns.find(n => n.nodeId === "out").inputItems[0].json, {
    internal: "from A", external: "original trigger", literal: ref("A"),
  });

  const condition = {
    conditionVersion: 2, combine: "and", typeValidation: "strict", ignoreCase: false,
    conditions: [{
      type: "string", operator: "eq",
      left: { kind: "expression", value: ref("A") }, right: { kind: "literal", value: ref("A") },
    }],
  };
  await open("local-paste-kinds", [
    a, node("http", "httpRequest", 640, { url: "https://example.test/" + ref("A"), urlMode: "expression",
      query: [{ name: "q", value: ref("A"), valueMode: "expression" }],
      headers: [{ name: "x", value: ref("A"), valueMode: "fixed" }] }),
    node("if", "if", 930, condition), node("filter", "filter", 1220, condition),
  ], []);
  await select("A", "http", "if", "filter");
  await key("Control+c");
  await key("Control+v");
  const [copyA, http, ...conditions] = (await saved(8)).nodes.slice(4);
  assert.equal(http.data.config.url, "https://example.test/" + ref(copyA.id));
  assert.equal(http.data.config.query[0].value, ref(copyA.id));
  assert.equal(http.data.config.headers[0].value, ref("A"));
  for (const copy of conditions) {
    const row = copy.data.config.conditions[0];
    assert.equal(row.left.value, ref(copyA.id));
    assert.equal(row.right.value, ref("A"));
  }
  const unnamed = node("unnamed", "set", 350);
  unnamed.data.label = "";
  await open("local-paste-empty-label", [unnamed], []);
  await select("unnamed");
  await key("Control+c");
  await key("Control+v");
  const copiedEmpty = await saved(2);
  assert.deepEqual(copiedEmpty.nodes.map(n => n.data.label), ["", ""]);
  await page.reload();
  await expect(nodes).toHaveCount(2);
  const reloadedEmpty = await saved(2);
  assert.deepEqual(reloadedEmpty.nodes.map(n => n.data.label), ["", ""]);
  assert.deepEqual(errors, []);
  console.log("PASS workflow paste: batch references, fixed/external values, history, reconnect, execute, HTTP, IF and Filter");
} finally {
  await browser?.close();
  await server.close();
}
