import test from 'node:test';
import assert from 'node:assert/strict';
import { exportBoardJson, parseBoardJson, remapImportedGraph } from '../src/features/workflow/api/boardTransfer.ts';
import { exportBoardTransfer, parseBoardTransfer, remapBoardGraph } from '../../api/src/boardModules/boardTransfer.js';
import { boardModuleRegistry } from '../../api/src/boardModules/moduleRegistry.js';
import { runWorkflow } from '../../worker/src/engine.js';

const node = (id, type, config) => ({ id, type, position: {x: 0, y: 0}, data: {label: id, config} });
const graph = config => ({
  nodes: [node('start', 'manualTrigger', {initialItems: [{id: 42}]}), node('http', 'httpRequest', config)],
  edges: [{id:'edge', source:'start', target:'http', sourceHandle:'main', targetHandle:'input'}],
  groups: [],
});
const paths = {
  local: {
    save: graph => exportBoardJson({graph, boardName:'Test'}),
    load: async doc => remapImportedGraph(parseBoardJson(JSON.stringify(doc)).graph),
  },
  server: {
    save: graph => exportBoardTransfer({graph, board: {name:'Test'}}),
    load: async doc => remapBoardGraph((await parseBoardTransfer(doc, boardModuleRegistry)).graph),
  },
};
const base = 'https://jsonplaceholder.typicode.com';
const ref = '{{ $node["start"].item.json.id }}';

for (const [name, {save, load}] of Object.entries(paths)) {
  test(name + ' preserves URL expressions and encoded data, strips credentials and runs remapped references', async () => {
    const url = base + '/todos/{{$json.id}}?encoded=a%2Fb%20c&from=' + ref;
    const doc = save(graph({
      url: url + '&%74oken=remove-me', urlMode: 'expression', method: 'GET',
      query: [{name:'api_key', value:'remove-me'}, {name:'q', value:ref, valueMode:'expression'}],
      headers: [{name:'Authorization', value:'remove-me'}, {name:'X-Example', value:ref, valueMode:'fixed'}],
    }));
    assert.equal(doc.schemaVersion, 1);
    assert.ok(!JSON.stringify(doc).includes('remove-me'));
    assert.equal(doc.modules.workflow.data.nodes[1].data.config.url, url);
    const imported = await load(doc);
    const [trigger, request] = imported.nodes;
    const config = request.data.config;
    assert.notEqual(trigger.id, 'start');
    assert.equal(config.urlMode, 'expression');
    assert.equal(config.url, url.replace('"start"', JSON.stringify(trigger.id)));
    assert.equal(config.headers[0].value, ref);
    const sent = [];
    const run = await runWorkflow({...imported, id:'test'}, {
      triggerId:trigger.id, fetchImpl:async url => { sent.push(new URL(url)); return Response.json({ok:true}); },
    });
    assert.equal(run.status,'success',run.error);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].pathname, '/todos/42');
    assert.deepEqual([...sent[0].searchParams], [['encoded','a/b c'],['from','42'],['q','42']]);
  });

  test(name + ' keeps fixed URL encoding and quoted expression paths, rejects unsafe imports', async () => {
    for (const [url, urlMode] of [
      [base + '/%7B%7Bencoded%7D%7D?a=a%20b&x=%2F%26', 'fixed'],
      [base + '/todos/{{ $json["a}}?b#c&k"] }}?from={{ $json.id }}', 'expression'],
      ['{{$json.base}}/todos/{{$json.id}}?key=one%20two', 'expression'],
    ]) {
      const doc = save(graph({url:url+'&access_token=remove-me', urlMode}));
      const restored = await load(doc);
      assert.equal(restored.nodes[1].data.config.url, url);
      doc.modules.workflow.data.nodes[1].data.config.url = url + '&access_token=unsafe';
      await assert.rejects(load(doc));
    }
  });

  test(name + ' repairs missing, blank and repeated HTTP row IDs once, including disabled rows', async () => {
    const rows = [
      {name:'color', value:'red', enabled:true}, {name:'size', value:'small', enabled:false},
      {name:'tag', id:' ', value:'fixed', valueMode:'fixed'},
      {name:'tag', id:'dup', value:ref, valueMode:'expression'},
      {name:'tag', id:'dup', value:'not merged'}, {name:'extra', id:'keep', value:'unchanged'},
    ];
    const doc = save(graph({url:base, query:rows, headers:rows}));
    const first = await load(doc);
    const second = await load(save(first));
    for (const key of ['query','headers']) {
      const actual = first.nodes[1].data.config[key];
      assert.ok(actual.every(r => typeof r.id === 'string' && r.id.trim()));
      assert.equal(new Set(actual.map(r=>r.id)).size, rows.length);
      assert.equal(actual.at(-1).id,'keep');
      assert.deepEqual(actual.map(({id,...row})=>row), rows.map(({id,...row})=>({
        ...row, enabled:row.enabled !== false, value:row.value === ref ? ref.replace('"start"', JSON.stringify(first.nodes[0].id)) : row.value,
      })));
      assert.deepEqual(second.nodes[1].data.config[key].map(r=>r.id),actual.map(r=>r.id));
    }
    assert.equal(doc.modules.workflow.data.nodes[1].data.config.query[0].id, undefined);
  });

  test(name + ' imports legacy parameter maps as individually editable rows', async () => {
    const {nodes} = await load(save(graph({url:base, query:{q:ref, page:2}, headers:{Accept:'application/json'}})));
    const {query, headers} = nodes[1].data.config;
    assert.deepEqual(query.map(r=>[r.name,r.value]), [['q',ref.replace('"start"',JSON.stringify(nodes[0].id))],['page','2']]);
    assert.equal(headers[0].value,'application/json');
    assert.ok([...query,...headers].every(row=>row.id && row.enabled));
  });
}
