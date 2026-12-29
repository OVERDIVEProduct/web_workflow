import test from 'node:test';
import assert from 'node:assert/strict';
import {changeBoardOwnership,handleBoardOwnershipRequest} from '../src/boardModules/boardOwnership.js';
import {createTeamBoardAclAdapter} from '../src/boardModules/teamBoardAcl.js';
import {createServer} from 'node:http';
import {hashSessionToken} from '../src/accountSessions.js';
const id='board-00000000-4100-4000-8000-000000000001';
const actor={id:'owner',email:'owner@invalid.example'};
const recipient={id:'recipient',email:'recipient@invalid.example'};
const dest={kind:'project',teamId:'target',projectId:'target-project'};
function fixture({source={},allowed=[],overrides=[],grants=[],targetRole='擁有者',recipientRole=null,sourceRecipientRole=null,sourceAuthorized=true,privacy='Public',recipientProjectRole=null,unknown=false,trigger={}}={}){
 const board={id,name:'Board',project_id:null,direct_team_id:null,owner_user_id:actor.id,created_by_user_id:actor.id,...source};
 const events=[],writes=[]; const ctx=(team,user,project=false)=>({teamId:team,teamName:team,ownerId:user===actor.id&&targetRole==='擁有者'?actor.id:'other',teamRole:user===actor.id?(team==='source'?'擁有者':targetRole):team==='source'?sourceRecipientRole:recipientRole,projectVisibility:project?privacy:'Public',name:'Project',projectRole:project&&user===recipient.id?recipientProjectRole:null,projectMemberSource:recipientProjectRole?'external':null});
 const db={async execute(s,a){
  if(s==='SELECT id FROM projects WHERE id=? FOR UPDATE'||s==='SELECT id FROM user_accounts WHERE id=? FOR UPDATE')return [[{id:a[0]}]];
  if(s.startsWith('SELECT id,name FROM boards'))return [[]];
  if(s.startsWith('SELECT id,team_id FROM projects')){events.push('lock-project');return [[{id:a[0],team_id:a[0]==='source-project'?'source':a[0]==='other-project'?'other':'target'}]];}
  if(s.startsWith('SELECT id FROM teams')){events.push('lock-team');return [[{id:a[0]}]];}
  if(s.startsWith('SELECT p.id,p.team_id'))return [[ctx(a[2]==='source-project'?'source':'target',a[0],true)]];
  if(s.startsWith('SELECT t.id AS teamId'))return [[ctx(a[1],a[0])]];
  if(s.startsWith('SELECT access_mode'))return [[]];
  if(s.startsWith("SELECT data_json->>'$.type'")){assert.deepEqual(a,[id,'workflow-trigger']);return [[trigger]];}
  if(s.includes('FROM board_member_rules r'))return [[...allowed.map(g=>({...g,userId:unknown?null:recipient.id,is_allowed:1})),...overrides.map(g=>({...g,userId:unknown?null:recipient.id,is_allowed:0}))]];
  if(s.includes('FROM board_members m')){assert.match(s,/FOR UPDATE/);return [grants.filter(g=>g.status==='已接受').map(g=>({...g,userId:unknown?null:recipient.id}))];}
  if(s.includes('FROM board_invitations i')){assert.match(s,/FOR UPDATE/);return [grants.filter(g=>g.status==='待接受').map(g=>({...g,userId:unknown?null:recipient.id,emailSnapshot:g.email}))];}
  if(s.startsWith('UPDATE boards')){writes.push({s,a});board.owner_user_id=a[0];board.direct_team_id=a[1];board.project_id=a[2];return [{affectedRows:1}];}
  throw Error(s);
 }};
 const repository={async transaction(work){events.push('begin');try{const r=await work(db);events.push('commit');return r;}catch(e){events.push('rollback');throw e;}},async lockBoard(_,key){assert.equal(key,id);events.push('lock-board');return {...board};}};
 const acl={async authorizeBoard(_,request){assert.equal(request.action,'board:manage');return sourceAuthorized;}};
 const call=(input=dest,commit=false,checkSession)=>changeBoardOwnership({repository,acl,session:actor,boardId:id,input,commit,checkSession});
 return {call,board,writes,events,allowed,overrides,grants};
}

test('S26 moving a board after member and project removal preserves the exclusion', async () => {
  for (const target of [{kind:'personal'},dest]) {
    const removed = { email:recipient.email, permission:'blocked' };
    const f = fixture({ source:{project_id:'source-project',owner_user_id:null}, overrides:[removed] });
    const preview = await f.call(target);
    assert.equal(preview.canMove,true);
    assert.deepEqual(preview.conflicts,[]);
    await f.call({...target,token:preview.token},true);
    assert.equal(f.writes.length,1);
    assert.deepEqual(f.overrides,[removed]);
    assert.equal(f.board.project_id,target.projectId??null);
  }
});

test('S26 a removal cannot revive a separate grant or invitation, or bypass validation of an active rule', async () => {
  const target = {kind:'personal'};
  for (const [permission,status,code] of [
    ['blocked','待接受','BLOCKED_SHARE'],
    ['blocked','已接受','BLOCKED_SHARE'],
    ['編輯者',null,'MEMBER_ACCESS'],
    ['檢視者',null,'MEMBER_ACCESS'],
  ]) {
    const f = fixture({
      source:{project_id:'source-project',owner_user_id:null},
      overrides:[{email:recipient.email,permission}],
      grants:status?[{id:'invite',email:recipient.email,status,permission:'檢視者'}]:[],
    });
    const preview = await f.call(target);
    assert.equal(preview.canMove,false);
    assert.equal(preview.conflicts[0].code,code);
    await assert.rejects(f.call({...target,token:preview.token},true),{code:'BOARD_MOVE_CONFLICT'});
    assert.equal(f.writes.length,0);
  }
});

test('S26 move previews bind removals and automation type without exposing trigger credentials', async () => {
  const trigger = {type:'webhookTrigger',credentials:['sensitive']};
  const f = fixture({source:{project_id:'source-project',owner_user_id:null},trigger});
  const target = {kind:'personal'};
  const preview = await f.call(target);
  assert.equal(preview.automation,'webhookTrigger');
  assert.doesNotMatch(JSON.stringify(preview),/sensitive/);
  f.overrides.push({email:recipient.email,permission:'blocked'});
  await assert.rejects(f.call({...target,token:preview.token},true),{code:'BOARD_MOVE_PREVIEW_STALE'});
  const fresh = await f.call(target);
  trigger.type = 'scheduleTrigger';
  await assert.rejects(f.call({...target,token:fresh.token},true),{code:'BOARD_MOVE_PREVIEW_STALE'});
  assert.equal(f.writes.length,0);
});
test('S07 preview is read-only; confirmed move changes only scope/revision of same ID',async()=>{const f=fixture();const p=await f.call();assert.ok(p.canMove);assert.equal(f.writes.length,0);const r=await f.call({...dest,token:p.token},true);assert.equal(r.id,id);assert.equal(f.board.created_by_user_id,actor.id);assert.deepEqual(f.writes,[{s:'UPDATE boards SET owner_user_id=?,direct_team_id=?,project_id=?,revision=revision+1 WHERE id=? AND deleted_at IS NULL',a:[null,null,'target-project',id]}]);assert.ok(f.events.includes('lock-board'));assert.ok(f.events.includes('lock-team'));});
test('S07 personal to project and organizational moves use correct mutually exclusive columns',async()=>{for(const source of [{},{direct_team_id:'source',owner_user_id:null},{project_id:'source-project',owner_user_id:null}]){const f=fixture({source}),target={kind:'project',teamId:'target',projectId:'project'};const p=await f.call(target);await f.call({...target,token:p.token},true);assert.deepEqual(f.writes[0].a,[null,null,'project',id]);}});
test('S07 reject source/target access, same scope, wrong project team and team-only target',async()=>{for(const [f,target,status] of [[fixture({sourceAuthorized:false}),dest,403],[fixture({targetRole:'檢視者'}),dest,403],[fixture({source:{project_id:'target-project',owner_user_id:null}}),dest,400],[fixture(),{kind:'project',teamId:'wrong',projectId:'other-project'},400],[fixture(),{kind:'team',teamId:'target'},400]]){await assert.rejects(f.call(target),{status});assert.equal(f.writes.length,0);}});
test('S07 move to personal clears both scope columns and preserves board ID',async()=>{const f=fixture({source:{project_id:'source-project',owner_user_id:null}});const preview=await f.call({kind:'personal'});assert.ok(preview.canMove);await f.call({kind:'personal',token:preview.token},true);assert.deepEqual(f.writes[0].a,[actor.id,null,null,id]);assert.equal(f.board.project_id,null);assert.equal(f.board.direct_team_id,null);});
test('S07 legal accepted and pending guest grants retain rows; conflicting internal recipients block',async()=>{const grants=[{id:'g',email:recipient.email,status:'已接受',permission:'編輯者'},{id:'pending',email:recipient.email,status:'待接受',permission:'檢視者'}];const f=fixture({grants});const p=await f.call();assert.equal(p.retained.invites,2);assert.ok(p.canMove);await f.call({...dest,token:p.token},true);assert.equal(f.writes.length,1);assert.equal(grants.length,2);for(const opts of [{recipientRole:'檢視者'},{sourceRecipientRole:'編輯者',source:{direct_team_id:'source'}},{unknown:true}]){const g=fixture({grants,...opts});const q=await g.call();assert.equal(q.canMove,false);await assert.rejects(g.call({...dest,token:q.token},true),{status:409});assert.equal(g.writes.length,0);}});
test('S07 revalidate changed rules and session inside commit; conflicts roll back',async()=>{const f=fixture({recipientRole:'編輯者'});const p=await f.call();f.allowed.push({email:recipient.email});await assert.rejects(f.call({...dest,token:p.token},true),{code:'BOARD_MOVE_PREVIEW_STALE'});assert.equal(f.writes.length,0);await assert.rejects(f.call(dest,false,async()=>recipient),{status:401});assert.ok(f.events.includes('rollback'));});
test('S07 private project rejects incompatible designated viewer and external role mismatch',async()=>{const t={kind:'project',teamId:'target',projectId:'project'};const f=fixture({allowed:[{email:recipient.email}],recipientRole:'檢視者',privacy:'Private'});assert.equal((await f.call(t)).canMove,false);const g=fixture({grants:[{id:'g',email:recipient.email,permission:'編輯者',status:'已接受'}],recipientProjectRole:'檢視者'});assert.equal((await g.call(t)).canMove,false);});
test('S07 direct team is not personal; team viewer cannot execute, outsider cannot inherit',async()=>{const acl=createTeamBoardAclAdapter({});for(const [role,expected] of [['檢視者',true],[null,false]]){const db={async execute(s){if(s.startsWith('SELECT project_id'))return [[{projectId:null,directTeamId:'target'}]];if(s.includes('FROM boards b'))return [[{teamId:'target',ownerId:'other',creatorId:actor.id,teamRole:role,projectVisibility:'Public',accessMode:'團隊成員皆可存取'}]];if(s.includes('board_member_rules')||s.includes('board_members'))return [[]];throw Error(s);}};const input={boardId:id,userId:recipient.id,email:recipient.email};assert.equal(await acl.authorizeBoard(db,{...input,action:'board:read'}),expected);assert.equal(await acl.authorizeBoard(db,{...input,action:'workflow:execute'}),false);}});
test('S07 HTTP ownership rejects anonymous, wrong origin and switched account before transaction',async()=>{const pool={async execute(s,a){assert.match(s,/account_sessions/);return [a[0].equals(hashSessionToken('s07'))?[actor]:[]];}};const origin='http://localhost:5173';const f=fixture();const server=createServer((req,res)=>void handleBoardOwnershipRequest({req,res,pathname:new URL(req.url,'http://x').pathname,pool,repository:{transaction(){throw Error('unexpected');}},allowedOrigins:new Set([origin])}));await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}/api/boards/${id}/ownership/preview`;try{const send=(headers,expectedAccountId)=>fetch(url,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify({...dest,expectedAccountId})});assert.equal((await send({origin},actor.id)).status,401);assert.equal((await send({origin:'https://invalid.example'},actor.id)).status,403);assert.equal((await send({origin,cookie:'overdrive_account_session=s07'},recipient.id)).status,409);}finally{await new Promise(r=>server.close(r));}});
