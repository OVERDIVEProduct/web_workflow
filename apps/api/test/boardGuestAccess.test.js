import test from 'node:test';
import assert from 'node:assert/strict';
import { createPersonalBoardAclAdapter } from '../src/boardModules/personalBoardAcl.js';
import { createAnonymousDevAclAdapter } from './legacy-fixtures/anonymousDevAcl.js';
import { handleBoardApiRequest } from '../src/boardModules/boardHttpApi.js';
import { handleGuestAccess } from './legacy-fixtures/guestAccess.js';
import { BoardPersistenceService } from '../src/boardModules/boardPersistenceService.js';
import { createServer } from 'node:http';
import { hashSessionToken } from '../src/accountSessions.js';
const boardId='board-00000000-4100-4000-8000-000000000001';
const otherId='board-00000000-4100-4000-8000-000000000002';
const acl=createPersonalBoardAclAdapter({});
function policyConnection() {return {async execute(sql,params){
  if(sql.includes('owner_user_id = ?')){assert.match(sql,/project_id IS NULL/);return [[...(params[0]===boardId&&params[1]==='owner'?[{id:boardId}]:[])]];}
  if(sql.includes('board_guest_grants')){assert.match(sql,/g.anonymous_session_id = \?/);assert.match(sql,/i.revoked_at IS NULL/);assert.match(sql,/i.expires_at > UTC_TIMESTAMP/);return [[...(params[0]===boardId&&params[1]==='guest'?[{id:boardId}]:[])]];}
  throw Error('Unexpected SQL');
}};}
test('S4.1 personal owner only; guest cannot create or access unrelated board, execute, delete',async()=>{
  const connection=policyConnection();
  assert.equal(await acl.authorizeProjectCreate(connection,{userId:'owner',projectId:null,action:'board:create'}),true);
  assert.equal(await acl.authorizeProjectCreate(connection,{userId:'owner',projectId:'team-project',action:'board:create'}),false);
  assert.equal(await acl.authorizeProjectCreate(connection,{projectId:null,action:'board:create'}),false);
  for(const action of ['board:read','board:edit','board:delete','workflow:execute'])assert.equal(await acl.authorizeBoard(connection,{userId:'owner',boardId,action}),true);
  assert.equal(await acl.authorizeBoard(connection,{userId:'other',boardId,action:'board:read'}),false);
  assert.equal(await acl.authorizeBoard(connection,{anonymousSessionId:'guest',boardId,action:'board:edit'}),false);
  assert.equal(await acl.authorizeBoard(connection,{anonymousSessionId:'guest',boardId:otherId,action:'board:read'}),false);
  for(const action of ['workflow:execute','board:delete'])assert.equal(await acl.authorizeBoard(connection,{anonymousSessionId:'guest',boardId,action}),false);
});
test('S4.1 persistence rejects guest management even with a permissive adapter',async()=>{
  const service=new BoardPersistenceService({repository:{transaction(){throw Error('must not reach DB')}},registry:{},yjsRepository:{}});
  const actor={userId:null,anonymousGuest:true,anonymousSessionId:'guest',personalBoard:true,authorizeBoard:()=>true,authorizeProjectCreate:()=>true};
  for(const operation of [()=>service.renameBoard(boardId,'bad',actor),()=>service.deleteBoard(boardId,actor),()=>service.createReactFlowBoard({name:'bad'},actor),()=>service.importBoardJson({document:{}},actor)])await assert.rejects(operation(),{code:'BOARD_FORBIDDEN'});
});
test('S4.1 personal list requires account or explicit guest grant; anonymous dev list query is scoped to ownerless boards',async()=>{
  const calls=[];const connection={execute:async(sql,params)=>{calls.push({sql,params});return [[]];}};
  assert.deepEqual(await acl.listBoards(connection,{}),[]);assert.equal(calls.length,0);
  await acl.listBoards(connection,{userId:'owner'});assert.match(calls.at(-1).sql,/owner_user_id = \?/);
  const beforeGuest=calls.length;assert.deepEqual(await acl.listBoards(connection,{anonymousSessionId:'guest'}),[]);assert.equal(calls.length,beforeGuest);
  assert.deepEqual(await acl.listBoards(connection,{userId:'owner',projectId:'team'}),[]);
  const dev=createAnonymousDevAclAdapter({}, {NODE_ENV:'development',OVERDRIVE_ANONYMOUS_DEV:'1'});
  await dev.authorizeBoard({execute:async(sql,params)=>{if(sql.includes('anonymous_sessions'))return [[{id:'guest'}]];assert.match(sql,/created_by_user_id IS NULL/);return [[]];}},{anonymousSessionId:'guest',boardId,action:'board:read'});
});
async function httpHarness(handler,body){const server=createServer(async(req,res)=>{if(!await handler(req,res))res.writeHead(404).end();});await new Promise(r=>server.listen(0,'127.0.0.1',r));try{return await body(`http://127.0.0.1:${server.address().port}`);}finally{await new Promise(r=>server.close(r));}}
test('S4.1 unauthenticated list empty; create and read require authentication',async()=>{
  await httpHarness((req,res)=>handleBoardApiRequest({req,res,pathname:new URL(req.url,'http://local').pathname,pool:{},service:{},aclAdapter:acl,getSession:async()=>null}),async base=>{
    let response=await fetch(base+'/api/boards');assert.equal(response.status,200);assert.deepEqual(await response.json(),{boards:[]});
    response=await fetch(base+'/api/boards',{method:'POST'});assert.equal(response.status,401);
    response=await fetch(base+'/api/boards/'+boardId);assert.equal(response.status,401);
  });
});
test('S4.1 invite flow: owner creates hashed token, guest redeems only valid invite, revoke closes guests',async()=>{
  let invite,revoked=false,closed=false,guestSessions=0,grant,locked=false;
  const pool={async execute(sql,params){
    if(sql.includes('FROM account_sessions'))return [[...(params[0].equals(hashSessionToken('owner-cookie'))?[{id:'owner',display_name:'Owner'}]:[])]];
    if(sql.includes('INSERT INTO board_guest_invites')){assert.equal(locked,true);invite={id:params[0],board:params[1],hash:params[2]};return [{affectedRows:1}];}
    if(sql.includes('FROM board_guest_invites'))return [[...(invite&&!revoked&&params[0]===invite.board&&params[1].equals(invite.hash)?[{id:invite.id}]:[])]];
    if(sql.includes('INSERT INTO anonymous_sessions')){guestSessions++;return [{affectedRows:1}];}
    if(sql.includes('INSERT IGNORE INTO board_guest_grants')){assert.equal(locked,true);grant=params;return [{affectedRows:1}];}
    if(sql.includes('UPDATE board_guest_invites')){assert.equal(locked,true);revoked=true;return [{affectedRows:1}];}
    if(sql.includes('FROM boards WHERE'))return [[...(params[0]===boardId&&sql.includes('project_id IS NULL AND direct_team_id IS NULL AND deleted_at IS NULL')?[{id:boardId,project_id:null,deleted_at:null,created_by_user_id:'owner'}]:[])]];
    throw Error('Unexpected SQL '+sql);
  }};
  const service={repository:{async transaction(work){locked=false;try{return await work(pool);}finally{locked=false;}},async lockBoard(_connection,id){assert.equal(id,boardId);locked=true;return {id};}}};
  const allowedOrigins=new Set(['http://localhost:5173']);
  await httpHarness((req,res)=>handleGuestAccess({req,res,pathname:new URL(req.url,'http://local').pathname,pool,service,adapter:acl,allowedOrigins,collaborationRooms:{closeGuests(id){assert.equal(id,boardId);closed=true;}}}),async base=>{
    const path=base+'/api/boards/'+boardId+'/guest-';const ownerHeaders={origin:'http://localhost:5173',cookie:'overdrive_account_session=owner-cookie'};
    assert.equal((await fetch(path+'invite',{method:'POST',headers:{origin:'https://evil.example',cookie:ownerHeaders.cookie}})).status,403);
    assert.equal((await fetch(path+'invite',{method:'POST',headers:{origin:ownerHeaders.origin}})).status,401);
    const created=await fetch(path+'invite',{method:'POST',headers:ownerHeaders});assert.equal(created.status,200);const {token}=await created.json();assert.equal(invite.hash.length,32);assert.ok(invite.hash.equals(hashSessionToken(token)));
    const redeem=(value)=>fetch(path+'redeem',{method:'POST',headers:{origin:ownerHeaders.origin,'content-type':'application/json'},body:JSON.stringify({token:value})});
    assert.equal((await redeem('A'.repeat(43))).status,403);assert.equal(guestSessions,0);
    const accepted=await redeem(token);assert.equal(accepted.status,200);assert.match(accepted.headers.get('set-cookie'),/HttpOnly/);assert.equal(guestSessions,1);assert.equal(grant[0],boardId);
    assert.equal((await fetch(path+'invite',{method:'DELETE',headers:ownerHeaders})).status,200);assert.equal(closed,true);assert.equal((await redeem(token)).status,403);
  });
});
