import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createTeamBoardAclAdapter } from '../src/boardModules/teamBoardAcl.js';
import { createPersonalBoardAclAdapter } from '../src/boardModules/personalBoardAcl.js';
import { handleBoardSharingRequest } from '../src/boardModules/boardSharing.js';
import { handleBoardApiRequest } from '../src/boardModules/boardHttpApi.js';
import { createBoardRunHandler } from '../src/boardModules/boardRunHandler.js';
import { BoardPersistenceService } from '../src/boardModules/boardPersistenceService.js';
import { hashSessionToken } from '../src/accountSessions.js';

const boardId = 'board-00000000-4100-4000-8000-000000000091';
const projectId = 'project-1';
const userId = 'member-1';
const email = 'member@example.invalid';
const origin = 'http://localhost:5173';
const session = { id: userId, email };
const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
async function serve(handler, callback) {
  const server = createServer((req, res) => { void handler(req, res); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { await callback(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}
function fixture({ role = '編輯者', override, mode = '團隊成員皆可存取', allowed = false, guest, creator = false, owner = false, exists = true } = {}) {
  const board = { id: boardId, name: 'S01 fixture', projectId, creatorId: creator ? userId : 'original-creator', teamId: 'team-1', ownerEmail: owner ? email : 'owner@example.invalid', ownerId:owner?userId:'owner-id', teamRole: role, projectVisibility: 'Public', accessMode: mode };
  const writes = [];
  const pool = {
    async execute(sql, params) {
      if (sql.includes('FROM JSON_TABLE(')) {
        return [[{ ...board, pos: 1, userId, permission: override, isAllowed: Number(allowed), directPermission: guest }]];
      }
      if (sql.startsWith('SELECT b.project_id,COALESCE')) return [exists ? [{project_id:projectId,teamId:'team-1'}] : []];
      if (sql.startsWith('SELECT id,project_id,direct_team_id FROM boards WHERE id=? AND deleted_at IS NULL FOR UPDATE')) return [exists ? [{id:boardId,project_id:projectId}] : []];
      if(sql.startsWith('SELECT id,team_id FROM projects'))return [[{id:projectId,team_id:'team-1'}]];
      if(sql.startsWith('SELECT id FROM teams'))return [[{id:'team-1'}]];
      if (sql.includes('FROM account_sessions')) return [params[0].equals(hashSessionToken('s01-test')) ? [session] : []];
      if (sql.includes('project_id IS NULL') && sql.includes('FROM boards b')) return [[]];
      if (sql.includes('SELECT project_id AS projectId, direct_team_id AS directTeamId FROM boards')) return [exists && params[0] === boardId ? [{ projectId }] : []];
      if (sql.includes('FROM projects p JOIN teams t')) return [exists && params.at(-1) === projectId ? [{ teamRole:role, ownerId:board.ownerId,projectVisibility:'Public' }] : []];
      if (sql.includes('WHERE b.id = ?') && sql.includes('JOIN projects p')) return [exists && params.at(-1) === boardId ? [board] : []];
      if (sql.includes('FROM boards b LEFT JOIN projects p')) return [exists && (role || creator || owner) ? [board] : []];
      if (sql.includes('FROM board_members i JOIN boards b')) return [exists && guest ? [{ ...board, guestPermission: guest }] : []];
      if (sql.includes("SELECT role_override AS permission, is_allowed AS isAllowed FROM board_member_rules")) return [allowed || override ? [{ permission: override, isAllowed: Number(allowed) }] : []];
      if (sql.includes('SELECT role AS permission FROM board_members')) return [guest ? [{ permission: guest }] : []];
      if (sql.includes('FROM board_member_rules r JOIN') || sql.includes('AS roster') || sql.includes('FROM board_access_requests') || sql.includes('FROM board_invitations i JOIN')) return [[]];
      if (/^\s*(INSERT|DELETE|UPDATE)\b/i.test(sql)) { writes.push({ sql, params }); return [{ affectedRows: 1 }]; }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
    async getConnection() { return { execute: pool.execute, async beginTransaction() {}, async commit() {}, async rollback() {}, release() {} }; },
  };
  return { pool, board, writes };
}
const headers = { cookie: 'overdrive_account_session=s01-test', origin, 'content-type': 'application/json' };

test('S01 sharing endpoints deny viewers and guest editors, not merely the UI', async () => {
  for (const options of [{ role:'檢視者' }, {role:'檢視者',creator:true}, { role:'編輯者', override:'檢視者' }, { role:null, guest:'檢視者' }, { role:null, guest:'編輯者' }]) {
    const {pool,writes} = fixture(options);
    await serve((req,res) => handleBoardSharingRequest({req,res,pathname:new URL(req.url,'http://local').pathname,pool,allowedOrigins:new Set([origin])}), async base => {
      for (const [path,method,body] of [['sharing','GET'],['sharing','PUT',{accessMode:'團隊成員皆可存取',memberPermissions:[{email,permission:'編輯者'}]}],['guests','POST',{email:'other@example.invalid',permission:'編輯者'}],['guests/invite-1','PUT',{permission:'檢視者'}],['guests/invite-1','DELETE']]) {
        const res = await fetch(`${base}/api/boards/${boardId}/${path}`, {method,headers,...(method!=='GET'?{body:JSON.stringify({...body,expectedAccountId:userId})}:{})});
        assert.equal(res.status,403,`${JSON.stringify(options)} ${method} ${path}`);
      }
    });
    assert.equal(writes.length,0);
  }
});

test('S01 creator and existing team managers retain legitimate sharing management', async () => {
  for (const options of [{role:'編輯者',creator:true},{role:'管理員'},{role:null,owner:true}]) {
    const {pool,writes} = fixture(options);
    await serve((req,res) => handleBoardSharingRequest({req,res,pathname:new URL(req.url,'http://local').pathname,pool,allowedOrigins:new Set([origin])}), async base => {
      const path = `${base}/api/boards/${boardId}/sharing`;
      const current=await fetch(path,{headers});
      assert.equal(current.status,200);
      const save=version=>fetch(path,{method:'PUT',headers,body:JSON.stringify({expectedAccountId:userId,version,accessMode:'團隊成員皆可存取',allowedMemberIds:[],memberPermissions:[]})});
      assert.equal((await save()).status,409);
      assert.equal((await save((await current.json()).version)).status,200);
    });
    assert.ok(writes.length > 0);
  }
});

test('S01 team list uses effective role, deduplicates guest/member overlap and does not bypass restrictions', async () => {
  for (const [options, expected] of [
    [{role:'編輯者',override:'檢視者',guest:'編輯者'}, 'viewer'],
    [{role:'檢視者',override:'編輯者',guest:'檢視者'}, 'editor'],
    [{role:'檢視者',creator:true}, 'viewer'],
    [{role:'編輯者',mode:'僅限指定成員',guest:'編輯者'}, null],
    [{role:'檢視者',mode:'僅限指定成員',override:'編輯者',allowed:false}, null],
    [{role:'檢視者',mode:'僅限指定成員',override:'編輯者',allowed:true}, 'editor'],
    [{role:null,guest:'編輯者'}, 'guest-editor'],
    [{role:null,guest:'檢視者'}, 'guest-viewer'],
  ]) {
    const {pool}=fixture(options), acl=createTeamBoardAclAdapter(pool);
    const input = {userId,email,boardId};
    const role = await acl.getBoardRole(pool,input);
    const rows = await acl.listBoards(pool,{userId,email});
    assert.equal(role,expected);
    assert.equal(rows.length,expected ? 1 : 0,JSON.stringify(options));
    if (expected) assert.equal(rows[0].accessRole,role);
  }
});

test('S01 project creation capability is independent of personal support; actual API still checks target ACL', async () => {
  for (const [options,expected] of [[{role:'編輯者'},201],[{role:'檢視者'},403],[{exists:false},403],[{role:'管理員'},201],[{role:null,guest:'編輯者'},403]]) {
    const {pool} = fixture(options), acl=createTeamBoardAclAdapter(pool);
    assert.equal(acl.supportsPersonalBoards,true); assert.equal(acl.supportsProjectBoards,true);
    assert.notEqual(createPersonalBoardAclAdapter(pool).supportsProjectBoards,true);
    let inserts=0;
    const service={async createReactFlowBoard(input,actor){
      if (!await actor.authorizeProjectCreate(pool,input.projectId,'board:create')) { const error=new Error('forbidden'); error.status=403; throw error; }
      inserts++; return {boardId,board:{project_id:input.projectId},moduleRevisions:{canvas:1,workflow:1}};
    }};
    await serve((req,res)=>handleBoardApiRequest({req,res,pathname:'/api/boards',pool,service,aclAdapter:acl,getSession:acl.getSession}),async base=>{
      const result=await fetch(`${base}/api/boards`,{method:'POST',headers,body:JSON.stringify({projectId,name:'S01'})});
      assert.equal(result.status,expected);
      if(expected===201) assert.equal((await result.json()).board.project_id,projectId);
    });
    assert.equal(inserts,expected===201?1:0);
  }
});

test('S01 actual run handler and persistence share the team ACL, including override and revocation', async () => {
  for (const [options,expected] of [[{role:'編輯者'},200],[{role:'編輯者',override:'檢視者'},403],[{role:'檢視者',override:'編輯者'},200],[{role:null,guest:'編輯者'},200],[{role:null,guest:'檢視者'},403],[{role:null},403]]) {
    const {pool}=fixture(options), acl=createTeamBoardAclAdapter(pool);
    const service=new BoardPersistenceService({repository:{transaction:fn=>fn(pool),lockBoard:async()=>({id:boardId})}});
    const handler=createBoardRunHandler({mysqlPool:pool,boardPersistence:service,boardAclAdapter:acl,boardExecutionOrigins:new Set([origin]),watchBoardDeletion:()=>()=>{},json});
    await serve((req,res)=>handler(req,res,[null,boardId,'history']), async base=>{
      const result=await fetch(`${base}/api/boards/${boardId}/runs/history`,{headers});
      assert.equal(result.status,expected,JSON.stringify(options));
      if(expected===200) assert.deepEqual(await result.json(),{runs:[]});
      assert.equal((await fetch(`${base}/api/boards/${boardId}/runs/history`,{headers:{origin}})).status,401);
    });
  }
});
