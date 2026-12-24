import test from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { EventEmitter } from "node:events";
import { executeHttpRequest } from "../src/nodes/httpRequest/execute.js";
import { publicHttpFetch } from "../src/publicHttp.js";
import { runWorkflow } from "../src/engine.js";

const url = "https://httpbin.org/anything";
const call = (config, fetchImpl, report) => executeHttpRequest(
  { url, ...config }, [{ json: { tag: "blue" } }], "run", new AbortController().signal,
  fetchImpl, report, true, 10,
);

test("HTTP query keeps the URL, duplicates, order, modes and related inputs without changing headers", async () => {
  const requested = [];
  const result = await runWorkflow({
    id: "repeated-http-query",
    nodes: [
      { id: "start", type: "manualTrigger", data: { config: { initialItems: [{ tag: "blue" }] } } },
      { id: "http", type: "httpRequest", data: { config: {
        url: url + "?tag=initial&space=a%20b",
        query: [
          { name: "tag", value: "red" },
          { name: "tag", value: "ignore", enabled: false },
          { name: "tag", value: '{{$node["start"].item.json.tag}}', valueMode: "expression" },
          { name: "empty", value: "" },
          { name: "special", value: "a+b&c=#中文" },
          { name: "literal", value: "{{$json.tag}}", valueMode: "fixed" },
          { name: "tag", value: "{{$json.tag}}", valueMode: "expression" },
        ],
        headers: [{ name: "X-Tag", value: "red" }, { name: "X-Tag", value: "blue" }],
      } } },
    ],
    edges: [{ id: "link", source: "start", target: "http", sourceHandle: "main" }],
  }, {
    triggerId: "start", allowAnyHost: true,
    fetchImpl: async (target, init) => {
      requested.push({ query: [...target.searchParams], headers: init.headers });
      return Response.json({ ok: true });
    },
  });
  assert.equal(result.status, "success", result.error);
  assert.deepEqual(requested, [{
    query: [
      ["tag", "initial"], ["space", "a b"], ["tag", "red"], ["tag", "blue"],
      ["empty", ""], ["special", "a+b&c=#中文"], ["literal", "{{$json.tag}}"], ["tag", "blue"],
    ],
    headers: { "X-Tag": "blue" },
  }]);
});

test("legacy HTTP query and header objects still resolve expressions", async () => {
  await call({ query: { tag: "{{$json.tag}}", count: 0 }, headers: { "X-Tag": "{{$json.tag}}" } }, async (target, init) => {
    assert.equal(target.search, "?tag=blue&count=0");
    assert.equal(init.headers["X-Tag"], "blue");
    return Response.json({});
  });
});

test("HEAD ignores representation length, does not read a body, retains metadata and status errors", async () => {
  const reports = [];
  const head = (status, statusText, length) => call({ method: "HEAD" }, async (_, init) => {
    assert.equal(init.method, "HEAD");
    assert.equal(init.redirect, "manual");
    const headers = new Headers({ "content-type": "application/json" });
    if (length !== undefined) headers.set("content-length", String(length));
    return {
      ok: status === 200, status, statusText, headers,
      get body() { assert.fail("HEAD body accessed"); },
      text() { assert.fail("HEAD text accessed"); },
    };
  }, report => reports.push(report));
  for (const length of [6291456, 20, undefined]) {
    assert.deepEqual(await head(200, "OK", length), { main: [] });
    const report = reports.at(-1);
    assert.ok(Number.isFinite(report.durationMs) && report.durationMs >= 0);
    assert.deepEqual(report, {
      statusCode: 200, statusText: "OK", method: "HEAD", durationMs: report.durationMs,
      responseBytes: 0, contentType: "application/json",
    });
  }
  await assert.rejects(head(404, "Not Found", 6291456), /HTTP 404 Not Found/);
  assert.equal(reports.at(-1).statusCode, 404);
  await assert.rejects(head(302, "Found", 6291456), /redirect disallowed/);
});

test("public HEAD transport drains the empty response without decoding a compressed representation", async t => {
  let drained = false;
  t.mock.method(https, "request", (_, init, handle) => Object.assign(new EventEmitter(), {
    end() {
      handle({
        statusCode: 200, statusMessage: "OK", headers: { "content-encoding": "gzip" },
        pipe() { assert.fail("HEAD must not create a decoder"); },
        resume() { drained = true; },
      });
    },
  }));
  const response = await publicHttpFetch(new URL(url), { method: "HEAD" });
  assert.equal(response.body, null);
  assert.ok(drained);
});

test("GET and POST retain the 5 MiB limit for declared and streamed bodies", async () => {
  for (const method of ["GET", "POST"]) {
    await assert.rejects(call({ method }, async () => new Response(null, {
      headers: { "content-length": "6291456" },
    })), /HTTP response exceeds 5 MB/);
    let cancelled = false;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(5 * 1024 * 1024));
        controller.enqueue(new Uint8Array(1));
      },
      cancel() { cancelled = true; },
    });
    await assert.rejects(call({ method }, async () => new Response(stream)), /HTTP response exceeds 5 MB/);
    assert.ok(cancelled);
  }
});
