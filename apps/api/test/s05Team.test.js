import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createTeamRepository, teamVerifiedEmailSql, invitationDays } from '../src/teamRepository.js';
import { handleTeamRequest } from '../src/teamHttpApi.js';
import { hashSessionToken } from '../src/accountSessions.js';
import { createTeamBoardAclAdapter } from '../src/boardModules/teamBoardAcl.js';
import { schemaContract } from '../src/schemaContract.js';
const owner={id:'owner-id',email:'owner@example.invalid'}, viewer={id:'viewer-id',email:'viewer@example.invalid'}, other={id:'other-id',email:'other@example.invalid'};
// SQL protocol fixture: every unrecognized query fails. It is not a MySQL implementation.
function fixture({names=[],memberRole='檢視者',project=false,inviteVerified=true,invitedUserId=viewer.id,inviteStatus='pending',duplicate=false,existingMember=false,expired=false,projectOwner=false,directBoard=false,failWrite}={}) {
 const writes=[],events=[];
 const pool={async getConnection(){return {async beginTransaction(){events.push('begin');},async commit(){events.push('commit');},async rollback(){events.push('rollback');},release(){events.push('release');},execute:pool.execute};},async execute(sql,params){
   if(sql==='SET TRANSACTION ISOLATION LEVEL READ COMMITTED')return [[]];
   if(sql==='SELECT id,name FROM teams WHERE owner_user_id=?'){assert.equal(params[0],owner.id);return [names];}
   if(sql==='SELECT id FROM user_accounts WHERE id=? FOR UPDATE')return [[owner]];
   if(sql.startsWith('SELECT id, owner_user_id FROM teams')){events.push('lock-team');return [[{id:'team',owner_user_id:owner.id}]];}
   if(sql.startsWith('SELECT role FROM team_members'))return [params[1]===owner.id?[{role:'擁有者'}]:params[1]===viewer.id&&memberRole?[{role:memberRole}]:[]];
   if(sql.startsWith('SELECT id FROM boards WHERE direct_team_id'))return [directBoard?[{id:'b'}]:[]];
   if(sql.startsWith('SELECT id FROM projects'))return [(sql.includes('owner_user_id')?projectOwner:project)?[{id:'p'}]:[]];
   if(sql.startsWith('SELECT id FROM user_accounts'))return [params[0]===viewer.email?[{id:viewer.id}]:[]];
   if(sql.startsWith('SELECT 1 FROM team_members'))return [existingMember?[{1:1}]:[]];
   if(sql.startsWith('SELECT 1 FROM team_invitations'))return [duplicate?[{1:1}]:[]];
   if(sql.startsWith('SELECT role FROM team_invitations')){
    assert.match(sql,/team_id=\? AND id=\? AND status='pending'.*expires_at>CURRENT_TIMESTAMP.*FOR UPDATE$/);
    return [inviteStatus==='pending'&&!expired&&params[0]==='team'&&params[1]==='invite'?[{role:'檢視者'}]:[]];
   }
   if(sql.startsWith('SELECT team_id FROM team_invitations'))return [[{team_id:'team'}]];
   if(sql.startsWith('SELECT i.*,u.email')){assert.match(sql,/FOR UPDATE/);assert.match(sql,/expires_at>CURRENT_TIMESTAMP/);return [inviteStatus==='pending'&&!expired?[{id:'invite',team_id:'team',invitee_email:viewer.email,invited_user_id:invitedUserId,current_email:params[0]===viewer.id?viewer.email:other.email,email_verified:inviteVerified,role:'檢視者'}]:[]];}
   if(sql.startsWith('SELECT m.board_id AS boardId'))return [[]];
   if(sql.startsWith('SELECT i.id,i.invited_by_user_id AS userId')){
     assert.match(sql,/FROM (project|board)_invitations i JOIN/);
     assert.match(sql,/i\.invited_by_user_id IN \(\?\)/);
     assert.deepEqual(params,['team',viewer.id]);
     return [[]];
   }
   if(/^\s*(INSERT|UPDATE|DELETE)/.test(sql)){writes.push({sql,params});if(failWrite?.test(sql))throw Error('simulated child revocation failure');return [{affectedRows:1}];}
   throw Error('Unexpected SQL: '+sql);
 }};
 return {repo:createTeamRepository(pool),pool,writes,events};
}
test('S05 create uses transaction, server member ID and atomic invitation queue; ignores client owner',async()=>{
 const f=fixture();const {id}=await f.repo.create(owner,{name:' Team ',ownerUserId:other.id,invitations:[{email:viewer.email}]});
 assert.match(id,/^[a-f0-9-]{36}$/);assert.deepEqual(f.events,['begin','commit','release']);
 assert.deepEqual(f.writes[0].params,[id,'Team',owner.email,owner.id]);assert.deepEqual(f.writes[1].params,[id,owner.email,'擁有者',owner.id]);
 const invite=f.writes.find(x=>x.sql.startsWith('INSERT INTO team_invitations'));assert.deepEqual(invite.params.slice(1),[id,owner.id,viewer.id,viewer.email,'檢視者',7]);
});
test('S05 duplicate invitation rolls back; self-invite and role escalation rejected',async()=>{
 for(const [options,input] of [[{duplicate:true},{email:viewer.email}],[{}, {email:owner.email}],[{}, {email:viewer.email,role:'擁有者'}]]){
  const f=fixture(options);await assert.rejects(f.repo.create(owner,{name:'team',invitations:[input]}));assert.ok(f.events.includes('rollback'));assert.ok(!f.events.includes('commit'));
 }
});
test('S05 team rename allowed only managers; viewer and cross-team outsider cannot mutate',async()=>{
 for(const actor of [viewer,other]){const f=fixture();await assert.rejects(f.repo.update(actor,'team',{name:'New'}),e=>e.status===(actor===viewer?403:404));assert.equal(f.writes.length,0);}
 const f=fixture();await f.repo.update(owner,'team',{name:'New'});assert.deepEqual(f.writes[0].params,['New','team']);assert.ok(f.events.includes('lock-team'));
});
test('S05 delete refuses team with a project and requires owner; empty team may be deleted',async()=>{
 const f=fixture({project:true});await assert.rejects(f.repo.remove(owner,'team'),{status:409});assert.equal(f.writes.length,0);
 const g=fixture({memberRole:'admin'});await assert.rejects(g.repo.remove(viewer,'team'),{status:403});assert.equal(g.writes.length,0);
 const h=fixture();await h.repo.remove(owner,'team');assert.match(h.writes[0].sql,/DELETE FROM teams WHERE id=\?/);
});
test('S05 member mutations cannot change owner, manager, own role or grant owner; owner can update/remove ordinary member',async()=>{
 const f=fixture();await assert.rejects(f.repo.memberChange(owner,'team',owner.id,'檢視者'),{status:403});await assert.rejects(f.repo.memberChange(owner,'team',viewer.id,'擁有者'),{status:400});
 await assert.rejects(f.repo.memberChange(viewer,'team',viewer.id,'編輯者'),{status:403});
 await f.repo.memberChange(owner,'team',viewer.id,'編輯者');await f.repo.memberChange(owner,'team',viewer.id,undefined,true);
 assert.equal(f.writes.length,10);
 assert.deepEqual(f.writes[0].params,['編輯者','team',viewer.id]);
 assert.match(f.writes[1].sql,/SET pm.source='external'/);
 assert.match(f.writes[2].sql,/DELETE pm FROM project_members/);
 assert.doesNotMatch(f.writes[2].sql,/pm\.source='team'/);
 assert.match(f.writes[3].sql,/role_override='blocked'/);
 assert.match(f.writes[4].sql,/UPDATE board_members.*revoked_at/s);
 assert.match(f.writes[5].sql,/UPDATE board_invitations.*pending_slot=NULL/s);
 assert.match(f.writes[6].sql,/UPDATE project_invitations.*pending_slot=NULL/s);
 assert.match(f.writes[7].sql,/UPDATE board_access_requests.*status='cancelled'/s);
 assert.match(f.writes[8].sql,/UPDATE team_invitations.*status='revoked'/s);
 assert.match(f.writes[9].sql,/DELETE FROM team_members/);
 const g=fixture({memberRole:'admin'});await assert.rejects(g.repo.memberChange(owner,'team',viewer.id,'檢視者'),{status:403});
});
test('removing a team member revokes descendant grants, requests and invitations atomically',async()=>{
 const f=fixture();await f.repo.memberChange(owner,'team',viewer.id,undefined,true);
 assert.deepEqual(f.events,['begin','lock-team','commit','release']);
 assert.equal(f.writes.length,9);
 assert.match(f.writes[0].sql,/SET pm.source='external'/);
 assert.match(f.writes[1].sql,/pm\.role<>'blocked'/);
 assert.match(f.writes[2].sql,/role_override='blocked'/);
 assert.match(f.writes[3].sql,/m\.revoked_at=CURRENT_TIMESTAMP/);
 assert.match(f.writes[4].sql,/i\.status='已撤銷'.*i\.pending_slot=NULL/s);
 assert.match(f.writes[5].sql,/i\.status='revoked'.*i\.pending_slot=NULL/s);
 assert.match(f.writes[6].sql,/r\.status='cancelled'.*r\.pending_slot=NULL/s);
 assert.equal(f.writes.at(-1).sql,'DELETE FROM team_members WHERE team_id=? AND user_id=?');
 const failed=fixture({failWrite:/UPDATE project_invitations/});
 await assert.rejects(failed.repo.memberChange(owner,'team',viewer.id,undefined,true),/simulated child revocation failure/);
 assert.deepEqual(failed.events,['begin','lock-team','rollback','release']);
 assert.ok(!failed.writes.some(write=>write.sql.startsWith('DELETE FROM team_members')));
});
test('S05 acceptance checks recipient, current email, legacy email ownership and pending status, then commits membership and response together',async()=>{
 const f=fixture();await f.repo.respond(viewer,'invite',true);assert.deepEqual(f.writes.map(x=>x.params),[[viewer.id,'team'],[viewer.id,'team'],[viewer.id,'team'],[viewer.id,'team'],['team',viewer.email,'檢視者',viewer.id],['accepted',viewer.id,'invite']]);assert.deepEqual(f.events,['begin','lock-team','commit','release']);
 for(const [opts,actor,status] of [[{},other,404],[{inviteStatus:'accepted'},viewer,404],[{existingMember:true},viewer,409],[{invitedUserId:null,inviteVerified:false},viewer,404]]){
  const g=fixture(opts);await assert.rejects(g.repo.respond(actor,'invite',true),{status});assert.equal(g.writes.length,0);assert.ok(g.events.includes('rollback'));
 }
 const g=fixture({invitedUserId:null});await g.repo.respond(viewer,'invite',true);assert.equal(g.writes[4].params.at(-1),viewer.id);
 assert.match(g.writes[1].sql,/role_override='blocked'/);
 assert.match(g.writes[1].sql,/pm\.source='external'/);
 assert.match(teamVerifiedEmailSql,/attempts<5/);assert.match(teamVerifiedEmailSql,/LOWER\(v.email\)=LOWER\(u.email\)/);assert.match(teamVerifiedEmailSql,/consumed_at<=v.expires_at/);
});
test('a stale team invitation cannot be accepted or rejected before reviewing its new role',async()=>{
 const f=fixture();
 for(const accept of [true,false]){
   await assert.rejects(f.repo.respond(viewer,'invite',accept,'編輯者'),{status:409});
   assert.equal(f.writes.length,0);
 }
 await f.repo.respond(viewer,'invite',true,'檢視者');
 assert.deepEqual(f.writes.at(-2).params,['team',viewer.email,'檢視者',viewer.id]);
});
test('team invitation role edits require the current role, a manager and a live invitation',async()=>{
 const f=fixture(), edit={role:'編輯者',expectedRole:'檢視者'};
 await f.repo.editInvitationRole(owner,'team','invite',edit);
 assert.equal(f.writes.length,1);
 assert.match(f.writes[0].sql,/^UPDATE team_invitations SET role=\? WHERE team_id=\? AND id=\? AND status='pending'.*expires_at>CURRENT_TIMESTAMP/);
 assert.deepEqual(f.writes[0].params,['編輯者','team','invite']);
 assert.deepEqual(f.events,['begin','lock-team','commit','release']);
 for(const [options,actor,body,status] of [
   [{},viewer,edit,403],[{},other,edit,404],[{},owner,{...edit,role:'擁有者'},400],
   [{},owner,{role:'編輯者'},400],[{},owner,{...edit,expectedRole:'編輯者'},409],
   [{expired:true},owner,edit,404],[{inviteStatus:'accepted'},owner,edit,404],
   [{inviteStatus:'revoked'},owner,edit,404],[{inviteStatus:'rejected'},owner,edit,404],
 ]){
   const g=fixture(options);
   await assert.rejects(g.repo.editInvitationRole(actor,'team','invite',body),{status});
   assert.equal(g.writes.length,0);
 }
});
test('S05 rejection and revoke do not create membership',async()=>{
 const f=fixture({inviteVerified:false});await f.repo.respond(viewer,'invite',false);assert.equal(f.writes.length,1);assert.equal(f.writes[0].params[0],'rejected');
 await f.repo.revoke(owner,'team','invite');assert.match(f.writes[1].sql,/status='revoked'/);
});
test('S05 roster and list query scope uses current member ID, not old email snapshot',async()=>{
 const queries=[];const p={async execute(s,a){queries.push([s,a]);if(s.includes('FROM teams t JOIN user_accounts'))return [[{id:'team',ownerUserId:owner.id,role:'擁有者',createdAt:new Date(1)}]];if(s.includes('FROM team_members m JOIN user_accounts'))return [[{userId:owner.id,email:'new@example.invalid',name:'owner',role:'擁有者',createdAt:new Date(2)}]];if(s.includes('FROM projects p LEFT JOIN project_members'))return [[]];throw Error(s);}};
 const teams=await createTeamRepository(p).list(owner);assert.equal(teams[0].members[0].email,'new@example.invalid');assert.ok(teams[0].canDelete);assert.deepEqual(queries[0][1],[owner.id,owner.id]);for(const [s,a] of queries.slice(1)){assert.match(s,/m.user_id=\?/);assert.deepEqual(a,s.includes('project_members')?[owner.id,owner.id,'team',owner.id]:['team',owner.id,'team',owner.id]);}
});
test('team list labels the current actor by effective team role', async () => {
  for (const [actor,role,accessRole] of [
    [owner,null,'擁有者'],[viewer,'編輯者','編輯者'],[viewer,'檢視者','檢視者'],[viewer,'admin','編輯者'],
  ]) {
    const pool = {async execute(sql) {
      return [sql.includes('FROM teams t JOIN user_accounts') ?
        [{id:'team',ownerUserId:owner.id,role,createdAt:new Date(1)}] : []];
    }};
    const [team] = await createTeamRepository(pool).list(actor);
    assert.equal(team.accessRole,accessRole);
  }
});
test('S05 HTTP cookie, origin, expected-account binding, CRUD and invitation routing',async()=>{
 const requests=[];const fakeRepo=new Proxy({}, {get:(_,name)=>async(...args)=>{requests.push([name,args]);return name==='list'?[{id:'team',members:[]}]:name==='inbox'?[]:{ok:true};}});
 const pool={async execute(s,a){assert.match(s,/FROM account_sessions/);return [a[0].equals(hashSessionToken('s05'))?[owner]:[]];}};
 const origin='http://localhost:5173';const server=createServer((req,res)=>void handleTeamRequest({req,res,pool,pathname:new URL(req.url,'http://x').pathname,allowedOrigins:new Set([origin]),repository:fakeRepo}));await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 const headers={cookie:'overdrive_account_session=s05',origin,'content-type':'application/json'};
 try{
  assert.equal((await fetch(base+'/api/teams')).status,401);
  const post=(path,body,h=headers,method='POST')=>fetch(base+path,{method,headers:h,body:JSON.stringify(body)});
  assert.equal((await post('/api/teams',{expectedAccountId:owner.id},{...headers,origin:'https://bad.invalid'})).status,403);
  const mismatch=await post('/api/teams',{expectedAccountId:other.id});
  assert.equal(mismatch.status,409);assert.equal((await mismatch.json()).code,'TEAM_SESSION_CHANGED');assert.equal(requests.length,0);
  assert.equal((await(await fetch(base+'/api/teams',{headers})).json()).accountId,owner.id);
  const editPath='/api/teams/team/invitations/invite';
  const editBody={expectedAccountId:owner.id,role:'編輯者',expectedRole:'檢視者'};
  assert.equal((await post(editPath,{...editBody,expectedAccountId:other.id},headers,'PATCH')).status,409);
  assert.equal((await post(editPath,editBody,{...headers,origin:'https://bad.invalid'},'PATCH')).status,403);
  assert.equal((await post(editPath,editBody,headers,'PATCH')).status,200);
  const [editAction,[editor,...editArgs]]=requests.at(-1);
  assert.equal(editor.id,owner.id);
  assert.equal(editAction,'editInvitationRole');
  assert.deepEqual(editArgs,['team','invite',editBody]);
  assert.equal((await post('/api/team-invitations/invite/accept',{expectedAccountId:owner.id,expectedRole:'檢視者'})).status,200);
  assert.deepEqual(requests.at(-1)[1].slice(1),['invite',true,'檢視者',undefined]);
  assert.equal((await post('/api/team-invitations/invite/accept',{expectedAccountId:owner.id,expectedRole:'檢視者',expectedJoinImpact:'project,removed'})).status,200);
  assert.deepEqual(requests.at(-1)[1].slice(1),['invite',true,'檢視者','project,removed']);
  for(const [path,method,op] of [['/api/teams','POST','create'],['/api/teams/team','PATCH','update'],['/api/teams/team','DELETE','remove'],['/api/teams/team/members/viewer-id','PATCH','memberChange'],['/api/teams/team/invitations','POST','sendInvite'],['/api/teams/team/invitations/invite','DELETE','revoke'],['/api/team-invitations/invite/accept','POST','respond'],['/api/team-invitations/invite/reject','POST','respond']]){
   const r=await post(path,{expectedAccountId:owner.id},headers,method);assert.ok(r.ok,`${method} ${path}`);assert.equal(requests.at(-1)[0],op);assert.equal(requests.at(-1)[1][0].id,owner.id);
  }
 }finally{await new Promise(r=>server.close(r));}
});
test('S05 team ACL matches owner and member IDs, not a recycled email',async()=>{
 const calls=[];const p={async execute(s,a){calls.push([s,a]);if(s.includes('SELECT project_id AS projectId'))return [[{projectId:'p'}]];if(s.includes('JOIN projects p'))return [[{creatorId:'someone',ownerId:owner.id,ownerEmail:viewer.email,teamRole:null}]];if(s.includes('board_members'))return [[]];throw Error(s);}};
 const acl=createTeamBoardAclAdapter(p);assert.equal(await acl.authorizeBoard(p,{userId:viewer.id,email:viewer.email,boardId:'b',action:'board:delete'}),false);assert.equal(await acl.authorizeBoard(p,{userId:owner.id,email:'changed@example.invalid',boardId:'b',action:'board:delete'}),true);
 assert.ok(calls.some(([s,a])=>s.includes('tm.user_id = ?')&&a.includes(viewer.id)));
});
test('S05 schema preserves old email columns, stable member ID unique and restricts project deletion',()=>{
 const by=Object.fromEntries(schemaContract.tables.map(t=>[t.name,t]));assert.ok(by.teams.columns.some(c=>c.name==='owner_email'));assert.ok(by.team_members.columns.some(c=>c.name==='email'));assert.ok(by.team_members.indexes.some(i=>i.unique&&i.columns.join(',')==='team_id,user_id'));assert.equal(by.projects.foreignKeys.find(f=>f.table==='teams').delete,'RESTRICT');
});
test('S05.13 invitation options use explicit durations and permanent null; unknown durations rejected',async()=>{
 for(const [duration,days] of [[undefined,7],['24h',1],['3d',3],['7d',7],['30d',30],['forever',null]]){
   const f=fixture();await f.repo.sendInvite(owner,'team',{email:viewer.email,duration});const insert=f.writes.find(x=>x.sql.startsWith('INSERT INTO team_invitations'));assert.equal(insert.params.at(-1),days);assert.match(insert.sql,/TIMESTAMPADD/);
 }
 for(const bad of ['0d','7','__proto__',null,999])assert.throws(()=>invitationDays(bad),{status:400});
});
test('S22 bound invitation needs no ownership proof; legacy, stale and other recipients stay blocked',async()=>{
 const f=fixture({inviteVerified:false});await f.repo.respond(viewer,'invite',true);assert.match(f.writes[5].sql,/verification_deferred_at=CURRENT_TIMESTAMP/);assert.equal(f.writes.length,6);
 for(const opts of [{invitedUserId:null},{invitedUserId:other.id},{expired:true},{inviteStatus:'revoked'},{inviteStatus:'rejected'},{inviteStatus:'accepted'}]){const g=fixture({inviteVerified:false,...opts});await assert.rejects(g.repo.respond(viewer,'invite',true),{status:404});assert.equal(g.writes.length,0);}
});
test('S06 team member removal protects current project owner',async()=>{const f=fixture({projectOwner:true});await assert.rejects(f.repo.memberChange(owner,'team',viewer.id,undefined,true),{status:409});assert.equal(f.writes.length,0);});

test('05 managers alone can refresh invitations and expired invitations cannot be revoked', async () => {
  for (const actor of [viewer, other]) {
    const f = fixture();
    await assert.rejects(f.repo.invitations(actor,'team'),{status:actor === viewer ? 403 : 404});
    assert.ok(f.events.includes('rollback'));
  }
  const {pool} = fixture();
  const execute = pool.execute;
  pool.execute = async (sql,params) => {
    if (sql.startsWith('SELECT id,invitee_email')) {
      assert.match(sql,/expires_at<=CURRENT_TIMESTAMP\(3\) THEN 'expired'/);
      assert.deepEqual(params,['team']);
      return [[{id:'old',status:'expired'}]];
    }
    if (sql.startsWith("UPDATE team_invitations SET status='revoked'")) {
      assert.match(sql,/status='pending' AND \(expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP\(3\)\)/);
      assert.deepEqual(params,['team','old']);
      return [{affectedRows:0}];
    }
    return execute(sql,params);
  };
  const repo = createTeamRepository(pool);
  assert.deepEqual(await repo.invitations(owner,'team'),[{id:'old',status:'expired'}]);
  await assert.rejects(repo.revoke(owner,'team','old'),{status:404});
});

test('S22 new team invitation must bind a registered recipient', async()=>{
 const f=fixture();
 await assert.rejects(f.repo.sendInvite(owner,'team',{email:'nobody@example.invalid'}),{status:400});
 assert.equal(f.writes.length,0);
 assert.ok(f.events.includes('rollback'));
});

test('team duplicate create and rename roll back before any write',async()=>{
  const f=fixture({names:[{id:'another',name:' Existing '}]});
  const input={name:'existing'};
  await assert.rejects(f.repo.create(owner,input),{status:409,code:'DUPLICATE_RESOURCE_NAME'});
  await assert.rejects(f.repo.update(owner,'team',input),{status:409,code:'DUPLICATE_RESOURCE_NAME'});
  assert.equal(f.writes.length,0);
  assert.equal(f.events.filter(event=>event==='rollback').length,2);
});
