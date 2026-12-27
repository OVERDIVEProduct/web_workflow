import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import http, { createServer as createHttpServer } from "node:http";
import https from "node:https";
import { chain, products, outRows, expectedRows } from "./support/workflow-fixture.js";
import { createBoardRunHandler } from "../../api/src/boardModules/boardRunHandler.js";
import { BoardPersistenceError } from "../../api/src/boardModules/errors.js";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const boardOrigin = "https://board.example.test";

async function startApi(t, fixturePort, formal = false) {
  const reservation = createServer().listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const { port } = reservation.address();
  await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  // Route only the synthetic HTTP node URL to the fixture in the test process.
  const transport = fixturePort ? `
    import http from "node:http";
    import https from "node:https";
    const originalRequest = https.request;
    https.request = (url, options, callback) => {
      if (url.hostname === "httpbin.org" && ["/s86-hold", "/s10-products"].includes(url.pathname)) {
        return http.request(new URL("http://127.0.0.1:${fixturePort}" + (url.pathname === "/s86-hold" ? "/hold" : url.pathname + url.search)), { ...options, lookup: undefined }, callback);
      }
      return originalRequest(url, options, callback);
    };
  ` : "";
  const child = spawn(process.execPath, [
    ...(transport ? ["--import", `data:text/javascript,${encodeURIComponent(transport)}`] : []),
    ...(formal ? ["--import", new URL("./support/s04-schema-fixture.mjs", import.meta.url).href] : []),
    fileURLToPath(new URL("../../api/src/executionServer.js", import.meta.url)),
  ], {
    env: { ...process.env, ...(formal ? { EXECUTION_ALLOWED_ORIGINS: boardOrigin } : {}), NODE_ENV: formal ? "production" : "development", OVERDRIVE_LOCAL_EXECUTION_DEV: "1", OVERDRIVE_ANONYMOUS_DEV: "0", API_PORT: String(port), EXECUTION_BIND_HOST: "127.0.0.1", HTTP_ALLOWED_HOSTS: "127.0.0.1,httpbin.org" },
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
    async request(path, payload, token = sessionKey) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method: payload === undefined ? "GET" : "POST",
        headers: { "content-type": "application/json", ...(formal ? { origin: boardOrigin } : {}), ...(token ? { "x-execution-session": token } : {}) },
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

  for (const type of ["unknownNode", "webhookTrigger", "scheduleTrigger", "discord"]) {
    const unsupported = node("unknown", type);
    const badStep = await request("/api/public/steps", { node: unsupported, inputItems: [input] });
    assert.equal(badStep.status, 400, type);
    const badRun = await request("/api/public/runs", {
      graph: { id: "unsupported", nodes: [allowed[0], unsupported], edges: [] },
      triggerId: "trigger",
      sessionKey,
    });
    assert.equal(badRun.status, 400, type);
    assert.match(badRun.body.error, /不支援此節點類型/);
  }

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


test("S6: HTTP Run history, lookup, cancellation and cache require the correct session and mode", async t => {
  const { request, sessionKey } = await startApi(t);
  const graph = { id: "s6-history", nodes: [node("trigger", "manualTrigger", { initialItems: [{ value: 1 }] }), node("output", "output")], edges: [{id:"edge",source:"trigger",target:"output"}] };
  const body = {graph, triggerId:"trigger", sessionKey};
  const other = randomUUID();
  assert.equal((await request("/api/runs",body,other)).status,400);
  assert.equal((await request("/api/runs",body,null)).status,400);
  const started=await request("/api/runs",body);assert.equal(started.status,202);
  const path=`/api/runs/${started.body.runId}`;const run=await getTerminalRun(request,path);
  assert.ok(run.createdAt);assert.ok(run.finishedAt);assert.equal(run.status,"success");
  assert.equal((await request(path,undefined,other)).status,404);
  assert.equal((await request(path+"/cancel",{},other)).status,404);
  assert.equal((await request(path,undefined,null)).status,404);
  assert.equal((await request(path+"/cancel",{})).body.cancelling,false);
  const history="/api/runs/history?workflowId=s6-history";
  assert.deepEqual((await request(history)).body.runs.map(r=>r.id),[run.id]);
  assert.deepEqual((await request(history,undefined,other)).body.runs,[]);
  assert.equal((await request(history,undefined,null)).status,400);
  assert.deepEqual((await request("/api/runs/history?workflowId=other")).body.runs,[]);
  assert.deepEqual((await request("/api/public/runs/history?workflowId=s6-history")).body.runs,[]);
  const pub=await request("/api/public/runs",body);assert.equal(pub.status,202);
  await getTerminalRun(request,`/api/public/runs/${pub.body.runId}`);
  assert.deepEqual((await request("/api/public/runs/history?workflowId=s6-history")).body.runs.map(r=>r.id),[pub.body.runId]);
  assert.deepEqual((await request(history)).body.runs.map(r=>r.id),[run.id]);
});

// HTTP boundary parity: use a deterministic loopback fixture ONLY in tests. The
// production URL policy remains active; no test calls an external API.
test('S10 all nine nodes through local, public and revision-checked board API', {timeout:15000}, async t=>{
  let requests=0;
  const fixture=createHttpServer((req,res)=>{requests++;assert.equal(req.method,'GET');res.setHeader('content-type','application/json');res.end(JSON.stringify(products(new URL(req.url,'http://localhost').searchParams.get('batch'))));}).listen(0,'127.0.0.1');
  await once(fixture,'listening');t.after(()=>{fixture.close();fixture.closeAllConnections();});
  const fixturePort=fixture.address().port;
  const {request,sessionKey}=await startApi(t,fixturePort);
  const graph=chain();
  for(const base of ['/api','/api/public']){
    const before=requests;const started=await request(`${base}/runs`,{graph,triggerId:'t',sessionKey});assert.equal(started.status,202,JSON.stringify(started.body));
    const run=await getTerminalRun(request,`${base}/runs/${started.body.runId}`);assert.equal(run.status,'success',run.error);assert.deepEqual(outRows(run),expectedRows);assert.equal(new Set(run.nodeRuns.map(n=>n.nodeId)).size,9);
    assert.equal(requests-before,2);
    const partial=await request(`${base}/runs`,{graph,triggerId:'t',targetNodeId:'limit',sessionKey});assert.equal(partial.status,202);const result=await getTerminalRun(request,`${base}/runs/${partial.body.runId}`);assert.equal(result.status,'success',result.error);assert.deepEqual(outRows(result,'limit'),expectedRows);assert.equal(requests-before,2);
    const step=await request(`${base}/steps`,{node:graph.nodes.find(n=>n.id==='limit'),inputItems:expectedRows.map(json=>({json}))});assert.equal(step.status,200);assert.deepEqual(step.body.outputItemsByPort.main.map(i=>i.json),expectedRows.slice(0,1));
    const httpNode=structuredClone(graph.nodes.find(n=>n.id==='h'));httpNode.data.config.method='get';
    const lowercase=await request(`${base}/steps`,{node:httpNode,inputItems:[{json:{batch:'A'}}]});assert.equal(lowercase.status,200);assert.equal(lowercase.body.status,'success',lowercase.body.error);assert.deepEqual(lowercase.body.outputItemsByPort.main[0].json,products('A'));
    if(base==='/api/public'){httpNode.data.config.method='post';assert.equal((await request(`${base}/steps`,{node:httpNode,inputItems:[{json:{batch:'A'}}]})).status,400);}
    const pinned=structuredClone(graph.nodes.find(n=>n.id==='h'));pinned.data.pinnedData={version:1,outputItemsByPort:{main:[{json:{products:[{price:999,active:true}]}}]}};
    const pinBefore=requests;const pinStep=await request(`${base}/steps`,{node:pinned,inputItems:[{json:{batch:'A'}}]});assert.equal(pinStep.status,200);assert.equal(pinStep.body.status,'success',pinStep.body.error);assert.deepEqual(pinStep.body.outputItemsByPort.main[0].json,base==='/api'?pinned.data.pinnedData.outputItemsByPort.main[0].json:products('A'));assert.equal(requests-pinBefore,base==='/api'?0:1);
  }
  // Formal board persistence and account ACL are test doubles, actual HTTP handler and worker.
  const version={boardRevision:10,workflowRevision:5};
  const original=https.request;
  https.request=(url,options,callback)=>url.hostname==='httpbin.org'&&url.pathname==='/s10-products'?http.request(new URL(`http://127.0.0.1:${fixturePort}${url.pathname}${url.search}`),{...options,lookup:undefined},callback):original(url,options,callback);
  t.after(()=>{https.request=original;});
  const acl={getSession:async(_,req)=>req.headers['x-test-actor']==='guest'?{id:null,anonymousGuest:true}:{id:req.headers['x-test-actor']??'owner'},authorizeBoard:async(_,{userId,boardId})=>userId==='owner'&&boardId==='s10-board'};
  const verify=async(id,actor)=>{if(!await actor.authorizeBoard({},id,'workflow:execute'))throw new BoardPersistenceError('BOARD_FORBIDDEN','forbidden',403);};
  const persistence={repository:{transaction:fn=>fn({})},assertWorkflowExecutionAccess:verify,async loadWorkflowExecutionSnapshot(id,actor){await verify(id,actor);return {workflowId:graph.id,graph:structuredClone(graph),...version};}};
  const json=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body));};
  const handler=createBoardRunHandler({mysqlPool:{},boardPersistence:persistence,boardAclAdapter:acl,boardExecutionOrigins:new Set([boardOrigin]),watchBoardDeletion:()=>()=>{},json});
  const server=createHttpServer((req,res)=>{const step=req.url.match(/^\/api\/boards\/([^/]+)\/steps$/);const run=req.url.match(/^\/api\/boards\/([^/]+)\/runs(?:\/([^/]+)(\/cancel)?)?$/);if(step||run)void handler(req,res,step||run,{step:!!step});else json(res,404,{});}).listen(0,'127.0.0.1');
  await once(server,'listening');t.after(()=>{server.close();server.closeAllConnections();});
  const boardUrl=`http://127.0.0.1:${server.address().port}/api/boards/s10-board`;
  const board=async(path,payload,actor='owner')=>{const r=await fetch(boardUrl+path,{method:payload===undefined?'GET':'POST',headers:{origin:boardOrigin,'content-type':'application/json','x-test-actor':actor},...(payload===undefined?{}:{body:JSON.stringify(payload)}),signal:AbortSignal.timeout(5000)});return {status:r.status,body:await r.json()};};
  const noOrigin=await fetch(boardUrl+"/runs",{method:"POST",headers:{"content-type":"application/json"},body:"{}"});
  assert.equal(noOrigin.status,403);
  const unsupportedType=await fetch(boardUrl+"/runs",{
    method:"POST",headers:{origin:boardOrigin,"content-type":"text/plain"},body:JSON.stringify({triggerId:"t",expectedVersion:version}),
  });
  assert.equal(unsupportedType.status,415);
  const before=requests;const started=await board('/runs',{triggerId:'t',expectedVersion:version});assert.equal(started.status,202,JSON.stringify(started.body));
  const run=await getTerminalRun(board,`/runs/${started.body.runId}`);assert.equal(run.status,'success',run.error);assert.deepEqual(outRows(run),expectedRows);assert.deepEqual(run.snapshotVersion,version);assert.equal(requests-before,2);
  const partial=await board('/runs',{triggerId:'t',targetNodeId:'limit',expectedVersion:version});assert.equal(partial.status,202);const result=await getTerminalRun(board,`/runs/${partial.body.runId}`);assert.equal(result.status,'success',result.error);assert.deepEqual(outRows(result,'limit'),expectedRows);assert.equal(requests-before,2);
  const step=await board('/steps',{nodeId:'limit',expectedVersion:version,inputItems:expectedRows.map(json=>({json}))});assert.equal(step.status,200);assert.deepEqual(step.body.outputItemsByPort.main.map(i=>i.json),expectedRows.slice(0,1));
  graph.nodes.find(n=>n.id==='h').data.pinnedData={version:1,outputItemsByPort:{main:[{json:{products:[{price:999,active:true}]}}]}};version.workflowRevision++;
  const pinBefore=requests;const pinnedStep=await board('/steps',{nodeId:'h',expectedVersion:version,inputItems:[{json:{batch:'A'}}]});assert.equal(pinnedStep.status,200);assert.equal(pinnedStep.body.status,'success');assert.deepEqual(pinnedStep.body.outputItemsByPort.main[0].json,{products:[{price:999,active:true}]});assert.equal(requests,pinBefore);
  assert.equal((await board('/runs',{triggerId:'t',expectedVersion:version},'guest')).status,403);assert.equal((await board(`/runs/${started.body.runId}`,undefined,'other')).status,403);assert.equal((await board('/runs',{triggerId:'t',expectedVersion:{...version,workflowRevision:4}})).status,409);
});

test('S13: actual public Step and Run APIs enforce UTF-8 byte budgets', async t => {
  const { request, sessionKey } = await startApi(t);
  const data = { text: '繁體中文🚀' };
  const stepNode = node('t', 'manualTrigger', { initialItems: [data] });
  const step = await request('/api/public/steps', { node: stepNode });
  assert.equal(step.status, 200);
  assert.deepEqual(step.body.outputItemsByPort.main[0].json, data);
  const large = node('t', 'manualTrigger', { initialItems: [{ text: '中'.repeat(45_000) }] });
  for (const [path, payload] of [
    ['/api/public/steps', { node: large }],
    ['/api/public/runs', { graph: { id: 'byte-budget', nodes: [large], edges: [] }, triggerId: 't', sessionKey }],
  ]) {
    assert.ok(JSON.stringify(payload).length < 128_000);
    assert.ok(Buffer.byteLength(JSON.stringify(payload)) > 128_000);
    const reply = await request(path, payload);
    assert.equal(reply.status, 413);
    assert.equal(reply.body.code, 'REQUEST_TOO_LARGE');
  }
  assert.equal((await request('/api/public/steps', { node: stepNode })).status, 200);
});

// S02 intentional change: historical unauthenticated paths may only run in the
// explicit loopback developer harness above, never in the formal service.
test("S02 formal Execution API rejects all old unauthenticated routes even with dev flag", async t => {
  const { request } = await startApi(t, undefined, true);
  for (const path of ["/api/public/steps", "/api/public/runs", "/api/public/runs/history?workflowId=x", "/api/public/runs/abc/cancel"])
    assert.equal((await request(path, {})).status, 410, path);
  for (const path of ["/api/steps", "/api/runs", "/api/runs/history?workflowId=x", "/api/runs/abc/cancel"])
    assert.equal((await request(path, {})).status, 403, path);
  assert.equal((await request("/api/boards/board-unauth/runs", {})).status, 401);
  assert.equal((await request("/api/boards/board-unauth/steps", {})).status, 401);
  assert.equal((await request("/api/boards/board-unauth/runs/history")).status, 401);
});
