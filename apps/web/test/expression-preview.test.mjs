import test from 'node:test';
import assert from 'node:assert/strict';
import { formatFieldExpression, parseConditionExpression, sampleOperand } from '../src/features/workflow/nodes/shared/conditionInput.ts';
import { resolveExpression } from '../../../packages/shared/src/expression.js';

const actual={json:{v:20,'x}}y':false},itemId:'current'};
const ancestor={json:{v:5,'x}}y':null},itemId:'parent'};
const run={id:'parent-run',nodeId:'parent',runId:'run',status:'success',outputItemsByPort:{main:[ancestor]}};
const branch={id:'branch-run',nodeId:'branch',runId:'run',status:'success',outputItemsByPort:{true:[{...actual,lineage:[{workflowId:'wf',runId:'run',nodeRunId:run.id,nodeId:run.nodeId,outputPort:'main',itemId:ancestor.itemId}]}],false:[]}};
const context={items:[actual],sourceNodeRunId:branch.id,nodeRuns:[run,branch],runId:'run',workflowId:'wf'};
const expr=value=>({kind:'expression',value});

test('S7 selected ancestor is mapping data, not current JSON for preview',()=>{
  assert.deepEqual(sampleOperand({kind:'path',segments:['v']},[ancestor],context),{available:true,value:20});
  assert.deepEqual(sampleOperand(expr('{{$json.v}}'),[ancestor],context),{available:true,value:20});
  assert.deepEqual(sampleOperand(expr('{{$run.id}}'),[ancestor],context),{available:true,value:'run'});
  assert.equal(sampleOperand(expr('{{$json.v}}'),[ancestor],{...context,items:undefined}).available,false);
});

test('S7 preview and worker agree on special key, null, missing, explicit IF branch and interpolation',()=>{
  const workerContext={item:actual,sourceContext:{nodeRunId:branch.id,nodeId:branch.nodeId,runId:'run',workflowId:'wf',outputPort:'true'},nodeRuns:[run,branch],workflowId:'wf'};
  const texts=[formatFieldExpression(['x}}y'],{nodeId:'parent',outputPort:'main'}),'{{$node["parent"].item.json.missing}}','{{$node["branch"].all("true").json.v}}','{{$node["branch"].all("false").json.v}}','run={{$run.id}},v={{$json.v}}'];
  for (const text of texts){ assert.notEqual(parseConditionExpression(text).kind,'invalid',text); assert.deepEqual(sampleOperand(expr(text),[ancestor],context),{available:true,value:resolveExpression(text,actual.json,'run',workerContext)},text); }
});

test('S7 preview does not use unrelated runs or inspection-only branches',()=>{
  assert.equal(sampleOperand(expr('{{$node["branch"].item("false").json.v}}'),[ancestor],context).available,false);
  assert.equal(sampleOperand(expr('{{$node["parent"].item.json.v}}'),[ancestor],{...context,nodeRuns:[run]}).available,false);
  assert.equal(parseConditionExpression('{{$node["parent"].item("discarded").json.v}}').kind,'invalid');
  assert.equal(parseConditionExpression('{{$node["parent"].item.json["\\u0063onstructor"]}}').kind,'invalid');
});
