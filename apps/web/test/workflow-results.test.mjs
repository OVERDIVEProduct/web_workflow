import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorkflow, runNodeStep } from '../../worker/src/engine.js';
import { chain, expectedRows, fetchProducts } from '../../worker/test/support/workflow-fixture.js';
import { directPreview } from '../src/features/workflow/components/node-config/upstreamData.ts';
import { completionSelection, hasRunResult, nodeResult, defaultPort, runMessage } from '../src/features/workflow/components/executionResults.ts';

const items = (...values) => values.map(value => ({json: {value}}));
const from = { id: 'a', nodeId: 'from', status: 'success', outputItemsByPort: {true: [], false: items(1)} };
const edge = { id: 'b', source: 'from', target: 'to', sourceHandle: 'false' };

test('Discord connection and delivery errors use localized messages in runs and node details', () => {
  for (const code of ['DISCORD_CONNECTION_NOT_FOUND', 'DISCORD_RATE_LIMIT', 'DISCORD_PARTIAL_SEND',
    'DISCORD_CHANGED', 'DISCORD_MEMBER_NOT_FOUND', 'DISCORD_BROADCAST_LIMIT']) {
    const en = runMessage('en', code, 'internal');
    assert.ok(en && en !== code && en !== 'internal');
    assert.equal(runMessage('en', undefined, code), en);
    assert.match(runMessage('zh-TW', 'NODE_ERROR', code), /[\u4e00-\u9fff]/);
  }
});

test('direct upstream preview follows exactly one recorded route and invocation, including empty branches', () => {
  assert.deepEqual(directPreview('to', [edge], [from], new Set(), [edge]), {sourceId: 'from', sourceRunId:'a', port:'false'});
  assert.equal(directPreview('to', [{...edge, sourceHandle:'true'}], [from]).port, 'true');
  assert.equal(directPreview('to', [edge], [from], new Set(['to']), [edge]).port, 'false');
  assert.equal(directPreview('to', [edge], [from], new Set(['from'])), undefined);
  assert.equal(directPreview('to', [edge], [from], undefined, [{...edge, sourceHandle:'true'}]), undefined);
  assert.equal(directPreview('to', [edge, {...edge, id:'c', sourceHandle:'true'}], [from]), undefined);
  for (const runs of [[], [from, {...from, id:'other'}], [{...from, status:'failed'}], [{...from, outputItemsByPort:{false:[{}]}}]]) {
    assert.equal(directPreview('to', [edge], runs), undefined);
  }
  assert.equal(directPreview('to', [{...edge, sourceHandle:'discarded'}], [{...from,outputItemsByPort:{discarded:items(2)}}]), undefined);
});

test('terminal selection uses the last matching invocation, including peer runs without a graph snapshot', async () => {
  const full = await runWorkflow(chain(), {triggerId:'t',fetchImpl:fetchProducts});
  const {snapshot, ...peer} = full;
  const result = peer.nodeRuns.find(n => n.id === completionSelection(peer));
  assert.equal(result.nodeId,'out');
  assert.deepEqual(nodeResult('output',result,'main').map(i=>i.json),expectedRows.slice(-1));
  assert.equal(completionSelection({...peer,nodeRuns:[...peer.nodeRuns,from]}),result.id);
  assert.equal(completionSelection({...full,targetNodeId:'if'}),full.nodeRuns.find(n=>n.nodeId==='if').id);
  assert.equal(completionSelection({...full,status:'running'}),undefined);
  assert.equal(completionSelection({...full,status:'cancelled'}),undefined);
  assert.equal(completionSelection({...full,status:'failed',nodeRuns:[]}),undefined);
  const failed = {...from,status:'failed'};
  assert.equal(completionSelection({...peer,status:'failed',nodeRuns:[failed,...peer.nodeRuns]}),'a');
  assert.equal(nodeResult('output',failed,'main'),null);
  assert.equal(completionSelection({...full,nodeRuns:full.nodeRuns.map(({nodeType,...n})=>n)}),result.id);
});

test('IF and Filter distinguish non-empty, zero, missing and invalid outputs', () => {
  assert.equal(defaultPort('if',from),'false');
  assert.deepEqual(nodeResult('if',from,'true'),[]);
  assert.equal(nodeResult('if',from,'missing'),null);
  const filter = {...from, outputItemsByPort:{main:[], discarded:items(false,null,0)}};
  assert.equal(defaultPort('filter',filter),'discarded');
  assert.deepEqual(nodeResult('filter',filter,'discarded'),items(false,null,0));
  assert.equal(nodeResult('filter',{...filter,outputItemsByPort:{main:[{json:null}]}},'main'),null);
  assert.equal(defaultPort('filter',{...filter,outputItemsByPort:{...filter.outputItemsByPort,main:items(0)}}),'main');
});

test('only results actually replayed from pins are marked, including step and reused ancestor', async () => {
  const graph=chain();
  const trigger=graph.nodes[0];
  trigger.data.pinnedData={version:1,outputItemsByPort:{main:[{json:{batch:'B'}}]}};
  const step=await runNodeStep(trigger,[],{usePinnedData:true});
  assert.equal(step.usedPinnedData,true);
  assert.equal((await runNodeStep(trigger,[])).usedPinnedData,undefined);
  const opts={triggerId:'t',fetchImpl:fetchProducts,usePinnedData:true};
  const full=await runWorkflow(graph,opts);
  const partial=await runWorkflow(graph,{...opts,previousRuns:[full],targetNodeId:'h'});
  assert.equal(hasRunResult(partial,partial.id),true);
  assert.equal(partial.nodeRuns[0].reused,true);
  assert.equal(partial.nodeRuns[0].usedPinnedData,true);
  assert.equal(partial.nodeRuns[1].usedPinnedData,undefined);
  assert.equal(completionSelection(partial),partial.nodeRuns[1].id);
});

test('reject mismatched batches, duplicates, and broken responses without confusing them with empty results', () => {
  const step = {...from,inputItems:[],runId:'new'};
  const run = {id:'new', status:'success', nodeRuns:[step]};
  assert.ok(hasRunResult(run,'new'));
  assert.equal(hasRunResult(run,'old'),false);
  for (const nodeRuns of [[step,step],[null],[{...step,runId:'old'}],[{...step,outputItemsByPort:null}],[{...step,inputItems:7}]]) {
    assert.equal(hasRunResult({...run,nodeRuns}),false);
  }
  assert.match(runMessage('en','RUN_RESULT_LIMIT'), /Limit node/);
  assert.match(runMessage('zh-TW','RUN_RESULT_LIMIT'), /上限/);
  assert.equal(runMessage('zh-TW','RUN_FAILED','分支條件錯誤'),'分支條件錯誤');
});
