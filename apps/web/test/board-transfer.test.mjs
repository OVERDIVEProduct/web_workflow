import test from "node:test";
import assert from "node:assert/strict";
import { exportBoardJson, parseBoardJson, remapImportedGraph } from "../src/features/workflow/api/boardTransfer.ts";
import { BoardTransferError, transferFailure } from "../src/features/workflow/api/boardTransferFeedback.ts";
import { t as translate } from "../src/features/preferences/translations.ts";
const graph = {
  nodes: [
    { id: "canvas-1", type: "stickyNote", position: { x: 10, y: 20 }, data: { label: "便條", config: { shape: "rectangle" } } },
    { id: "node-1", type: "manualTrigger", position: { x: 80, y: 20 }, data: { label: "啟動", config: {} } },
    { id: "node-2", type: "httpRequest", position: { x: 180, y: 20 }, data: { label: "HTTP", config: { url: "https://dummyjson.com/products" }, pinnedData: { json: [{ token: "private" }] } } },
  ],
  edges: [
    { id: "edge-workflow", source: "node-1", target: "node-2", sourceHandle: "out", targetHandle: "in" },
    { id: "edge-cross", source: "canvas-1", target: "node-1", type: "overdrive", data: { label: "關聯" } },
  ],
  groups: [{ id: "group-1", name: "測試群組", nodeIds: ["node-1", "node-2"], edgeIds: ["edge-workflow"] }],
};
test("S23 validation errors have safe Chinese and English messages without file values", () => {
  const base = exportBoardJson({boardName:'test',graph:{nodes:[],edges:[],groups:[]}});
  const cases = [
    ['{','transferInvalidJson'],
    [JSON.stringify({...base, format:'other'}),'transferInvalidFormat'],
    [JSON.stringify({...base, schemaVersion:99}),'transferUnsupportedVersion'],
    [JSON.stringify({...base, modules:{...base.modules, privateToken:{version:1,data:'do-not-display'}}}),'transferUnsupportedModule'],
    [JSON.stringify({...base, password:'do-not-display'}),'transferInvalidDocument'],
  ];
  for(const [text,key] of cases){
    assert.throws(()=>parseBoardJson(text), error=>{
      assert.ok(error instanceof BoardTransferError);
      assert.equal(error.key,key);
      for(const lang of ['zh-TW','en']){
        const message=translate(lang,error.key);
        assert.ok(!message.includes('do-not-display') && !message.includes('privateToken'));
        if(lang==='en')assert.doesNotMatch(message,/[\u4e00-\u9fff]/);
      }
      return true;
    });
  }
  assert.equal(transferFailure(new Error('SQL private stack'), 'transferFileReadFailed').key,'transferFileReadFailed');
});
test("V4.2 export and parse preserve module data, groups, connections and cross-module references", () => {
  const out = exportBoardJson({ boardName: "測試白板", graph });
  assert.equal(out.format, "overdrive.board");
  assert.equal(out.modules.canvas.version, 1);
  assert.equal(out.modules.workflow.version, 1);
  assert.equal(out.modules.canvas.data.objects.length, 1);
  assert.equal(out.modules.workflow.data.nodes.length, 2);
  assert.equal(out.modules.workflow.data.nodes[1].data.pinnedData, undefined);
  const parsed = parseBoardJson(JSON.stringify(out));
  const expected = structuredClone(graph); delete expected.nodes[2].data.pinnedData; expected.edges.sort((a, b) => a.id.localeCompare(b.id)); parsed.graph.edges.sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(parsed.graph, expected);
  assert.equal(parsed.references[0].edgeId, "edge-cross");
});
test("Pin Data is opt-in and omitted by default", () => {
  const out = exportBoardJson({ boardName: "pins", graph, includePinnedData: true });
  assert.deepEqual(parseBoardJson(JSON.stringify(out)).graph.nodes[2].data.pinnedData, { json: [{}] });
});
test("Discord backups keep message settings but never transfer an account connection or webhook", () => {
  const input = structuredClone(graph);
  const webhook = "https://discord.com/api/v10/webhooks/1234/test-only";
  input.nodes[2].data.pinnedData = { json: [{ note: "sample " + webhook }] };
  input.nodes.push({ id: "send", type: "discord", position: { x: 300, y: 20 },
    data: { label: "Discord", config: { connectionId: "private-binding", mentionMode: "members", memberIds: ["private-reference"], content: "{{$json.name}}" } } });
  input.edges.push({ id: "notify", source: "node-2", target: "send" });
  const out = exportBoardJson({ boardName: "test", graph: input, includePinnedData: true });
  const text = JSON.stringify(out);
  assert.equal(input.nodes.at(-1).data.config.connectionId, "private-binding");
  assert.doesNotMatch(text, /private-binding|private-reference|test-only/);
  const parsed = parseBoardJson(text);
  assert.deepEqual(parsed.graph.nodes.at(-1).data.config, { content: "{{$json.name}}" });
  assert.equal(parsed.graph.edges.at(-1).target, "send");
  const config = out.modules.workflow.data.nodes.at(-1).data.config;
  config.mentionMode = "everyone";
  assert.throws(() => parseBoardJson(JSON.stringify(out)), { key: "transferSensitiveData" });
  delete config.mentionMode;
  config.memberIds = ["foreign-reference"];
  assert.throws(() => parseBoardJson(JSON.stringify(out)), { key: "transferSensitiveData" });
  delete config.memberIds;
  config.connectionId = "foreign-binding";
  assert.throws(() => parseBoardJson(JSON.stringify(out)), { key: "transferSensitiveData" });
  delete config.connectionId;
  config.content = webhook;
  assert.throws(() => parseBoardJson(JSON.stringify(out)), { key: "transferSensitiveData" });
});
test("export removes sensitive headers, URL credentials and token fields", () => {
  const unsafe = structuredClone(graph);
  unsafe.nodes[2].data.config = { url: "https://user:password@dummyjson.com/products?api_key=private&safe=1", headers: [{ name: "Authorization", value: "Bearer abc.def" }, { name: "Accept", value: "application/json" }], apiToken: "do-not-export" };
  const text = JSON.stringify(exportBoardJson({ boardName: "safe", graph: unsafe }));
  for (const secret of ["do-not-export", "Bearer", "user:password", "api_key"]) assert.equal(text.includes(secret), false);
});
test("import rejects unknown modules, versions, invalid references and sensitive fields", () => {
  const base = exportBoardJson({ boardName: "valid", graph });
  const unknown = structuredClone(base); unknown.modules.extra = { version: 1, data: {} };
  assert.throws(() => parseBoardJson(JSON.stringify(unknown)), /未知模組/);
  const version = structuredClone(base); version.modules.canvas.version = 99;
  assert.throws(() => parseBoardJson(JSON.stringify(version)), /版本/);
  const refs = structuredClone(base); refs.references = [];
  assert.throws(() => parseBoardJson(JSON.stringify(refs)), /跨模組參照/);
  const sensitive = structuredClone(base); sensitive.modules.workflow.data.nodes[0].data.config.password = "secret";
  assert.throws(() => parseBoardJson(JSON.stringify(sensitive)), /敏感/);
});
test("import rejects unknown object types, broken edges and oversized files", () => {
  const base = exportBoardJson({ boardName: "valid", graph });
  const unknown = structuredClone(base); unknown.modules.workflow.data.nodes[0].type = "futureNode";
  assert.throws(() => parseBoardJson(JSON.stringify(unknown)), /不支援的物件類型/);
  const broken = structuredClone(base); broken.modules.canvas.data.connections[0].target = "missing";
  assert.throws(() => parseBoardJson(JSON.stringify(broken)), /連線/);
  assert.throws(() => parseBoardJson(" ".repeat(8 * 1024 * 1024 + 1)), /8 MB/);
});
test("ID remapping rebuilds node, edge and group references", () => {
  const parsed = parseBoardJson(JSON.stringify(exportBoardJson({ boardName: "valid", graph })));
  const remapped = remapImportedGraph(parsed.graph);
  assert.notEqual(remapped.nodes[0].id, graph.nodes[0].id);
  assert.notEqual(remapped.edges[0].id, graph.edges[0].id);
  assert.notEqual(remapped.groups?.[0].id, graph.groups[0].id);
  assert.equal(remapped.groups?.[0].nodeIds[0], remapped.nodes[1].id);
  const cross = remapped.edges.find(edge => edge.target === remapped.nodes[1].id);
  assert.equal(cross?.source, remapped.nodes[0].id);
});
