import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";
import { runNodeStep } from "../../../worker/src/engine.js";

const server = await createServer({
  root: fileURLToPath(new URL("../../", import.meta.url)), envDir: false,
  server: { host: "127.0.0.1", port: 0, hmr: false },
});
let browser;
try {
  await server.listen();
  const base = server.resolvedUrls.local[0];
  const html = await server.transformIndexHtml("/http-query.html", `
    <div id="root"></div>
    <script type="module">
      import { createElement } from 'react';
      import { createRoot } from 'react-dom/client';
      import Editor from '/src/features/workflow/nodes/httpRequest/HttpRequestEditor.tsx';
      createRoot(document.getElementById('root')).render(createElement(Editor, {
        workflowId: 'query-test', nodeId: 'http', initialConfig: window.fixtureConfig
      }));
    </script>`);
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const config = {
    method: "GET", url: "https://httpbin.org/anything?tag=original&keep=a%2Bb", headers: [],
    query: [
      { name: "tag", value: "red" },
      { name: "tag", value: "hidden", enabled: false },
      { name: "tag", value: "{{$json.color}}", valueMode: "expression" },
      { name: "tag", value: "{{$json.color}}", valueMode: "fixed" },
      { name: "empty", value: "" }, { name: "test", value: "&中文+" },
    ].map((row, index) => ({ id: String(index), enabled: true, ...row })),
  };
  const json = { color: "blue" };
  for (const linked of [false, true]) {
    // A single step has no verified upstream context. It must not guess a value.
    if (linked) config.query[2].value = '{{$node["source"].item.json.color}}';
    const workerUrls = [], browserUrls = [], errors = [];
    const result = await runNodeStep({ id: "http", type: "httpRequest", data: { config } }, [{ json }], {
      fetchImpl: async url => { workerUrls.push(url.href); return Response.json({ ok: true }); },
    });
    const page = await browser.newPage();
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(value => { window.fixtureConfig = value; }, config);
    await page.route("**/*", async route => {
      const url = route.request().url();
      if (url === base + "http-query.html") return route.fulfill({ contentType: "text/html", body: html });
      if (url.startsWith(base)) return route.continue();
      browserUrls.push(url);
      return route.fulfill({ json: { ok: true }, headers: { "Access-Control-Allow-Origin": "*" } });
    });
    await page.goto(base + "http-query.html");
    await page.locator(".input-panel textarea").fill(JSON.stringify(json));
    await page.getByRole("button", { name: "Execute step" }).click();
    if (linked) {
      assert.match(result.error, /No related item for node: source/);
      await page.locator(".error-banner").filter({ hasText: "No related item for node: source" }).waitFor();
      assert.deepEqual(workerUrls, []);
    } else {
      assert.equal(result.status, "success", result.error);
      await page.locator(".stats .ok").waitFor();
      assert.equal(workerUrls.length, 1);
      assert.deepEqual(new URL(workerUrls[0]).searchParams.getAll("tag"), ["original", "red", "blue", "{{$json.color}}"]);
    }
    assert.deepEqual(browserUrls, workerUrls);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("PASS HTTP query order, modes, single-step context and browser/Worker URL parity");
} finally {
  await browser?.close();
  await server.close();
}
