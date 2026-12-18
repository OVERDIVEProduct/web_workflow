import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createMemberBoardAclAdapter, allowsLocalExecutionDev, isLegacyGuestRoute, revokeReplacedAccountSession } from '../src/boardModules/memberAccessPolicy.js';
import { hashSessionToken } from '../src/accountSessions.js';
import { handleBoardApiRequest } from '../src/boardModules/boardHttpApi.js';
import { attachBoardCollaborationGateway } from '../src/boardModules/boardCollaboration.js';
import { createBoardRunHandler } from '../src/boardModules/boardRunHandler.js';
import { handleBoardSharingRequest } from '../src/boardModules/boardSharing.js';
import { handleAnonymousSessionRequest } from './legacy-fixtures/anonymousSessions.js';

const boardId = 'board-00000000-4100-4000-8000-000000000092';
const origin = 'http://localhost:5173';
const memberCookie = 'overdrive_account_session=valid';
const anonCookie = 'overdrive_anon=' + 'A'.repeat(43);
const json = (res, status, body) => { res.writeHead(status, {'content-type':'application/json'});res.end(JSON.stringify(body)); };
const makePool = () => {
  const sessions = new Map([['valid','member-a'], ['other','member-b'], ['separate-device','member-a']]);
  const calls = [];
  const pool = { async execute(sql, params) {
    calls.push(sql);
    if (/^\s*SELECT/i.test(sql) && sql.includes('FROM account_sessions')) {
      const token = [...sessions.keys()].find(key => params[0].equals(hashSessionToken(key)));
      return [token ? [{id:sessions.get(token),email:`${sessions.get(token)}@example.invalid`,display_name:sessions.get(token),token_hash:params[0]}] : []];
    }
    if (sql.startsWith('DELETE FROM account_sessions WHERE token_hash')) {
      for (const token of sessions.keys()) if (params[0].equals(hashSessionToken(token))) sessions.delete(token);
      return [{affectedRows:1}];
    }
    if (sql.includes('SELECT project_id AS projectId, direct_team_id AS directTeamId FROM boards')) return [[{projectId:null}]];
    if (sql.includes('owner_user_id = ?') && sql.includes('project_id IS NULL')) return [params[1]==='member-a'?[{id:boardId}]:[]];
    if (sql.includes('FROM boards b') || sql.includes('FROM board_members')) return [[]];
    throw new Error(`Unexpected SQL: ${sql}`);
  }};
  return {pool,calls,sessions};
};

test('S02 formal adapter ignores even a valid-looking anonymous cookie; existing member ACL is preserved',async()=>{
  const {pool,calls}=makePool();const acl=createMemberBoardAclAdapter(pool);
  assert.equal(await acl.getSession(pool,{headers:{cookie:anonCookie}}),null);
  assert.equal(calls.length,0);
  assert.equal(await acl.getSession(pool,{headers:{cookie:'overdrive_account_session=expired; '+anonCookie}}),null);
  assert.equal((await acl.getSession(pool,{headers:{cookie:memberCookie+'; '+anonCookie}})).id,'member-a');
  for (const action of ['board:read','board:edit','board:delete','workflow:execute']) {
    assert.equal(await acl.authorizeBoard(pool,{boardId,anonymousSessionId:'old-guest',action}),false);
    assert.equal(await acl.authorizeBoard(pool,{boardId,userId:'member-a',action}),true);
    assert.equal(await acl.authorizeBoard(pool,{boardId,userId:'member-b',action}),false);
  }
  assert.deepEqual(await acl.listBoards(pool,{anonymousSessionId:'old-guest'}),[]);
  assert.equal(await acl.authorizeProjectCreate(pool,{action:'board:create',anonymousSessionId:'old-guest'}),false);
  assert.equal(await acl.authorizeProjectCreate(pool,{action:'board:create',userId:'member-a'}),true);
  assert.ok(calls.every(sql=>!sql.includes('anonymous_sessions')&&!sql.includes('board_guest_grants')));
});

test('S02 real HTTP and WS handlers deny anonymous/expired credentials before loading or mutating any board',{timeout:15000},async t=>{
  const {pool}=makePool();const acl=createMemberBoardAclAdapter(pool);let touched=0;
  const service={async persistCollaborativeUpdate(){throw Error('unexpected persistence')},repository:{transaction:work=>work(pool)},async listBoards(){touched++;return []},async loadBoard(){touched++;throw Error('denied request reached board data')},async loadWorkflowExecutionSnapshot(){touched++;throw Error('denied request reached execution')},async createReactFlowBoard(){touched++;throw Error('denied request reached creation')}};
  const run=createBoardRunHandler({mysqlPool:pool,boardPersistence:service,boardAclAdapter:acl,boardExecutionOrigins:new Set([origin]),watchBoardDeletion:()=>()=>{},json});
  const server=createServer(async(req,res)=>{const path=new URL(req.url,'http://localhost').pathname;
    if(isLegacyGuestRoute(path))return json(res,410,{});
    if(path==='/api/auth/anonymous-session')return handleAnonymousSessionRequest(req,res,null);
    const m=path.match(/^\/api\/boards\/([^/]+)\/(runs|steps)$/);
    if(m)return run(req,res,[m[0],m[1]],{step:m[2]==='steps'});
    if(await handleBoardSharingRequest({req,res,pathname:path,pool,allowedOrigins:new Set([origin])}))return;
    if(await handleBoardApiRequest({req,res,pathname:path,pool,service,aclAdapter:acl,getSession:acl.getSession,requireMember:true}))return;
    json(res,404,{});
  }).listen(0,'127.0.0.1');
  const gateway=attachBoardCollaborationGateway(server,{pool,service,aclAdapter:acl,getSession:acl.getSession,allowedOrigins:[origin]});
  await once(server,'listening');t.after(async()=>{gateway.close();await new Promise(r=>server.close(r));});
  const base=`http://127.0.0.1:${server.address().port}`;
  const request=(path,method,cookie)=>fetch(base+path,{method,headers:{origin,cookie,'content-type':'application/json'},...(method==='GET'||method==='DELETE'?{}:{body:'{}'})});
  for(const cookie of ['',anonCookie,'overdrive_account_session=expired; '+anonCookie]) {
    for(const [path,method] of [['/api/boards','GET'],['/api/boards','POST'],['/api/boards/import','POST'],[`/api/boards/${boardId}`,'GET'],[`/api/boards/${boardId}`,'PUT'],[`/api/boards/${boardId}`,'PATCH'],[`/api/boards/${boardId}`,'DELETE'],[`/api/boards/${boardId}/export`,'GET'],[`/api/boards/${boardId}/runs`,'POST'],[`/api/boards/${boardId}/steps`,'POST'],['/api/board-guest-invitations','GET']]) assert.equal((await request(path,method,cookie)).status,401,`${method} ${path}`);
    await new Promise((resolve,reject)=>{const ws=new WebSocket(base.replace('http:','ws:')+'/collab/overdrive-'+boardId,{headers:{origin,cookie}});ws.once('open',()=>{ws.close();reject(Error('unexpected websocket open'))});ws.once('error',e=>{try{assert.match(e.message,/401/);resolve()}catch(x){reject(x)}})});
  }
  for(const path of [`/api/boards/${boardId}/guest-invite`,`/api/boards/${boardId}/guest-redeem`]) assert.equal((await request(path,'POST',memberCookie)).status,410);
  assert.equal((await request('/api/auth/anonymous-session','POST',anonCookie)).status,404);
  assert.equal(touched,0);
  assert.equal((await request('/api/boards','GET',memberCookie)).status,200);assert.equal(touched,1);
});

test('S02 account replacement revokes only the previous browser token and closes its collaboration rooms',async()=>{
  const {pool,sessions}=makePool();let closed;
  await revokeReplacedAccountSession(pool,{headers:{cookie:memberCookie}},{closeAccountSession(hash){closed=hash}});
  assert.ok(closed.equals(hashSessionToken('valid')));assert.ok(!sessions.has('valid'));assert.ok(sessions.has('separate-device'));assert.ok(sessions.has('other'));
  assert.equal(await createMemberBoardAclAdapter(pool).getSession(pool,{headers:{cookie:memberCookie}}),null);
});

test('S02 developer execution opt-in rejects production, external origins, IPs and proxy ingress',()=>{
  const env={NODE_ENV:'development',OVERDRIVE_LOCAL_EXECUTION_DEV:'1'};
  const req={socket:{remoteAddress:'127.0.0.1'},headers:{host:'localhost:3001',origin}};
  assert.equal(allowsLocalExecutionDev(env,req),true);
  assert.equal(allowsLocalExecutionDev({...env,NODE_ENV:'production'},req),false);
  assert.equal(allowsLocalExecutionDev({...env,OVERDRIVE_LOCAL_EXECUTION_DEV:'0'},req),false);
  for(const headers of [{host:'example.invalid'},{origin:'https://example.invalid'},{'cf-ray':'x'},{'cf-connecting-ip':'192.0.2.1'},{'x-forwarded-host':'example.invalid'},{'x-forwarded-for':'192.0.2.1'}])assert.equal(allowsLocalExecutionDev(env,{...req,headers:{...req.headers,...headers}}),false);
  assert.equal(allowsLocalExecutionDev(env,{...req,socket:{remoteAddress:'192.0.2.1'}}),false);
});
