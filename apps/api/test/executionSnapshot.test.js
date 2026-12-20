import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createBoardRunHandler } from '../src/boardModules/boardRunHandler.js';
import { BoardPersistenceError } from '../src/boardModules/errors.js';

const revision = (n) => ({boardRevision:n+10,workflowRevision:n});
const node = (id,type,config) => ({id,type,position:{x:0,y:0},data:{label:id,config}});
const graph = value => ({nodes:[node('t','manualTrigger',{initialItems:[{value},{value:value+1}]}),node('l','limit',{count:1}),node('o','output',{})],edges:[{id:'tl',source:'t',target:'l',sourceHandle:'main'},{id:'lo',source:'l',target:'o',sourceHandle:'main'}]});

test('S5: real HTTP Board Run and Step bind to an exact revision, reject client graph, and respect ACL',async()=>{
 let version=revision(1), stored=graph(1), loads=0, checks=0;
 const adapter={getSession:async(_pool,req)=>req.headers['x-test-actor']==='guest'?{id:null,anonymousGuest:true}:req.headers['x-test-actor']==='none'?null:{id:req.headers['x-test-actor']??'owner'},authorizeBoard:async(_conn,{userId,boardId,action})=>userId==='owner'&&boardId==='board-a'&&['workflow:execute','board:read'].includes(action)};
 const persistence={repository:{transaction:fn=>fn({})},async assertWorkflowExecutionAccess(id,actor){checks++;if(!await actor.authorizeBoard({},id,'workflow:execute'))throw new BoardPersistenceError('BOARD_FORBIDDEN','forbidden',403);},async loadWorkflowExecutionSnapshot(id,actor,expected){loads++;if(!await actor.authorizeBoard({},id,'workflow:execute'))throw new BoardPersistenceError('BOARD_FORBIDDEN','forbidden',403);return {workflowId:'workflow-a',...version,graph:structuredClone(stored)};}};
 const json=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));};
 const handler=createBoardRunHandler({mysqlPool:{},boardPersistence:persistence,boardAclAdapter:adapter,boardExecutionOrigins:new Set(['http://localhost:5173']),active:new Map(),watchBoardDeletion:()=>()=>{},json});
 const server=createServer((req,res)=>{const step=req.url.match(/^\/api\/boards\/([^/]+)\/steps$/);const run=req.url.match(/^\/api\/boards\/([^/]+)\/runs(?:\/([^/]+)(\/cancel)?)?$/);if(step||run)void handler(req,res,step||run,{step:!!step});else json(res,404,{});});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${server.address().port}/api/boards/board-a`;
 const call=async(path,body,actor='owner')=>{const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json','x-test-actor':actor,origin:'http://localhost:5173'},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:response.status,data:await response.json()};};
 async function finish(id){for(let i=0;i<50;i++){const result=await call('/runs/'+id);if(result.data.status==='success')return result.data;assert.notEqual(result.data.status,'failed',result.data.error);await new Promise(r=>setTimeout(r,10));}throw Error('Run timeout');}
 try{
  assert.equal((await call('/runs',{triggerId:'t'})).data.code,'EXPECTED_REVISION_REQUIRED');
  assert.equal((await call('/runs',{triggerId:'t',expectedVersion:version,graph:stored})).status,400);
  assert.equal((await call('/steps',{nodeId:'l',expectedVersion:version,node:stored.nodes[1]})).status,400);
  assert.equal((await call('/steps',{nodeId:'l',expectedVersion:version,inputItems:[]},'guest')).status,403);
  assert.equal((await call('/steps',{nodeId:'l',expectedVersion:version,inputItems:[]},'none')).status,401);
  assert.equal((await call('/runs',{triggerId:'t',expectedVersion:version},'other')).status,403);
  const before=loads;const first=await call('/runs',{triggerId:'t',expectedVersion:revision(1)});assert.equal(first.status,202);assert.equal(loads-before,1);assert.deepEqual(first.data.snapshotVersion,revision(1));
  version=revision(2);stored=graph(20);stored.nodes[1].data.config.count=2;
  const old=await finish(first.data.runId);const beforeHistory=loads;const history=await call('/runs/history');assert.equal(history.status,200);assert.equal(history.data.runs[0].id,old.id);assert.equal(loads,beforeHistory);assert.ok(checks>=1);assert.equal((await call('/runs/history',undefined,'other')).status,403);assert.equal((await call('/runs/history',undefined,'guest')).status,403);assert.deepEqual(old.snapshotVersion,revision(1));assert.equal(old.snapshot.nodes[0].data.config.initialItems[0].value,1);
  const stale=await call('/runs',{triggerId:'t',expectedVersion:revision(1)});assert.equal(stale.status,409);assert.equal(stale.data.code,'EXECUTION_REVISION_CONFLICT');assert.equal(stale.data.runId,undefined);
  const staleStep=await call('/steps',{nodeId:'l',inputItems:[{json:{value:4}}],expectedVersion:revision(1)});assert.equal(staleStep.status,409);
  const step=await call('/steps',{nodeId:'l',inputItems:[{json:{value:4}},{json:{value:5}}],expectedVersion:revision(2)});assert.equal(step.status,200);assert.equal(step.data.outputItemsByPort.main.length,2);assert.deepEqual(step.data.snapshotVersion,revision(2));
  const partial=await call('/runs',{triggerId:'t',targetNodeId:'l',expectedVersion:revision(2)});assert.equal(partial.status,202);const next=await finish(partial.data.runId);assert.deepEqual(next.snapshotVersion,revision(2));assert.equal(next.nodeRuns.find(n=>n.nodeId==='l').outputItemsByPort.main[0].json.value,20);assert.equal(Boolean(next.nodeRuns.find(n=>n.nodeId==='t').reused),false);
  version=revision(3);stored=graph(3);stored.nodes.push(node('h','httpRequest',{url:'https://httpbin.org/anything',method:'POST'}));stored.edges.push({id:'oh',source:'o',target:'h'});
  // A disconnected HTTP write node is still conservatively covered by full-run confirmation.
  stored.edges.pop();
  const prompt=await call('/runs',{triggerId:'t',expectedVersion:revision(3)});assert.equal(prompt.data.code,'CONFIRM_WRITES');
  const stepPrompt=await call('/steps',{nodeId:'h',inputItems:[{json:{}}],expectedVersion:revision(3)});assert.equal(stepPrompt.data.code,'CONFIRM_WRITES');
  version=revision(4);const retry=await call('/steps',{nodeId:'h',inputItems:[{json:{}}],expectedVersion:revision(3),confirmWrites:true});assert.equal(retry.data.code,'EXECUTION_REVISION_CONFLICT');
 }finally{await new Promise(r=>server.close(r));}
});
