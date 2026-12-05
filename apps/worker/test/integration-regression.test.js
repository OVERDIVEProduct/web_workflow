import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { runWorkflow, runNodeStep } from "../src/engine.js";

const n = (id, type, config = {}) => ({
  id,
  type,
  data: { label: id, config },
});
const edge = (id, source, target, sourceHandle = "main") => ({
  id,
  source,
  target,
  sourceHandle,
});
const graph = (config) => ({
  id: "regression",
  nodes: [
    n("t", "manualTrigger"),
    n("h", "httpRequest", { url: "https://httpbin.org/data", ...config }),
    n("f", "filter", {
      conditions: [{ field: "price", operator: "gt", value: 200 }],
    }),
    n("o", "output"),
  ],
  edges: [edge("e1", "t", "h"), edge("e2", "h", "f"), edge("e3", "f", "o")],
});

async function withServer(t, handler) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const port = server.address().port;
  return (url, options) =>
    fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, options);
}

test("real HTTP response reaches Split Out with lineage, while pinned execution skips the transport", async (t) => {
  let requests = 0;
  const transport = await withServer(t, (req, res) => {
    assert.equal(req.method, "GET");
    requests++;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify([{ group: "live", values: [4, 7] }, { group: "other", values: [9] }]));
  });
  const workflow = graph({ responseFormat: "json" });
  workflow.nodes[2] = n("f", "splitOut", { fieldPath: "values" });
  workflow.nodes[1].data.pinnedData = {
    version: 1,
    outputItemsByPort: { main: [{ json: { group: "pinned", values: [12] } }] },
  };

  const live = await runWorkflow(workflow, { triggerId: "t", fetchImpl: transport });
  assert.equal(live.status, "success");
  const [trigger, http, split, output] = live.nodeRuns;
  assert.equal(http.httpResponses[0].statusCode, 200);
  const httpRows = http.outputItemsByPort.main;
  assert.equal(httpRows.length, 2);
  for (const row of httpRows) {
    assert.equal(row.lineage[0].itemId, trigger.outputItemsByPort.main[0].itemId);
  }
  assert.deepEqual(split.inputItems, httpRows);
  const rows = split.outputItemsByPort.main;
  assert.deepEqual(rows.map(row => row.json.values), [4, 7, 9]);
  assert.deepEqual(rows.map(row => row.lineage[0].itemId), [httpRows[0].itemId, httpRows[0].itemId, httpRows[1].itemId]);
  assert.deepEqual(output.inputItems, rows);

  const pinned = await runWorkflow(workflow, { triggerId: "t", fetchImpl: transport, usePinnedData: true });
  assert.equal(pinned.status, "success");
  assert.deepEqual(pinned.nodeRuns.at(-1).inputItems.map(row => row.json.values), [12]);
  assert.equal(requests, 1);
});

test("active HTTP cancellation, ordinary HTTP failure, timeout and late cancellation have distinct outcomes", { timeout: 15000 }, async (t) => {
  const requests = [];
  const transport = await withServer(t, (req, res) => {
    if (req.url === "/failure") {
      res.writeHead(503);
      res.end();
      return;
    }
    if (req.url === "/complete") {
      res.setHeader("content-type", "application/json");
      res.end('[{"price":300}]');
      return;
    }
    requests.shift()(once(res, "close"));
  });
  const execute = (path, signal, timeout = 5000) => runWorkflow(
    graph({ url: `https://httpbin.org${path}`, timeout }),
    { triggerId: "t", fetchImpl: transport, signal },
  );

  for (let attempt = 0; attempt < 5; attempt++) {
    const controller = new AbortController();
    const reached = new Promise(resolve => requests.push((closed) => resolve({ closed })));
    const pending = execute("/hold", controller.signal);
    const { closed } = await reached;
    controller.abort();
    const result = await pending;
    await closed;
    assert.equal(result.status, "cancelled");
    assert.deepEqual(result.nodeRuns.map(run => run.nodeId), ["t", "h"]);
  }

  const failure = await execute("/failure");
  assert.equal(failure.status, "failed");
  assert.match(failure.error, /503/);

  const reached = new Promise(resolve => requests.push((closed) => resolve({ closed })));
  const pending = execute("/hold", undefined, 1000);
  const { closed } = await reached;
  const timeout = await pending;
  await closed;
  assert.equal(timeout.status, "failed");
  assert.match(timeout.error, /timed out/);

  const late = new AbortController();
  const completed = await execute("/complete", late.signal);
  late.abort();
  assert.equal(completed.status, "success");
  assert.equal(completed.nodeRuns.at(-1).nodeId, "o");
});

test("real HTTP transport -> JSON array -> Filter -> Output, checks every handoff", async (t) => {
  const transport = await withServer(t, (req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify([
        { name: "A", price: 300 },
        { name: "B", price: 100 },
      ]),
    );
  });
  const result = await runWorkflow(graph(), {
    triggerId: "t",
    fetchImpl: transport,
  });
  assert.equal(result.status, "success");
  assert.deepEqual(
    result.nodeRuns.map((x) => x.nodeId),
    ["t", "h", "f", "o"],
  );
  assert.equal(result.nodeRuns[1].outputItemsByPort.main.length, 2);
  assert.deepEqual(
    result.nodeRuns[2].inputItems,
    result.nodeRuns[1].outputItemsByPort.main,
  );
  assert.deepEqual(
    result.nodeRuns[2].outputItemsByPort.main.map((i) => i.json.name),
    ["A"],
  );
  assert.deepEqual(
    result.nodeRuns[3].inputItems.map((i) => i.json.name),
    ["A"],
  );
});

test("default Filter field value with API rows having only price returns zero, not network failure", async (t) => {
  const transport = await withServer(t, (_, res) => {
    res.setHeader("content-type", "application/json");
    res.end('[{"price":300},{"price":100}]');
  });
  const g = graph();
  g.nodes[2].data.config = {
    conditions: [{ field: "value", operator: "notEmpty", value: "" }],
  };
  const result = await runWorkflow(g, { triggerId: "t", fetchImpl: transport });
  assert.equal(result.status, "success");
  assert.deepEqual(
    result.nodeRuns.map((x) => x.nodeId),
    ["t", "h", "f"],
  );
  assert.equal(result.nodeRuns[1].outputItemsByPort.main.length, 2);
  assert.equal(result.nodeRuns[2].outputItemsByPort.main.length, 0);
});

test("Filter accepts plain, $json and braced expression field paths", async () => {
  const inputs = [{ json: { price: 300 } }, { json: { price: 100 } }];
  for (const path of ["price", "$json.price", "{{$json.price}}"]) {
    const r = await runNodeStep(
      n("f", "filter", {
        conditions: [{ field: path, operator: "gt", value: 200 }],
      }),
      inputs,
    );
    assert.equal(r.status, "success", path);
    assert.deepEqual(
      r.outputItemsByPort.main.map((x) => x.json.price),
      [300],
      path,
    );
  }
});

test("20 consecutive real HTTP -> Filter workflow runs are independent", async (t) => {
  let calls = 0;
  const transport = await withServer(t, (_, res) => {
    calls++;
    res.writeHead(200, { "content-type": "application/json" });
    res.end('[{"name":"A","price":300},{"name":"B","price":100}]');
  });
  const ids = new Set();
  for (let i = 0; i < 20; i++) {
    const run = await runWorkflow(graph(), {
      triggerId: "t",
      fetchImpl: transport,
    });
    assert.equal(run.status, "success", `run ${i}`);
    assert.equal(run.nodeRuns.length, 4);
    assert.deepEqual(
      run.nodeRuns[3].inputItems.map((x) => x.json.name),
      ["A"],
    );
    ids.add(run.id);
  }
  assert.equal(ids.size, 20);
  assert.equal(calls, 20);
});

test("HTTP per-input failures identify which item failed, and do not output misleading success", async (t) => {
  let count = 0;
  const transport = await withServer(t, (_, res) => {
    count++;
    res.writeHead(count === 2 ? 503 : 200, {
      "content-type": "application/json",
    });
    res.end(count === 2 ? '{"error":"unavailable"}' : '{"ok":true}');
  });
  const r = await runNodeStep(
    n("h", "httpRequest", { url: "https://httpbin.org/test" }),
    [{ json: { id: 1 } }, { json: { id: 2 } }],
    { fetchImpl: transport },
  );
  assert.equal(r.status, "failed");
  assert.equal(count, 2);
  assert.match(r.error, /item 2\/2.*HTTP 503/);
  assert.deepEqual(r.outputItemsByPort, {});
  assert.equal(r.httpResponses.length, 2);
});

test("IF branches and diamond do not merge inputs", async () => {
  const g = {
    id: "diamond",
    nodes: [
      n("t", "manualTrigger", {
        initialItems: [{ price: 300 }, { price: 100 }],
      }),
      n("i", "if", {
        conditions: [{ field: "price", operator: "gt", value: 200 }],
      }),
      n("s", "set", { fields: [{ name: "source", value: "branch" }] }),
      n("o", "output"),
    ],
    edges: [
      edge("a", "t", "i"),
      edge("b", "i", "s", "true"),
      edge("c", "i", "s", "false"),
      edge("d", "s", "o"),
    ],
  };
  const r = await runWorkflow(g, { triggerId: "t" });
  assert.equal(r.status, "success");
  assert.deepEqual(
    r.nodeRuns.filter((x) => x.nodeId === "s").map((x) => x.inputItems.length),
    [1, 1],
  );
  assert.equal(r.nodeRuns.filter((x) => x.nodeId === "o").length, 2);
});
