import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

async function startApi(t, fixturePort) {
  const reservation = createServer().listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const { port } = reservation.address();
  await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  // Route only the synthetic HTTP node URL to the fixture in the test process.
  const transport = fixturePort ? `
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (url, options) => {
      if (url.hostname === "httpbin.org" && url.pathname === "/s86-hold") {
        return originalFetch("http://127.0.0.1:${fixturePort}/hold", options);
      }
      return originalFetch(url, options);
    };
  ` : "";
  const child = spawn(process.execPath, [
    ...(transport ? ["--import", `data:text/javascript,${encodeURIComponent(transport)}`] : []),
    fileURLToPath(new URL("../../api/src/executionServer.js", import.meta.url)),
  ], {
    env: { ...process.env, API_PORT: String(port), EXECUTION_BIND_HOST: "127.0.0.1", HTTP_ALLOWED_HOSTS: "127.0.0.1,httpbin.org" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(child, "exit");
  const lines = createInterface({ input: child.stdout });
  t.after(async () => {
    lines.close();
    child.kill();
    await exited;
  });
  await Promise.race([
    once(lines, "line"),
    exited.then(([code]) => assert.fail(`Execution API exited before startup (${code})`)),
    delay(5000, undefined, { ref: false }).then(() => assert.fail("Execution API startup timed out")),
  ]);
  const sessionKey = randomUUID();
  return {
    sessionKey,
    async request(path, payload) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method: payload === undefined ? "GET" : "POST",
        headers: { "content-type": "application/json", "x-execution-session": sessionKey },
        body: payload === undefined ? undefined : JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      });
      return { status: response.status, body: await response.json() };
    },
  };
}

const node = (id, type, config = {}) => ({ id, type, data: { config } });
const split = node("split", "splitOut", { fieldPath: "nested.values", includeOtherFields: true });
const input = { json: { group: "a", nested: { values: [4, 7] } } };
const expected = [4, 7].map(value => ({ group: "a", nested: { values: value } }));

async function getTerminalRun(request, path) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = await request(path);
    assert.equal(result.status, 200);
    if (!["queued", "running"].includes(result.body.status)) return result.body;
    await delay(20);
  }
  assert.fail("Execution did not reach a terminal state");
}

test("local and public APIs execute Split Out steps and workflows with equivalent data and lineage", async t => {
  const { request, sessionKey } = await startApi(t);
  const graph = {
    id: "split-out-api-regression",
    nodes: [node("trigger", "manualTrigger", { initialItems: [input.json] }), split, node("output", "output")],
    edges: [
      { id: "start", source: "trigger", target: "split" },
      { id: "finish", source: "split", target: "output" },
    ],
  };
  for (const base of ["/api", "/api/public"]) {
    const step = await request(`${base}/steps`, { node: split, inputItems: [input] });
    assert.equal(step.status, 200, base);
    assert.equal(step.body.status, "success");
    assert.deepEqual(step.body.outputItemsByPort.main.map(item => item.json), expected);

    const runPath = `${base}/runs`;
    const started = await request(runPath, { graph, triggerId: "trigger", sessionKey });
    assert.equal(started.status, 202, base);
    const run = await getTerminalRun(request, `${runPath}/${started.body.runId}`);
    assert.equal(run.status, "success");
    const [trigger, splitRun, output] = run.nodeRuns;
    const rows = splitRun.outputItemsByPort.main;
    assert.deepEqual(rows.map(item => item.json), expected);
    assert.equal(new Set(rows.map(item => item.itemId)).size, 2);
    for (const item of rows) {
      assert.equal(item.lineage[0].nodeRunId, trigger.id);
      assert.equal(item.lineage[0].itemId, trigger.outputItemsByPort.main[0].itemId);
    }
    assert.deepEqual(output.inputItems, rows);

    const finishedPath = `${runPath}/${started.body.runId}`;
    const lateCancel = await request(`${finishedPath}/cancel`, {});
    assert.equal(lateCancel.status, 202);
    const afterCancel = await request(finishedPath);
    assert.equal(afterCancel.status, 200);
    assert.equal(afterCancel.body.status, "success");
  }
});

test("public API retains the eight other executable types and rejects unsupported nodes and unsafe requests", async t => {
  const { request, sessionKey } = await startApi(t);
  const allowed = [
    node("trigger", "manualTrigger"),
    node("filter", "filter", { field: "value", operator: "eq", value: 1 }),
    node("if", "if", { field: "value", operator: "eq", value: 1 }),
    node("set", "set", { fields: [{ name: "added", value: 1 }] }),
    node("sort", "sort", { fields: [{ field: "value", direction: "asc" }] }),
    node("limit", "limit", { count: 1, position: "first" }),
    node("output", "output"),
  ];
  for (const entry of allowed) {
    const result = await request("/api/public/steps", { node: entry, inputItems: [{ json: { value: 1 } }] });
    assert.equal(result.status, 200, entry.type);
    assert.equal(result.body.status, "success", entry.type);
  }

  const unsupported = node("unknown", "unknownNode");
  const badStep = await request("/api/public/steps", { node: unsupported, inputItems: [input] });
  assert.equal(badStep.status, 400);
  const badRun = await request("/api/public/runs", {
    graph: { id: "unsupported", nodes: [allowed[0], unsupported], edges: [] },
    triggerId: "trigger",
    sessionKey,
  });
  assert.equal(badRun.status, 400);
  assert.match(badRun.body.error, /不支援此節點類型/);

  const invalidSplit = await request("/api/public/steps", {
    node: node("split", "splitOut", { fieldPath: "nested.__proto__.values" }),
    inputItems: [input],
  });
  assert.equal(invalidSplit.status, 200);
  assert.equal(invalidSplit.body.status, "failed");
  assert.match(invalidSplit.body.error, /欄位路徑無效/);

  const privateRequest = node("http", "httpRequest", { method: "GET", url: "http://127.0.0.1/" });
  for (const base of ["/api", "/api/public"]) {
    const blocked = await request(`${base}/steps`, { node: privateRequest, inputItems: [input] });
    assert.equal(blocked.status, 200);
    assert.equal(blocked.body.status, "failed");
    assert.match(blocked.body.error, /Blocked non-public HTTP destination/);
  }
  privateRequest.data.config.method = "POST";
  const write = await request("/api/public/steps", { node: privateRequest, inputItems: [input] });
  assert.equal(write.status, 400);
});

test("local cancel API aborts an active HTTP socket and records a cancelled workflow", { timeout: 15000 }, async t => {
  const fixture = createHttpServer().listen(0, "127.0.0.1");
  await once(fixture, "listening");
  t.after(() => {
    fixture.close();
    fixture.closeAllConnections();
  });
  const { request, sessionKey } = await startApi(t, fixture.address().port);
  const graph = {
    id: "active-cancel-api",
    nodes: [
      node("trigger", "manualTrigger"),
      node("http", "httpRequest", { method: "GET", url: "https://httpbin.org/s86-hold", timeout: 10000 }),
      node("output", "output"),
    ],
    edges: [
      { id: "start", source: "trigger", target: "http" },
      { id: "finish", source: "http", target: "output" },
    ],
  };
  for (let attempt = 0; attempt < 5; attempt++) {
    const arrived = new Promise(resolve => {
      fixture.once("request", (_, res) => resolve({ closed: once(res, "close") }));
    });
    const started = await request("/api/runs", { graph, triggerId: "trigger", sessionKey });
    assert.equal(started.status, 202);
    const path = `/api/runs/${started.body.runId}`;
    const { closed } = await arrived;
    const active = await request(path);
    assert.equal(active.body.status, "running");
    assert.equal(active.body.nodeRuns.at(-1).status, "running");
    assert.equal((await request(`${path}/cancel`, {})).status, 202);
    const result = await getTerminalRun(request, path);
    await closed;
    assert.equal(result.status, "cancelled");
    assert.deepEqual(result.nodeRuns.map(run => run.nodeId), ["trigger", "http"]);
  }
});
