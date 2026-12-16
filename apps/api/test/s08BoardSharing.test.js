import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createBoardShareRepository,boardInvitationDays,canManageBoardShare } from '../src/boardModules/boardShareRepository.js';
import { handleBoardSharingRequest,allowsUnverifiedBoardInvitation } from '../src/boardModules/boardSharing.js';
import { createTeamBoardAclAdapter } from '../src/boardModules/teamBoardAcl.js';
import { hashSessionToken } from '../src/accountSessions.js';
import { planLegacyBoardSharing,copyLegacyBoardSharing } from '../scripts/s08LegacySharing.js';
import { s08SchemaContract,s07SchemaContract,checksumFor,assertSchemaVersion } from '../src/schemaContract.js';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const owner={id:'owner-id',email:'owner@invalid.example'}, recipient={id:'recipient-id',email:'recipient@invalid.example'}, other={id:'other-id',email:'other@invalid.example'};
const boardId='board-a', origin='http://localhost:5173';
const inviteInput={email:recipient.email,permission:'檢視者'};
// Strict SQL protocol fixture. Records calls, checks identity/locking parameters, rolls back
// its own model on injected failure. Not a SQL engine, nor evidence of real DB isolation.
function fixture({scope='personal',verified=true,allowDev=false,recipientRole=null,unknown=false,ambiguous=false,sessionChanged=false,failGrant=false,journal}={}){
  const org=scope!=='personal',project=scope==='project';
  const accounts=[{...owner,verified:1},{...recipient,verified:verified?1:0},{...other,verified:1}];
  let state={invites:[],grants:[],rules:[]};let now=100000000;const events=[],writes=[],reads=[];
  const live=i=>i.status==='待接受'&&(i.deadline===null||i.deadline>now);
  const active=g=>g.revoked_at==null;
  const find=i=>state.invites.find(r=>r.id===i);
  const context=id=>({id:boardId,teamId:org?'team-a':null,projectId:project?'project-a':null,directTeamId:scope==='team'?'team-a':null,boardOwnerId:org?null:owner.id,creatorId:owner.id,creatorEmail:owner.email,ownerId:org?owner.id:null,teamRole:org?(id===owner.id?'擁有者':id===recipient.id?recipientRole:null):null,projectVisibility:'Public',accessMode:'團隊成員皆可存取'});
  const pool={async getConnection(){let snap;return {async beginTransaction(){events.push('begin');snap=structuredClone(state);},async commit(){events.push('commit');},async rollback(){events.push('rollback');state=snap;},release(){events.push('release');},execute:pool.execute};},async execute(sql,a=[]){
    const read=r=>[r];const write=()=>{writes.push([sql,a]);return [{affectedRows:1}];};
    reads.push([sql,a]);
    if(sql.startsWith('SELECT id,project_id,direct_team_id FROM boards')){assert.match(sql,/FOR UPDATE/);events.push('board-lock');return read(a[0]===boardId?[{id:boardId,project_id:project?'project-a':null,direct_team_id:scope==='team'?'team-a':null}]:[]);}
    if(sql.startsWith('SELECT id,team_id FROM projects')){events.push('project-lock');return read([{id:'project-a',team_id:'team-a'}]);}
    if(sql.startsWith('SELECT id FROM teams')){events.push('team-lock');return read([{id:'team-a'}]);}
    if(sql.includes('FROM boards b LEFT JOIN user_accounts'))return read(a.at(-1)===boardId?[context(a[1])]:[]);
    if(sql.startsWith('SELECT id,email FROM user_accounts')){assert.match(sql,/FOR UPDATE/);const m=accounts.filter(x=>x.email===a[0]);return read(unknown?[]:ambiguous?[...m,...m]:m);}
    if(sql.startsWith('SELECT u.id,u.email,')){assert.match(sql,/attempts<5/);assert.match(sql,/LOWER\(v.email\)=LOWER\(u.email\)/);return read(accounts.filter(x=>x.id===a[0]));}
    if(sql.startsWith('SELECT 1 FROM board_members'))return read(state.grants.filter(g=>g.board_id===a[0]&&g.user_id===a[1]&&active(g)));
    if(sql.startsWith('SELECT 1 FROM board_invitations'))return read(state.invites.filter(i=>i.board_id===a[0]&&i.invited_user_id===a[1]&&live(i)));
    if(sql.startsWith('SELECT board_id FROM board_invitations'))return read(state.invites.filter(i=>i.id===a[0]&&i.invited_user_id===a[1]));
    if(sql.startsWith('SELECT * FROM board_invitations')){assert.match(sql,/FOR UPDATE/);return read(state.invites.filter(i=>i.id===a[0]&&i.board_id===a[1]&&(a.length===2||(i.invited_user_id===a[2]&&i.email_snapshot===a[3]&&live(i)))));}
    if(sql.startsWith('UPDATE board_invitations SET status=\'已逾期\'')){for(const i of state.invites.filter(i=>i.board_id===a[0]&&i.invited_user_id===a[1]&&i.status==='待接受'&&!live(i)))i.status='已逾期';return write();}
    if(sql.startsWith('INSERT INTO board_invitations')){assert.match(sql,/DATE_ADD\(CURRENT_TIMESTAMP\(3\),INTERVAL \? DAY\)/);state.invites.push({id:a[0],board_id:a[1],invited_user_id:a[2],email_snapshot:a[3],invited_by_user_id:a[4],role:a[5],deadline:a[6]===null?null:now+a[6]*86400000,status:'待接受'});return write();}
    if(sql.startsWith("UPDATE board_invitations SET status='已接受'")){const i=find(a[1]);if(!live(i))return [{affectedRows:0}];i.status='已接受';i.verification_deferred_at=a[0]?now:null;return write();}
    if(sql.startsWith("UPDATE board_invitations SET status='已拒絕'")){const i=find(a[0]);if(!live(i))return [{affectedRows:0}];i.status='已拒絕';return write();}
    if(sql.startsWith("UPDATE board_invitations SET status='已撤銷'")){const i=find(a[0]);if(!live(i))return [{affectedRows:0}];i.status='已撤銷';return write();}
    if(sql.startsWith('UPDATE board_invitations SET role=')){const i=find(a[1]);if(!live(i))return [{affectedRows:0}];i.role=a[0];return write();}
    if(sql.startsWith('INSERT INTO board_members')){if(failGrant)throw Error('injected write failure');state.grants=state.grants.filter(g=>!(g.board_id===a[0]&&g.user_id===a[1]));state.grants.push({board_id:a[0],user_id:a[1],source_invitation_id:a[2],role:a[3],revoked_at:null});return write();}
    if(sql.startsWith('UPDATE board_members SET ')){const remove=sql.includes('SET revoked_at'),v=remove?a:a.slice(1);const g=state.grants.find(x=>x.board_id===v[0]&&x.user_id===v[1]&&x.source_invitation_id===v[2]&&active(x));if(!g)return [{affectedRows:0}];if(remove)g.revoked_at=now;else g.role=a[0];return write();}
    if(sql.includes('FROM board_member_rules r JOIN'))return read(state.rules.map(r=>({userId:r[1],email:accounts.find(a=>a.id===r[1])?.email,is_allowed:r[2],permission:r[3]})));
    if(sql.includes('FROM team_members m JOIN user_accounts'))return read([{userId:owner.id,email:owner.email,role:'擁有者'},...(recipientRole?[{userId:recipient.id,email:recipient.email,role:recipientRole}]:[])]);
    if(sql.includes('FROM board_invitations i JOIN user_accounts'))return read(state.invites.filter(i=>live(i)||state.grants.some(g=>active(g)&&g.source_invitation_id===i.id)).map(i=>({id:i.id,email:accounts.find(a=>a.id===i.invited_user_id)?.email,permission:state.grants.find(g=>active(g)&&g.source_invitation_id===i.id)?.role??i.role,status:i.status})));
    if(sql.includes('FROM board_invitations i JOIN boards b'))return read(state.invites.filter(i=>i.invited_user_id===a[0]&&i.email_snapshot===a[1]&&live(i)));
    if(sql.startsWith('INSERT INTO board_access_settings'))return write();
    if(sql.startsWith('DELETE FROM board_member_rules')){state.rules=[];return write();}
    if(sql.startsWith('INSERT INTO board_member_rules')){state.rules.push(a);return write();}
    throw Error(`Unexpected SQL: ${sql}`);
  }};
  return {repo:createBoardShareRepository(pool,{allowUnverifiedInvitation:allowDev,journal,checkSession:sessionChanged?async()=>other:undefined}),pool,accounts,events,writes,reads,get state(){return state;},advance:days=>{now+=days*86400000;}};
}
test('S08 five invite durations; default 24h and forever NULL, no invalid option',async()=>{
  for(const [value,days] of [[undefined,1],['24h',1],['3d',3],['7d',7],['30d',30],['forever',null]]){
    assert.equal(boardInvitationDays(value),days);const f=fixture();await f.repo.invite(owner,boardId,{...inviteInput,duration:value});assert.equal(f.writes.find(([sql])=>sql.startsWith('INSERT INTO board_invitations'))[1].at(-1),days);assert.equal(f.state.grants.length,0);
  }
  for(const value of ['0d','2h',0,null,'__proto__'])assert.throws(()=>boardInvitationDays(value),{status:400});
});
test('S08 all three scopes allow legal manager to invite a registered member and lock target scope',async()=>{
  for(const scope of ['personal','team','project']){const f=fixture({scope});const {id}=await f.repo.invite(owner,boardId,inviteInput);assert.equal(f.state.invites[0].id,id);assert.deepEqual(f.events,['begin','board-lock',...(scope==='project'?['project-lock']:[]),...(scope!=='personal'?['team-lock']:[]),'commit','release']);assert.equal(f.state.invites[0].invited_user_id,recipient.id);assert.equal((await f.repo.inbox(recipient)).length,1);assert.equal((await f.repo.inbox(other)).length,0);}
});
test('S08 deny outsider manager, self, unknown/ambiguous account, internal member, elevated role and switched session',async()=>{
  for(const [opts,actor,input,status] of [[{},other,inviteInput,403],[{},owner,{...inviteInput,email:owner.email},400],[{unknown:true},owner,inviteInput,400],[{ambiguous:true},owner,inviteInput,400],[{scope:'project',recipientRole:'檢視者'},owner,inviteInput,409],[{},owner,{...inviteInput,permission:'擁有者'},400],[{sessionChanged:true},owner,inviteInput,401]]){const f=fixture(opts);await assert.rejects(f.repo.invite(actor,boardId,input),{status});assert.equal(f.state.invites.length,0);assert.equal(f.state.grants.length,0);}
});
test('S08 pending duplicate does not replace ID/role/deadline; expired pending can be reissued',async()=>{
  const f=fixture();const {id}=await f.repo.invite(owner,boardId,inviteInput);const original=structuredClone(f.state.invites[0]);await assert.rejects(f.repo.invite(owner,boardId,{...inviteInput,duration:'forever',permission:'編輯者'}),{status:409});assert.deepEqual(f.state.invites,[original]);f.advance(2);await assert.rejects(f.repo.respond(recipient,id,true),{status:404});const {id:newId}=await f.repo.invite(owner,boardId,{...inviteInput,duration:'forever'});assert.notEqual(newId,id);assert.equal(f.state.invites[0].status,'已逾期');assert.equal(f.state.invites[1].deadline,null);
});
test('S08 acceptance checks ID + email + state + ownership, grant survives invitation deadline',async()=>{
  const f=fixture();const {id}=await f.repo.invite(owner,boardId,inviteInput);
  await assert.rejects(f.repo.respond({...other,email:recipient.email},id,true),{status:404});await assert.rejects(f.repo.respond({...recipient,email:'changed@invalid.example'},id,true),{status:404});
  await f.repo.respond(recipient,id,true);assert.deepEqual(f.state.grants,[{board_id:boardId,user_id:recipient.id,source_invitation_id:id,role:'檢視者',revoked_at:null}]);assert.equal(f.state.invites[0].status,'已接受');assert.equal(f.state.invites[0].verification_deferred_at,null);
  await assert.rejects(f.repo.respond(recipient,id,true),{status:404});f.advance(30);assert.equal((await f.repo.sharing(owner,boardId)).guests[0].status,'已接受');await assert.rejects(f.repo.invite(owner,boardId,inviteInput),{status:409});
});
test('S08 development deferred verification is explicit, audit timestamp is recorded, no member verification write',async()=>{
  for(const allowDev of [false,true]){const f=fixture({verified:false,allowDev});const {id}=await f.repo.invite(owner,boardId,inviteInput);if(!allowDev){await assert.rejects(f.repo.respond(recipient,id,true),{status:403});assert.equal(f.state.grants.length,0);}else{await f.repo.respond(recipient,id,true);assert.ok(f.state.invites[0].verification_deferred_at);assert.equal(f.state.grants.length,1);}assert.ok(!f.writes.some(([s])=>/UPDATE user_accounts|UPDATE account_login_verifications/.test(s)));}
  const env={NODE_ENV:'development',API_BIND_HOST:'127.0.0.1',OVERDRIVE_UNVERIFIED_BOARD_INVITE_DEV:'1'},req={headers:{host:'localhost:8787',origin},socket:{remoteAddress:'127.0.0.1'}};
  assert.equal(allowsUnverifiedBoardInvitation(env,{...req,headers:{host:req.headers.host}}),false);
  assert.equal(allowsUnverifiedBoardInvitation(env,req),true);for(const change of [{NODE_ENV:'production'},{API_BIND_HOST:'0.0.0.0'},{OVERDRIVE_UNVERIFIED_BOARD_INVITE_DEV:'0'}])assert.equal(allowsUnverifiedBoardInvitation({...env,...change},req),false);
  assert.equal(allowsUnverifiedBoardInvitation({NODE_ENV:'development',OVERDRIVE_UNVERIFIED_TEAM_INVITE_DEV:'1'},req),false);for(const headers of [{...req.headers,'x-forwarded-for':'127.0.0.1'},{...req.headers,'ngrok-skip-browser-warning':'x'},{...req.headers,origin:'https://public.invalid'},{...req.headers,host:'public.invalid'}])assert.equal(allowsUnverifiedBoardInvitation(env,{...req,headers}),false);
});
test('S08 transaction rolls back accepted state on grant failure',async()=>{const f=fixture({failGrant:true});const {id}=await f.repo.invite(owner,boardId,inviteInput);await assert.rejects(f.repo.respond(recipient,id,true),/injected write failure/);assert.equal(f.state.invites[0].status,'待接受');assert.equal(f.state.grants.length,0);assert.ok(f.events.includes('rollback'));});
test('S08 reject/cancel never grant, role change and revoke target immutable current grant; stale invite cannot alter regrant',async()=>{
 const f=fixture();let {id}=await f.repo.invite(owner,boardId,inviteInput);await f.repo.respond(recipient,id,false);assert.equal(f.state.invites[0].status,'已拒絕');assert.equal(f.state.grants.length,0);await assert.rejects(f.repo.respond(recipient,id,true),{status:404});
 ({id}=await f.repo.invite(owner,boardId,inviteInput));await f.repo.change(owner,boardId,id,undefined,true);assert.equal(f.state.invites[1].status,'已撤銷');await assert.rejects(f.repo.respond(recipient,id,true),{status:404});
 ({id}=await f.repo.invite(owner,boardId,inviteInput));await f.repo.change(owner,boardId,id,'編輯者',false);await f.repo.respond(recipient,id,true);await f.repo.change(owner,boardId,id,'檢視者',false);assert.equal(f.state.grants[0].role,'檢視者');assert.equal(f.state.invites[2].role,'編輯者');await f.repo.change(owner,boardId,id,undefined,true);assert.ok(f.state.grants[0].revoked_at);assert.equal(f.state.invites[2].status,'已接受');
 const fresh=await f.repo.invite(owner,boardId,inviteInput);await f.repo.respond(recipient,fresh.id,true);await assert.rejects(f.repo.change(owner,boardId,id,'編輯者',false),{status:404});assert.equal(f.state.grants[0].source_invitation_id,fresh.id);assert.equal(f.state.grants[0].role,'檢視者');
});
test('S08 internal rule save uses exact member IDs and cannot grant outsider or overwrite direct shares',async()=>{const f=fixture({scope:'project',recipientRole:'檢視者'});await f.repo.updateRules(owner,boardId,{accessMode:'僅限指定成員',allowedMemberIds:[recipient.id],memberPermissions:[{userId:recipient.id,permission:'編輯者'}]});assert.deepEqual(f.state.rules,[[boardId,recipient.id,1,'編輯者'],[boardId,owner.id,1,null]]);await assert.rejects(f.repo.updateRules(owner,boardId,{accessMode:'僅限指定成員',allowedMemberIds:[other.id],memberPermissions:[]}),{status:400});assert.equal(f.state.rules.length,2);assert.equal(f.state.grants.length,0);await assert.rejects(f.repo.updateRules(owner,boardId,{accessMode:'團隊成員皆可存取',allowedMembers:[recipient.email],memberPermissions:[]}),{status:400});});
test('S08 personal direct grants list and authorize by stable ID (not reused email), viewer/edit/delete distinction',async()=>{
 const acl=createTeamBoardAclAdapter({});let permission='檢視者';const calls=[];
 const db={async execute(s,a){calls.push([s,a]);if(s.startsWith('SELECT project_id'))return [[{projectId:null,directTeamId:null}]];if(s.includes('owner_user_id = ?')&&s.includes('FROM boards WHERE'))return [a[1]===owner.id?[{id:boardId}]:[]];if(s.includes('FROM boards b')&&s.includes('owner_user_id = ?')&&s.includes('b.project_id IS NULL'))return [a[0]===owner.id?[{id:boardId,accessRole:'owner'}]:[]];if(s.includes('FROM board_members i JOIN boards'))return [a[0]===recipient.id&&permission?[{id:boardId,projectId:null,directTeamId:null,creatorId:owner.id}]:[]];if(s.includes('FROM boards b LEFT JOIN projects'))return [[]];if(s.includes('SELECT role AS permission FROM board_members'))return [a[1]===recipient.id&&permission?[{permission}]:[]];throw Error(s);}};
 const r={boardId,userId:recipient.id,email:'changed@invalid.example'};assert.equal(await acl.getBoardRole(db,r),'guest-viewer');assert.equal(await acl.authorizeBoard(db,{...r,action:'board:read'}),true);assert.equal(await acl.authorizeBoard(db,{...r,action:'board:edit'}),false);assert.equal(await acl.authorizeBoard(db,{...r,action:'board:delete'}),false);const list=await acl.listBoards(db,r);assert.equal(list.length,1);assert.equal(list[0].isDirectShare,true);assert.equal(list[0].canMove,false);
 assert.equal(await acl.authorizeBoard(db,{...r,userId:other.id,email:recipient.email,action:'board:read'}),false);permission='編輯者';assert.equal(await acl.authorizeBoard(db,{...r,action:'workflow:execute'}),true);permission=null;assert.equal(await acl.authorizeBoard(db,{...r,action:'board:read'}),false);assert.ok(calls.every(([s])=>!s.includes('board_team_guest_invitations')));
});
test('S08 original management boundary does not confer manage to external editors',()=>{for(const [b,id,expected] of [[{boardOwnerId:owner.id},owner.id,true],[{boardOwnerId:owner.id},recipient.id,false],[{teamId:'t',creatorId:owner.id,teamRole:'檢視者',projectVisibility:'Public'},owner.id,true],[{teamId:'t',creatorId:owner.id,projectMemberSource:'external',projectRole:'編輯者'},owner.id,false],[{teamId:'t',ownerId:owner.id},owner.id,true]])assert.equal(canManageBoardShare(b,id),expected);});
test('S08 HTTP requires cookie, origin, expectedAccountId; routes all mutations and rechecks after successful commit only',async()=>{
 const calls=[],rechecks=[];const pool={async execute(s,a){assert.match(s,/account_sessions/);return [a[0].equals(hashSessionToken('s08'))?[owner]:[]];}};
 const repo=new Proxy({}, {get:(_,name)=>async(...args)=>{calls.push([name,args]);if(name==='inbox')return [];if(name==='sharing')return {guests:[]};return {ok:true,boardId,accessChanged:name==='change'};}});
 const server=createServer((req,res)=>void handleBoardSharingRequest({req,res,pathname:new URL(req.url,'http://x').pathname,pool,allowedOrigins:new Set([origin]),repository:repo,rooms:{recheckBoardAccess:id=>rechecks.push(id)}}));await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;const headers={cookie:'overdrive_account_session=s08',origin,'content-type':'application/json'};
 try{const send=(path,method='GET',body={},h=headers)=>fetch(base+path,{method,headers:h,...(method==='GET'?{}:{body:JSON.stringify(body)})});assert.equal((await send('/api/board-guest-invitations','GET',{},{})).status,401);assert.equal((await send(`/api/boards/${boardId}/guests`,'POST',{expectedAccountId:owner.id},{...headers,origin:'https://bad.invalid'})).status,403);assert.equal((await send(`/api/boards/${boardId}/guests`,'POST',{expectedAccountId:other.id})).status,409);assert.equal(calls.length,0);assert.equal(rechecks.length,0);
  for(const [path,method,op] of [[`/api/boards/${boardId}/sharing`,'GET','sharing'],[`/api/boards/${boardId}/sharing`,'PUT','updateRules'],[`/api/boards/${boardId}/guests`,'POST','invite'],[`/api/boards/${boardId}/guests/i`,'PUT','change'],[`/api/boards/${boardId}/guests/i`,'DELETE','change'],['/api/board-guest-invitations','GET','inbox'],['/api/board-guest-invitations/i/accept','POST','respond'],['/api/board-guest-invitations/i/reject','POST','respond']]){const r=await send(path,method,{expectedAccountId:owner.id});assert.ok(r.ok,`${method} ${path}`);assert.equal((await r.json()).accountId,owner.id);assert.equal(calls.at(-1)[0],op);assert.equal(calls.at(-1)[1][0].id,owner.id);}
  assert.equal(rechecks.length,3);
 }finally{await new Promise(r=>server.close(r));}
});
test('S08 legacy copy requires explicit board/email/ID mapping, preserves original acceptance and deadline, no fabricated inviter',async()=>{
 const old={id:'legacy-invite',board_id:boardId,email:recipient.email,team_id:'team-a',permission:'檢視者',status:'已接受',created_at:'2020-01-01 00:00:00',expires_at:'2020-01-02 00:00:00',accepted_at:'2020-01-01 12:00:00'};const writes=[];
 const db={async execute(s,a){if(s.includes('FROM board_allowed_members'))return [[old]];if(s.includes('FROM board_member_permissions'))return [[old]];if(s.includes('FROM board_team_guest_invitations'))return [[old]];if(s.includes('FROM user_accounts'))return [[recipient]];if(s.startsWith('INSERT')){writes.push([s,a]);return [{affectedRows:1}];}throw Error(s);}};
 const missing=await planLegacyBoardSharing(db,[]);assert.ok(missing.issues.length);await assert.rejects(copyLegacyBoardSharing(db,missing));assert.equal(writes.length,0);
 const plan=await planLegacyBoardSharing(db,[{boardId,email:recipient.email,userId:recipient.id}]);assert.equal(plan.issues.length,0);assert.equal(plan.rules.length,1);assert.equal(plan.rules[0].is_allowed,1);assert.equal(plan.rules[0].role_override,'檢視者');await copyLegacyBoardSharing(db,plan);assert.equal(writes.length,3);assert.match(writes[1][0],/NULL,\?,\?,'legacy'/);assert.deepEqual(writes[2][1],[boardId,recipient.id,old.id,old.permission,old.accepted_at,old.accepted_at]);assert.equal(writes[1][1][7],old.expires_at);
 old.accepted_at=null;assert.ok((await planLegacyBoardSharing(db,[{boardId,email:recipient.email,userId:recipient.id}])).issues.length);old.accepted_at='2020-01-01';old.team_id=null;assert.ok((await planLegacyBoardSharing(db,[{boardId,email:recipient.email,userId:recipient.id}])).issues.length);
});
test('S08 schema keeps every S07 table byte-equivalent and exact historical ledger; migration refuses apply without explicit review',async()=>{
 assert.equal(s08SchemaContract.tables.length,30);assert.deepEqual(s08SchemaContract.tables.slice(0,27),s07SchemaContract.tables);
 const rows=[{version:s07SchemaContract.version,checksum:checksumFor(s07SchemaContract)},{version:s08SchemaContract.version,checksum:checksumFor(s08SchemaContract)}];await assertSchemaVersion({async query(s){return [s.includes('FROM schema_migrations')?rows:[]];}},{contract:s08SchemaContract});
 const script=fileURLToPath(new URL('../scripts/migrateS08.js',import.meta.url));assert.throws(()=>execFileSync(process.execPath,[script,'--database=isolated','--apply'],{env:{...process.env,MYSQL_DATABASE:'isolated'},stdio:'pipe'}),e=>String(e.stderr).includes('--writers-stopped'));
});

test('S09 journal failure rolls back invitation mutation; append occurs before commit',async()=>{
 let f,fail=true;const calls=[];
 const journal={async capture(db,type,id){assert.equal(type,'board');assert.equal(id,boardId);calls.push('capture');return {state:[],audience:[owner.id]};},async append(db,e){assert.equal(e.action,'board.invitation.created');assert.equal(f.events.at(-1),'board-lock');assert.equal(f.state.invites.length,1);calls.push('append');if(fail)throw Error('journal failed');}};
 f=fixture({journal});await assert.rejects(f.repo.invite(owner,boardId,inviteInput),/journal failed/);assert.equal(f.state.invites.length,0);assert.ok(f.events.includes('rollback'));assert.ok(!f.events.includes('commit'));fail=false;await f.repo.invite(owner,boardId,inviteInput);assert.equal(f.state.invites.length,1);assert.deepEqual(calls,['capture','append','capture','append']);assert.equal(f.events.at(-2),'commit');
});
