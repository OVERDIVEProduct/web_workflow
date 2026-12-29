import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {projectAccess} from '../src/projectAccess.js';
import {createProjectRepository} from '../src/projectRepository.js';
import {handleProjectRequest} from '../src/projectHttpApi.js';
import {createTeamBoardAclAdapter} from '../src/boardModules/teamBoardAcl.js';
import {hashSessionToken} from '../src/accountSessions.js';
const owner={id:'owner',email:'owner@example.invalid'}, viewer={id:'viewer',email:'viewer@example.invalid'}, outsider={id:'outsider',email:'outside@example.invalid'};
const base={id:'project',teamId:'team',ownerId:owner.id,projectOwnerId:null,projectVisibility:'Private',name:'Project',createdAt:new Date(1),teamName:'Team',description:'',priority:null};
const data={teamId:'team',name:'Project',privacy:'Private',ownerEmail:owner.email};
test('S06 project privacy and role matrix, including departed internal member',()=>{
 for(const [actor,ctx,view,manage] of [[owner,{},true,true],[viewer,{teamRole:'編輯者'},false,false],[viewer,{teamRole:'管理員'},false,false],[viewer,{teamRole:'檢視者'},false,false],[viewer,{teamRole:'檢視者',projectVisibility:'Public'},true,false],[viewer,{teamRole:'編輯者',projectVisibility:'Public'},true,true],[viewer,{teamRole:'檢視者',projectOwnerId:viewer.id},true,true],[viewer,{teamRole:'編輯者',projectRole:'檢視者',projectMemberSource:'team'},true,false],[viewer,{projectRole:'編輯者',projectMemberSource:'team'},false,false],[outsider,{projectRole:'編輯者',projectMemberSource:'external'},true,true],[outsider,{projectVisibility:'Public'},false,false]]){
  const a=projectAccess({...base,...ctx},actor.id);assert.equal(a.canView,view);assert.equal(a.canManage,manage);assert.equal(a.canCreateBoard,manage);
 }
});
test('project-specific role takes precedence over public team inheritance',()=>{
 const common={...base,projectVisibility:'Public',teamRole:'編輯者',projectRole:'檢視者',projectMemberSource:'team'};
 const viewerAccess=projectAccess(common,viewer.id);
 assert.equal(viewerAccess.canView,true);
 assert.equal(viewerAccess.canManage,false);
 assert.equal(viewerAccess.accessRole,'檢視者');
 const promoted=projectAccess({...common,teamRole:'檢視者',projectRole:'編輯者'},viewer.id);
 assert.equal(promoted.canManage,true);
 assert.equal(promoted.accessRole,'編輯者');
 const excluded=projectAccess({...common,projectRole:'blocked'},viewer.id);
 assert.equal(excluded.canView,false);
 assert.equal(excluded.excluded,true);
 assert.equal(projectAccess({...common,projectRole:'blocked'},owner.id).canManage,true);
});
function fixture({names=[],board=false,deletedBoards=[],teamRole='檢視者',memberSource=null,memberRole=null,verified=false,existing=[],joinVersion=null,ownerFound=true,projectOwner=null,visibility='Private',failOn=null,journal}={}){
 const writes=[],events=[];const p={async getConnection(){return {execute:p.execute,async beginTransaction(){events.push('begin')},async commit(){events.push('commit')},async rollback(){events.push('rollback')},release(){events.push('release')}}},async execute(sql,a){
 if(sql==='SET TRANSACTION ISOLATION LEVEL READ COMMITTED')return [[]];
  if(sql.startsWith('SELECT i.id,i.invited_by_user_id AS userId') && /FROM (project|board)_invitations i/.test(sql))return [[]];
 if(sql==='SELECT id,name FROM projects WHERE team_id=?'){assert.equal(a[0],'team');return [names];}
 if(sql.startsWith('SELECT DISTINCT p.id'))return [[{id:'project'}]];
 if(sql.startsWith('SELECT p.id,p.team_id')){if(sql.endsWith('FOR UPDATE'))events.push('lock-project');return [[{...base,projectVisibility:visibility,teamRole:a[0]===owner.id?'擁有者':a[0]===viewer.id?teamRole:null,projectRole:a[0]===owner.id?null:memberRole,projectMemberSource:memberSource,projectOwnerId:projectOwner?.id??null,ownerEmail:projectOwner?.email??null}]];}
 if(sql.startsWith('SELECT team_id FROM projects'))return [[{team_id:'team'}]];
 if(sql.startsWith('SELECT id FROM teams')){events.push('lock-team');return [[{id:'team'}]];}
 if(sql.startsWith('SELECT t.owner_user_id'))return [[{ownerId:owner.id,role:a[0]===owner.id?'擁有者':teamRole}]];
 if(sql.startsWith('SELECT u.id FROM team_members'))return [ownerFound?[{id:a[1]===viewer.email?viewer.id:owner.id}]:[]];
 if(sql.startsWith('SELECT user_id FROM project_members')&&sql.includes("role='blocked'"))return [existing.filter(m=>m.userId===a[1]&&m.role==='blocked')];
 if(sql==='SELECT id FROM boards WHERE project_id=? LIMIT 1 FOR UPDATE')return [board?[{id:'active-board'}]:[]];
 if(sql.startsWith('SELECT id FROM boards')&&sql.includes('deleted_at IS NULL')){assert.match(sql,/FOR UPDATE/);return [board?[{id:'active-board'}]:[]];}
 if(sql.startsWith('SELECT id FROM boards')&&sql.includes('deleted_at IS NOT NULL')){assert.match(sql,/FOR UPDATE/);return [deletedBoards.map(id=>({id}))];}
 if(sql.startsWith('SELECT u.email,pm.user_id')){
  if(sql.endsWith('FOR UPDATE'))events.push('lock-grants');
  return [existing];
 }
 if(sql.startsWith('SELECT id FROM user_accounts WHERE LOWER(email)'))return [[{id:outsider.id}]];
 if(sql.startsWith('SELECT u.id,m.user_id')){
  assert.match(sql,/FOR UPDATE$/);
  return [[{id:outsider.id,teamUserId:joinVersion===null?null:outsider.id,membershipVersion:joinVersion,emailVerified:verified}]];
 }
 if(/^(INSERT|UPDATE|DELETE)/.test(sql)){writes.push({sql,a});if(sql===failOn)throw Error('synthetic cleanup failure');return [{affectedRows:1}];}
 throw Error('Unknown SQL '+sql);
 }};return {repo:createProjectRepository(p,{journal}),writes,events};
}
test('S06 create uses transaction and validated owner; denies viewer',async()=>{
 const f=fixture();const r=await f.repo.create(owner,data);assert.match(r.id,/^[a-f0-9-]{36}$/);assert.deepEqual(f.writes[0].a,[r.id,'team','Project','',null,owner.id,'Private']);assert.deepEqual(f.events,['begin','lock-team','commit','release']);
 for(const [g,a,status] of [[fixture({ownerFound:false}),owner,400],[fixture(),viewer,403]]){await assert.rejects(g.repo.create(a,data),{status});assert.equal(g.writes.length,0);assert.ok(g.events.includes('rollback'));}
});
test('project lists and direct reads require explicit private access and inherit public access',async()=>{
 const f=fixture();
 for(const actor of [viewer,outsider]){
  assert.deepEqual(await f.repo.list(actor),[]);
  await assert.rejects(f.repo.get(actor,'project'),{status:404});
 }
 const publicProject=fixture({visibility:'Public'});
 assert.equal((await publicProject.repo.list(viewer))[0].id,'project');
 assert.equal((await publicProject.repo.get(viewer,'project')).canManage,false);
 assert.equal((await publicProject.repo.get(viewer,'project')).accessRole,'檢視者');
 assert.deepEqual(await publicProject.repo.list(outsider),[]);
 assert.equal((await f.repo.list(owner))[0].name,'Project');assert.equal((await f.repo.get(owner,'project')).canManageMembers,true);
});
test('project list, detail and locked deletion agree for owners, editors and viewers',async()=>{
 for(const [actor,options,canDelete] of [
  [owner,{projectOwner:viewer},true],
  [viewer,{projectOwner:viewer},true],
  [viewer,{visibility:'Public',teamRole:'管理員'},false],
  [viewer,{visibility:'Public',teamRole:'編輯者'},false],
  [viewer,{memberSource:'team',memberRole:'編輯者'},false],
  [outsider,{memberSource:'external',memberRole:'編輯者'},false],
  [viewer,{visibility:'Public'},false],
 ]){
  const f=fixture(options);
  assert.equal((await f.repo.list(actor))[0].canDelete,canDelete);
  assert.equal((await f.repo.get(actor,'project')).canDelete,canDelete);
  if(canDelete){
   await f.repo.remove(actor,'project');
   assert.deepEqual(f.writes,[{sql:'DELETE FROM projects WHERE id=?',a:['project']}]);
  }else{
   await assert.rejects(f.repo.remove(actor,'project'),{status:403});
   assert.deepEqual(f.writes,[]);
   assert.deepEqual(f.events,['begin','lock-team','lock-project','rollback','release']);
  }
 }
 const active=fixture({projectOwner:viewer,board:true});
 await assert.rejects(active.repo.remove(viewer,'project'),{status:409});
 const former=fixture({projectOwner:outsider,memberSource:'external',memberRole:'編輯者',deletedBoards:['deleted']});
 await assert.rejects(former.repo.remove(outsider,'project'),{status:403});
 assert.deepEqual(former.writes,[]);
});
test('S06 deletion refuses active boards, removes soft-deleted board dependencies in order, then removes project',async()=>{
 const f=fixture({board:true});await assert.rejects(f.repo.remove(owner,'project'),{status:409});assert.equal(f.writes.length,0);assert.deepEqual(f.events,['begin','lock-team','lock-project','rollback','release']);
 const g=fixture();await g.repo.remove(owner,'project');assert.equal(g.writes[0].sql,'DELETE FROM projects WHERE id=?');
 const h=fixture({deletedBoards:['deleted-a','deleted-b']});await h.repo.remove(owner,'project');
 assert.deepEqual(h.writes.map(({sql,a})=>[sql,a]),[
  ['DELETE FROM workflows WHERE board_id=?',['deleted-a']],
  ['DELETE FROM comments WHERE board_id=? AND comment_id<>thread_id',['deleted-a']],
  ['DELETE FROM comments WHERE board_id=? AND comment_id=thread_id',['deleted-a']],
  ['DELETE FROM boards WHERE id=? AND project_id=? AND deleted_at IS NOT NULL',['deleted-a','project']],
  ['DELETE FROM workflows WHERE board_id=?',['deleted-b']],
  ['DELETE FROM comments WHERE board_id=? AND comment_id<>thread_id',['deleted-b']],
  ['DELETE FROM comments WHERE board_id=? AND comment_id=thread_id',['deleted-b']],
  ['DELETE FROM boards WHERE id=? AND project_id=? AND deleted_at IS NOT NULL',['deleted-b','project']],
  ['DELETE FROM projects WHERE id=?',['project']],
 ]);
 const denied=fixture();await assert.rejects(denied.repo.remove(viewer,'project'),{status:404});assert.equal(denied.writes.length,0);
});
test('S06 project deletion rollback and audit stay in the same transaction',async()=>{
 const failed=fixture({deletedBoards:['deleted'],failOn:'DELETE FROM comments WHERE board_id=? AND comment_id=thread_id'});
 await assert.rejects(failed.repo.remove(owner,'project'),/synthetic cleanup failure/);
 assert.ok(failed.events.includes('rollback'));assert.ok(!failed.events.includes('commit'));
 const audit=[];const journal={async capture(db,type,id){audit.push(['capture',type,id]);return {state:{resource:{id}},audience:[]};},async append(db,event){audit.push(['append',event.action,event.id]);}};
 const success=fixture({deletedBoards:['deleted'],journal});await success.repo.remove(owner,'project');
 assert.deepEqual(audit,[['capture','project','project'],['append','project.deleted','project']]);
 assert.equal(success.events.at(-2),'commit');
});
test('S06 rename, visibility and guarded cross-team move',async()=>{
 const f=fixture();await f.repo.update(owner,'project',{...data,name:'Changed',privacy:'Public'});assert.deepEqual(f.writes[0].a,['team','Changed','',null,owner.id,'Public','project']);
 const g=fixture({board:true});await assert.rejects(g.repo.update(owner,'project',{...data,teamId:'other'}),{status:409});assert.equal(g.writes.length,0);
});
test('owners preserve privacy and ownership on partial edits and can transfer or clear ownership explicitly',async()=>{
 const edit={teamId:'team',name:'Renamed'};
 const f=fixture({projectOwner:viewer});
 for(const actor of [owner,viewer]){
  await f.repo.update(actor,'project',edit);
  assert.deepEqual(f.writes.at(-1).a,['team','Renamed','',null,viewer.id,'Private','project']);
 }
 await f.repo.update(viewer,'project',{...edit,ownerEmail:''});
 assert.equal(f.writes.at(-1).a[4],null);
 const transfer=fixture({visibility:'Public'});
 await transfer.repo.update(owner,'project',{...edit,ownerEmail:viewer.email});
 assert.equal(transfer.writes[0].a[4],viewer.id);
});
const externalGrant={userId:outsider.id,email:outsider.email,source:'external',role:'檢視者',membershipVersion:null};
const teamGrant={userId:viewer.id,email:viewer.email,source:'team',role:'檢視者',membershipVersion:1};
const addition={email:outsider.email,role:'檢視者',expected:null,userId:null,membershipVersion:null};
const edit=(grant,role)=>({userId:grant.userId,expected:{role:grant.role,source:grant.source,membershipVersion:grant.membershipVersion},role});
const save=(f,...changes)=>f.repo.patchMembers(owner,'project',{teamId:'team',changes});
test('S26 external assignment requires accepted invitation; external editor cannot manage grants',async()=>{
 for(const verified of [false,true]){
  const f=fixture({verified});
  await assert.rejects(save(f,{...addition,source:'team'}),{status:409,code:'PROJECT_INVITATION_REQUIRED'});
  assert.equal(f.writes.length,0);
 }
 const h=fixture({existing:[externalGrant]});
 await save(h,edit(externalGrant,'編輯者'));
 assert.deepEqual(h.writes,[{sql:'UPDATE project_members SET role=? WHERE project_id=? AND user_id=?',a:['編輯者','project',outsider.id]}]);
 const j=fixture({memberSource:'external',memberRole:'編輯者'});
 await assert.rejects(j.repo.patchMembers(outsider,'project',{teamId:'team',changes:[addition]}),{status:403});
 assert.equal(j.writes.length,0);
 const k=fixture({joinVersion:2});const teamAdd={...addition,userId:outsider.id,membershipVersion:2};await assert.rejects(save(k,teamAdd,teamAdd),{status:400});assert.equal(k.writes.length,0);
});
test('S06 PATCH only writes changed IDs, with locked reads and an audit of affected users',async()=>{
 const audit=[];
 const f=fixture({existing:[externalGrant,teamGrant],journal:{
  async capture(db,type,id,affected){audit.push([type,id,affected]);return 'before';},
  async append(db,event){audit.push([event.action,event.before]);},
 }});
 const project=await f.repo.get(owner,'project');
 assert.deepEqual(project.memberGrants,[externalGrant,teamGrant]);
 assert.deepEqual((await f.repo.members(owner,'project')),project.memberGrants);
 await save(f,edit(teamGrant,null));
 assert.deepEqual(f.events,['begin','lock-team','lock-project','lock-grants','commit','release']);
 for(const table of ['project_invitations','board_member_rules','board_members','board_invitations','board_access_requests']){
  assert.ok(f.writes.some(w=>w.sql.includes(table)),table);
 }
 assert.deepEqual(f.writes[0],{sql:'UPDATE project_members SET role=? WHERE project_id=? AND user_id=?',a:['blocked','project',viewer.id]});
 assert.ok(f.writes.slice(1).every(write=>write.a[0]==='project'&&write.a[1]===viewer.id));
 assert.deepEqual(audit,[['project','project',[viewer.id]],['project.members.changed','before']]);
});
test('S06 no-op requests preserve concurrent data and do not emit audit/permission events',async()=>{
 const f=fixture({existing:[externalGrant,teamGrant],journal:{capture:assert.fail,append:assert.fail}});
 await save(f);
 await save(f,edit(teamGrant,teamGrant.role));
 assert.deepEqual(f.writes,[]);
 await assert.rejects(f.repo.patchMembers(viewer,'project',{teamId:'team',changes:[]}),{status:404});
});
test('S06 conflicting original role, source, existence or membership version rolls back the entire batch',async()=>{
 for(const [existing,change] of [
  [[{...teamGrant,role:'編輯者'}],edit(teamGrant,null)],
  [[{...teamGrant,source:'external',membershipVersion:null}],edit(teamGrant,'編輯者')],
  [[{...teamGrant,membershipVersion:2}],edit(teamGrant,'編輯者')],
  [[],edit(teamGrant,'編輯者')],
  [[externalGrant],{...addition,userId:outsider.id,membershipVersion:2}],
 ]){
  const f=fixture({joinVersion:2,existing:[...existing,{...teamGrant,userId:'other'}]});
  await assert.rejects(save(f,edit({...teamGrant,userId:'other'},null),change),{status:409,code:'PROJECT_MEMBER_CONFLICT'});
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(f.events.slice(-2),['rollback','release']);
 }
});
test('S06 additions verify stable team identity and join version and preserve all validation limits',async()=>{
 const f=fixture({joinVersion:2});
 const teamAdd={...addition,userId:outsider.id,membershipVersion:2};
 for(const stale of [addition,{...teamAdd,userId:'forged'},{...teamAdd,membershipVersion:1}]) {
  await assert.rejects(save(f,stale),{status:409});
 }
 for(const bad of [{role:'admin'},{role:'inherit'},{email:'invalid'},{email:'a'.repeat(250)+'@long.test'},{expected:undefined}]){
  await assert.rejects(save(f,{...teamAdd,...bad}),{status:400});
 }
 assert.deepEqual(f.writes,[]);
 await save(f,teamAdd);
 assert.deepEqual(f.writes[0].a,['project',outsider.id,'檢視者','team']);
 const full=fixture({joinVersion:2,existing:Array.from({length:200},(_,i)=>({...teamGrant,userId:String(i)}))});
 await assert.rejects(save(full,teamAdd),{status:400,code:'PROJECT_MEMBER_LIMIT'});
 assert.deepEqual(full.writes,[]);
 await save(full,edit({...teamGrant,userId:'1'},null),teamAdd);
 assert.equal(full.writes.filter(w=>w.sql.includes('project_members')).length,2);
});
test('S06 an audit failure rolls back all grant writes', async()=>{
 const f=fixture({joinVersion:2,existing:[teamGrant],journal:{capture:()=>({}),append:()=>{throw Error('journal error');}}});
 await assert.rejects(save(f,edit(teamGrant,null),{...addition,userId:outsider.id,membershipVersion:2}),/journal error/);
 assert.equal(f.writes.filter(w=>w.sql.includes('project_members')).length,2);
 assert.deepEqual(f.events.slice(-2),['rollback','release']);
});
test('S26 exclusion is persistent, resetting a team override is distinct from removal',async()=>{
 const inherited=fixture({visibility:'Public',joinVersion:2});
 await save(inherited,{...addition,userId:outsider.id,membershipVersion:2,role:null});
 assert.deepEqual(inherited.writes[0].a,['project',outsider.id,'blocked','team']);
 const removed={...teamGrant,role:'blocked'};
 const f=fixture({existing:[removed,{...externalGrant,role:'blocked'},{...teamGrant,userId:owner.id}]});
 const p=await f.repo.get(owner,'project');
 assert.deepEqual(p.authorizedMemberEmails,[]);
 assert.deepEqual(p.externalMembers,[]);
 assert.deepEqual(p.memberGrants.map(g=>g.userId),[viewer.id,outsider.id]);
 await assert.rejects(save(f,edit({...teamGrant,userId:owner.id},'檢視者')),{status:403});
 await assert.rejects(save(f,edit({...externalGrant,role:'blocked'},'編輯者')),{code:'PROJECT_INVITATION_REQUIRED'});
 await assert.rejects(save(f,edit(teamGrant,'編輯者')),{code:'PROJECT_MEMBER_CONFLICT'});
 assert.deepEqual(f.writes,[]);
 await save(f,edit(removed,'inherit'));
 assert.deepEqual(f.writes,[{sql:'DELETE FROM project_members WHERE project_id=? AND user_id=?',a:['project',viewer.id]}]);
});
test('project board access follows visibility before applying board permissions',async()=>{
 const db=ctx=>({async execute(s){if(s.startsWith('SELECT project_id'))return [[{projectId:'project'}]];if(s.includes('FROM boards b')&&s.includes('COALESCE'))return [[{...base,creatorId:owner.id,teamRole:'檢視者',accessMode:'團隊成員皆可存取',...ctx}]];if(s.includes('board_member_rules'))return [[]];if(s.includes('board_members'))throw Error('Internal member must not fall back to guest');throw Error(s);}});
 const acl=createTeamBoardAclAdapter({});const request={userId:viewer.id,email:viewer.email,boardId:'b'};
 assert.equal(await acl.authorizeBoard(db({}),{...request,action:'board:read'}),false);
 assert.equal(await acl.authorizeBoard(db({projectVisibility:'Public'}),{...request,action:'board:read'}),true);
 for(const action of ['board:edit','workflow:execute'])assert.equal(await acl.authorizeBoard(db({}),{...request,action}),false);
 assert.equal(await acl.authorizeBoard(db({projectRole:'檢視者',projectMemberSource:'team'}),{...request,action:'board:read'}),true);
 assert.equal(await acl.authorizeBoard(db({projectRole:'檢視者',projectMemberSource:'team'}),{...request,action:'workflow:execute'}),false);
});
test('S06 board creation uses same FOR UPDATE lock and rejects viewer',async()=>{
 const acl=createTeamBoardAclAdapter({});const ctx={userId:viewer.id,email:viewer.email,projectId:'project',action:'board:create'};
 const db=(role,visibility)=>({async execute(s){assert.match(s,/FOR UPDATE$/);return [[{...base,teamRole:role,projectVisibility:visibility}]];}});
 assert.equal(await acl.authorizeProjectCreate(db('檢視者','Public'),ctx),false);
 assert.equal(await acl.authorizeProjectCreate(db('編輯者','Public'),ctx),true);
 assert.equal(await acl.authorizeProjectCreate(db('編輯者','Private'),ctx),false);
});

test('team inheritance applies to public projects without bypassing private project or board restrictions', async () => {
 const memberContext = {...base, projectVisibility:'Public', teamRole:'檢視者'};
 const access = projectAccess(memberContext, viewer.id);
 assert.equal(access.canView, true);
 assert.equal(access.canManage, false);
 assert.equal(access.canCreateBoard, false);
 assert.equal(projectAccess({...memberContext, id:'new-project'}, viewer.id).canView, true);
 assert.equal(projectAccess({...memberContext, id:'new-team-project', teamId:'new-team'}, viewer.id).canView, true);
 assert.equal(projectAccess({...memberContext, teamRole:null}, viewer.id).canView, false);
 assert.equal(projectAccess({...memberContext, teamRole:'編輯者'}, viewer.id).canManage, true);
 const privateProject = {...memberContext, projectVisibility:'Private'};

 const acl = createTeamBoardAclAdapter({});
 const request = {userId:viewer.id, email:viewer.email, boardId:'b'};
 const boardDb = (accessMode, overrides) => ({
  async execute(sql) {
   if (sql.startsWith('SELECT project_id')) return [[{projectId:'project'}]];
   if (sql.includes('FROM boards b')) return [[{...memberContext, creatorId:owner.id, accessMode,...overrides}]];
   assert.match(sql, /board_member_rules/);
   return [[]];
  },
 });
 const shared = boardDb('團隊成員皆可存取');
 assert.equal(await acl.getBoardRole(shared, request), 'viewer');
 assert.equal(await acl.authorizeBoard(shared, {...request, action:'board:read'}), true);
 assert.equal(await acl.authorizeBoard(shared, {...request, action:'board:edit'}), false);
 assert.equal(await acl.authorizeBoard(boardDb('僅限指定成員'), {...request, action:'board:read'}), false);
 for(const teamRole of ['檢視者','編輯者','管理員']){
  const privateBoard = boardDb('團隊成員皆可存取', {...privateProject,creatorId:viewer.id,teamRole});
  assert.equal(await acl.getBoardRole(privateBoard, request), null);
 }
 const sharedPrivate = boardDb('團隊成員皆可存取', {...privateProject,creatorId:viewer.id,projectRole:'檢視者',projectMemberSource:'team'});
 assert.equal(await acl.getBoardRole(sharedPrivate, request), 'viewer');
});

test('private project creator retains access and editors cannot change project ownership or scope', async () => {
 const f=fixture({teamRole:'編輯者'});
 await f.repo.create(viewer,{...data,ownerEmail:''});
 assert.equal(f.writes[0].a[5],viewer.id);
 const publicProject=fixture({teamRole:'編輯者',visibility:'Public'});
 const edit={teamId:'team',name:'Renamed',description:'Edited',priority:'high'};
 for(const change of [{ownerEmail:viewer.email},{teamId:'other'},{privacy:'Private'}]){
  await assert.rejects(publicProject.repo.update(viewer,'project',{...edit,...change}),{status:403});
 }
 assert.deepEqual(publicProject.writes,[]);
 await publicProject.repo.update(viewer,'project',edit);
 assert.deepEqual(publicProject.writes[0].a,['team','Renamed','Edited','high',null,'Public','project']);
 const delegated=fixture({projectOwner:owner,memberSource:'team',memberRole:'編輯者'});
 await assert.rejects(delegated.repo.update(viewer,'project',{...edit,ownerEmail:''}),{status:403});
 await delegated.repo.update(viewer,'project',edit);
 assert.deepEqual(delegated.writes[0].a,['team','Renamed','Edited','high',owner.id,'Private','project']);
 const external=fixture({memberSource:'external',memberRole:'編輯者'});
 await assert.rejects(external.repo.update(outsider,'project',{...data,ownerEmail:'',privacy:'Public'}),{status:403});
 assert.equal(external.writes.length,0);
 await external.repo.update(outsider,'project',edit);
 assert.deepEqual(external.writes[0].a,['team','Renamed','Edited','high',null,'Private','project']);
});
test('delegating ownership requires restoring an excluded user, while omitting the field preserves the active owner',async()=>{
 const f=fixture({existing:[{userId:viewer.id,role:'blocked'}]});
 await assert.rejects(f.repo.update(owner,'project',{...data,ownerEmail:viewer.email}),{status:409,code:'PROJECT_OWNER_EXCLUDED'});
 assert.equal(f.writes.length,0);
 const g=fixture({projectOwner:viewer});
 await g.repo.update(owner,'project',{teamId:'team',name:'Edited'});
 assert.equal(g.writes[0].a[4],viewer.id);
});
test('S06 HTTP routes require valid session, allowed origin and expected account for writes',async()=>{
 const calls=[];const repository=new Proxy({}, {get:(_,name)=>async(...args)=>{calls.push([name,args]);return {ok:true};}});const pool={async execute(s,a){assert.match(s,/FROM account_sessions/);return [a[0].equals(hashSessionToken('s06'))?[owner]:[]];}};
 const origin='http://localhost:5173',server=createServer((req,res)=>void handleProjectRequest({req,res,pool,pathname:new URL(req.url,'http://x').pathname,allowedOrigins:new Set([origin]),repository}));await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}`,headers={cookie:'overdrive_account_session=s06',origin,'content-type':'application/json'};
 try{assert.equal((await fetch(url+'/api/projects')).status,401);const send=(path,method,account=owner.id,h=headers)=>fetch(url+path,{method,headers:h,...(method==='GET'?{}:{body:JSON.stringify({expectedAccountId:account})})});assert.equal((await send('/api/projects','POST',viewer.id)).status,409);assert.equal((await send('/api/projects','POST',owner.id,{...headers,origin:'https://invalid.example'})).status,403);assert.equal(calls.length,0);
 const memberPath='/api/projects/project/members';
 assert.equal((await send(memberPath,'PUT')).status,405);
 const switched=await send(memberPath,'PATCH',viewer.id);
 assert.equal(switched.status,409);
 assert.equal((await switched.json()).code,'TEAM_SESSION_CHANGED');
 assert.equal((await send(memberPath,'PATCH',owner.id,{...headers,origin:'https://invalid.example'})).status,403);
 assert.equal(calls.length,0);
 for(const [p,m,n] of [['/api/projects','GET','list'],['/api/projects','POST','create'],['/api/projects/project','GET','get'],['/api/projects/project','PATCH','update'],['/api/projects/project','DELETE','remove'],['/api/projects/project/members','GET','members'],['/api/projects/project/members','PATCH','patchMembers']]){assert.ok((await send(p,m)).ok);assert.equal(calls.at(-1)[0],n);assert.equal(calls.at(-1)[1][0].id,owner.id);}
 }finally{await new Promise(r=>server.close(r));}
});
test('S06.13 owner inheritance stores NULL without copying team owner; explicit valid owner remains allowed',async()=>{const f=fixture();await f.repo.create(owner,{...data,ownerEmail:''});assert.equal(f.writes[0].a[5],null);const g=fixture();await g.repo.create(owner,data);assert.equal(g.writes[0].a[5],owner.id);});

test('project access labels reflect effective permissions independently of team roles', async () => {
  const restricted = fixture({teamRole:'編輯者',memberRole:'檢視者',memberSource:'team'});
  const promoted = fixture({teamRole:'檢視者',memberRole:'編輯者',memberSource:'team'});
  assert.equal((await restricted.repo.list(viewer))[0].accessRole,'檢視者');
  assert.equal((await promoted.repo.list(viewer))[0].accessRole,'編輯者');
  assert.equal((await promoted.repo.get(owner,'project')).accessRole,'擁有者');
  const delegated = {...base,projectOwnerId:viewer.id};
  assert.equal(projectAccess({...delegated,teamRole:'檢視者'},viewer.id).accessRole,'擁有者');
  assert.equal(projectAccess(delegated,owner.id).accessRole,'編輯者');
  assert.equal(projectAccess(delegated,outsider.id).accessRole,null);
});

test('project duplicate create and rename roll back before any write',async()=>{
  const f=fixture({names:[{id:'another',name:' Existing '}]});
  const input={...data,name:'existing'};
  await assert.rejects(f.repo.create(owner,input),{status:409,code:'DUPLICATE_RESOURCE_NAME'});
  await assert.rejects(f.repo.update(owner,'project',input),{status:409,code:'DUPLICATE_RESOURCE_NAME'});
  assert.equal(f.writes.length,0);
  assert.equal(f.events.filter(event=>event==='rollback').length,2);
});
