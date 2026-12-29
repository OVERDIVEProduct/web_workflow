import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createBoardShareRepository,boardInvitationDays } from '../src/boardModules/boardShareRepository.js';
import { handleBoardSharingRequest } from '../src/boardModules/boardSharing.js';
import { createTeamBoardAclAdapter } from '../src/boardModules/teamBoardAcl.js';
import { hashSessionToken } from '../src/accountSessions.js';
const owner={id:'owner-id',email:'owner@invalid.example'}, recipient={id:'recipient-id',email:'recipient@invalid.example'}, other={id:'other-id',email:'other@invalid.example'};
const boardId='board-a', origin='http://localhost:5173';
const inviteInput={email:recipient.email,permission:'檢視者'};
// Strict SQL protocol fixture. Records calls, checks identity/locking parameters, rolls back
// its own model on injected failure. Not a SQL engine, nor evidence of real DB isolation.
function fixture({scope='personal',verified=true,recipientRole=null,unknown=false,ambiguous=false,sessionChanged=false,failGrant=false,journal}={}){
  const org=scope!=='personal',project=scope==='project';
  const accounts=[{...owner,verified:1},{...recipient,verified:verified?1:0},{...other,verified:1}];
  let state={invites:[],grants:[],rules:[],mode:'團隊成員皆可存取',membershipVersion:'first'};let now=100000000;const events=[],writes=[],reads=[];
  const live=i=>i.status==='待接受'&&(i.deadline===null||i.deadline>now);
  const active=g=>g.revoked_at==null;
  const find=i=>state.invites.find(r=>r.id===i);
  const context=id=>({id:boardId,teamId:org?'team-a':null,projectId:project?'project-a':null,directTeamId:scope==='team'?'team-a':null,boardOwnerId:org?null:owner.id,creatorId:owner.id,creatorEmail:owner.email,ownerId:org?owner.id:null,teamRole:org?(id===owner.id?'擁有者':id===recipient.id?recipientRole:null):null,projectVisibility:'Public',accessMode:state.mode,
    projectRole:id===recipient.id?state.projectRole:null,projectMemberSource:recipientRole?'team':'external'});
  const pool={async getConnection(){let snap;return {async beginTransaction(){events.push('begin');snap=structuredClone(state);},async commit(){events.push('commit');},async rollback(){events.push('rollback');state=snap;},release(){events.push('release');},execute:pool.execute};},async execute(sql,a=[]){
    const read=r=>[r];const write=()=>{writes.push([sql,a]);return [{affectedRows:1}];};
    reads.push([sql,a]);
    if(sql.startsWith('SELECT i.id,i.invited_by_user_id AS userId,i.board_id AS boardId')){
      const matches=i=>sql.includes('WHERE i.invited_user_id=?')?i.invited_user_id===a[0]:i.board_id===a[0]&&(!a[1]||i.invited_user_id===a[1]);
      return read(state.invites.filter(i=>matches(i)&&live(i))
        .map(i=>({id:i.id,userId:i.invited_by_user_id,boardId:i.board_id,email:accounts.find(u=>u.id===i.invited_by_user_id)?.email})));
    }
    if(sql.includes('FROM JSON_TABLE(')){
      assert.equal(a[0],'團隊成員皆可存取');
      return read(JSON.parse(a[1]).flatMap(([board,userId],i)=>{
        if (board!==boardId)return [];
        const rule=state.rules.find(r=>r[0]===board&&r[1]===userId);
        const grant=state.grants.find(g=>g.board_id===board&&g.user_id===userId&&active(g));
        return [{...context(userId),pos:i+1,userId,isAllowed:rule?.[2],permission:rule?.[3],directPermission:grant?.role}];
      }));
    }
    if(sql.startsWith('SELECT b.project_id,COALESCE'))return read(a[0]===boardId?[{project_id:project?'project-a':null,teamId:org?'team-a':null}]:[]);
    if(sql.startsWith('SELECT id,project_id,direct_team_id FROM boards')){assert.match(sql,/FOR UPDATE/);events.push('board-lock');return read(a[0]===boardId?[{id:boardId,project_id:project?'project-a':null,direct_team_id:scope==='team'?'team-a':null}]:[]);}
    if(sql.startsWith('SELECT id,team_id FROM projects')){events.push('project-lock');return read([{id:'project-a',team_id:'team-a'}]);}
    if(sql.startsWith('SELECT id FROM teams')){events.push('team-lock');return read([{id:'team-a'}]);}
    if(sql.startsWith('SELECT project_id AS projectId'))return read(a[0]===boardId?[context(owner.id)]:[]);
    if(sql.includes('WHERE id = ? AND owner_user_id = ?'))return read(a[0]===boardId&&a[1]===owner.id?[{id:boardId}]:[]);
    if(sql.includes('FROM boards b LEFT JOIN user_accounts'))return read(a.at(-1)===boardId?[context(a[1])]:[]);
    if(sql.startsWith('SELECT u.id AS userId,u.email,u.display_name AS name')&&sql.includes('FROM user_accounts u WHERE u.id=?')){
      assert.deepEqual(a,[owner.id]);
      return read([{userId:owner.id,email:owner.email,name:'Alice'}]);
    }
    if(sql.includes('FROM boards b')&&sql.includes('AS creatorId'))return read(a.at(-1)===boardId?[context(a[1])]:[]);
    if(sql.startsWith('SELECT role_override AS permission'))return read(state.rules.filter(r=>r[0]===a[0]&&r[1]===a[1]).map(r=>({isAllowed:r[2],permission:r[3]})));
    if(sql.startsWith('SELECT role AS permission FROM board_members'))return read(state.grants.filter(g=>g.board_id===a[0]&&g.user_id===a[1]&&active(g)).map(g=>({permission:g.role})));
    if(sql.startsWith('SELECT id FROM board_invitations WHERE board_id=? AND invited_user_id=?'))
      return read(state.invites.filter(i=>live(i)&&i.board_id===a[0]&&i.invited_user_id===a[1]&&(!a[2]||i.email_snapshot===a[2])));
    if(sql.startsWith('SELECT id FROM user_accounts WHERE id=? FOR UPDATE'))return read(accounts.filter(u=>u.id===a[0]));
    if(sql.includes('FROM board_access_requests')){
      const r=state.request;
      if(!r||sql.startsWith('SELECT board_id AS boardId'))return read([]);
      if(sql.startsWith('SELECT id,'))return read(a[0]===boardId&&r.userId===a[1]?[{id:r.id,permission:r.permission}]:[]);
      if(sql.startsWith('SELECT r.user_id'))return read(r.id===a[0]&&a[1]===boardId?[{...r,role:r.permission}]:[]);
      return read([{...r}]);
    }
    if(sql.startsWith('INSERT INTO board_access_requests')){
      assert.equal(a[1],boardId);
      state.request={id:a[0],userId:a[2],permission:a[3],reason:a[4],email:accounts.find(u=>u.id===a[2]).email};
      return write();
    }
    if(sql.startsWith('UPDATE board_access_requests SET status=')){
      assert.equal(state.request.id,a[2]);
      delete state.request;
      return write();
    }
    if(sql==='SELECT 1 FROM user_accounts WHERE email=? LIMIT 1')return read(accounts.some(x=>x.email===a[0])?[{1:1}]:[]);
    if(sql.startsWith('SELECT id,email FROM user_accounts')){assert.match(sql,/WHERE email=\? LIMIT 2 FOR UPDATE/);const m=accounts.filter(x=>x.email===a[0]);return read(unknown?[]:ambiguous?[...m,...m]:m);}
    if(sql.startsWith('SELECT u.id,u.email,')){assert.match(sql,/attempts<5/);assert.match(sql,/LOWER\(v.email\)=LOWER\(u.email\)/);return read(accounts.filter(x=>x.id===a[0]));}
    if(sql.startsWith('SELECT role FROM board_members')){
      assert.match(sql,/FOR UPDATE/);
      return read(state.grants.filter(g=>g.board_id===a[0]&&g.user_id===a[1]&&g.source_invitation_id===a[2]&&active(g)));
    }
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
    if(sql.includes('AS roster'))return read([{userId:owner.id,email:owner.email,teamRole:'擁有者'},...(recipientRole||state.projectRole?[{userId:recipient.id,email:recipient.email,teamRole:recipientRole,projectRole:state.projectRole,projectMemberSource:recipientRole?'team':'external',membershipVersion:state.membershipVersion}]:[])]);
    if(sql.includes('FROM board_invitations i JOIN user_accounts'))return read(state.invites.filter(i=>live(i)||state.grants.some(g=>active(g)&&g.source_invitation_id===i.id)).map(i=>({id:i.id,email:accounts.find(a=>a.id===i.invited_user_id)?.email,permission:state.grants.find(g=>active(g)&&g.source_invitation_id===i.id)?.role??i.role,status:i.status})));
    if(sql.includes('FROM board_invitations i JOIN boards b'))return read(state.invites.filter(i=>i.invited_user_id===a[0]&&i.email_snapshot===a[1]&&live(i)));
    if(sql.startsWith('UPDATE boards SET access_mode=')){state.mode=a[0];return write();}
    if(sql.startsWith('DELETE FROM board_member_rules')){state.rules=[];return write();}
    if(sql.startsWith('INSERT INTO board_member_rules')){state.rules.push(a);return write();}
    throw Error(`Unexpected SQL: ${sql}`);
  }};
  return {repo:createBoardShareRepository(pool,{journal,checkSession:sessionChanged?async()=>other:undefined}),pool,accounts,events,writes,reads,get state(){return state;},advance:days=>{now+=days*86400000;}};
}
test('S22 only a single valid email can be checked or invited, even with an ID or registered flag',async()=>{
  const f=fixture();
  for(const email of [undefined,null,[],[recipient.email],'','李小明','ming','ming@','ming@gmail','ming@gmail.',
    'a.b@x.y','a..b@example.com','two@example.com,one@example.com','@example.com','a@-test.com',
    'a'.repeat(65)+'@example.com','a@'+'a.'.repeat(126)+'com']){
    await assert.rejects(f.repo.emailRegistration(owner,boardId,email),{status:400});
    await assert.rejects(f.repo.invite(owner,boardId,{...inviteInput,email,userId:recipient.id,registered:true}),{status:400});
  }
  assert.deepEqual(f.reads,[]);
  const email='  '+recipient.email.toUpperCase()+'  ';
  await assert.rejects(f.repo.invite(owner,boardId,{...inviteInput,email,userId:other.id}),{status:400});
  assert.equal(f.state.invites.length,0);
  await f.repo.invite(owner,boardId,{...inviteInput,email,registered:false});
  assert.equal(f.state.invites[0].invited_user_id,recipient.id);
  assert.equal(f.state.invites[0].email_snapshot,recipient.email);
});
test('S22 registration status is read-only, scoped to current sharing managers and not proof for a later invite',async()=>{
  const f=fixture({scope:'project',recipientRole:'編輯者',verified:false});
  f.accounts[2].google_sub='google-test';
  for(const {email} of f.accounts){
    assert.deepEqual(await f.repo.emailRegistration(recipient,boardId,email),{registered:true});
  }
  assert.deepEqual(await f.repo.emailRegistration(owner,boardId,'nobody@example.com'),{registered:false});
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(f.events,[]);
  assert.ok(f.reads.every(([sql])=>!/(FOR UPDATE|avatar|display_name|LIKE|verified|password_hash|google_sub)/i.test(sql)));
  await assert.rejects(f.repo.emailRegistration(other,boardId,owner.email),{status:403});
  await assert.rejects(f.repo.emailRegistration(owner,'another-board',recipient.email),{status:403});
  await assert.rejects(fixture({sessionChanged:true}).repo.emailRegistration(owner,boardId,recipient.email),{status:401});
  await f.repo.updateRules(owner,boardId,{version:(await f.repo.sharing(owner,boardId)).version,accessMode:'團隊成員皆可存取',allowedMemberIds:[],memberPermissions:[{userId:recipient.id,permission:'檢視者'}]});
  await assert.rejects(f.repo.emailRegistration(recipient,boardId,owner.email),{status:403});
  assert.equal(f.reads.filter(([sql])=>sql.startsWith('SELECT 1 FROM user_accounts')).length,4);
  f.accounts[2].email='changed@example.com';
  await assert.rejects(f.repo.invite(owner,boardId,{...inviteInput,email:other.email,registered:true}),{status:400});
  assert.equal(f.state.invites.length,0);
});
test('S22 HTTP replaces member search with a rate-limited status response and never discloses profile data',async()=>{
  const f=fixture({verified:false});
  let offline=false;
  const pool={async execute(sql,args){
    if(sql.includes('FROM account_sessions'))return [[args[0].equals(hashSessionToken('anonymous'))?{...owner,anonymousGuest:true}:owner]];
    if(offline&&sql.includes('FROM user_accounts'))throw Error('driver failure');
    return f.pool.execute(sql,args);
  }};
  const server=createServer(async(req,res)=>{
    const pathname=new URL(req.url,origin).pathname;
    if(!await handleBoardSharingRequest({req,res,pathname,pool,allowedOrigins:new Set([origin])})){
      res.writeHead(404).end();
    }
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base=`http://127.0.0.1:${server.address().port}/api/boards/${boardId}/`;
  const post=(body,headers={},route='email-registration')=>fetch(base+route,{
    method:'POST',headers:{origin,cookie:'overdrive_account_session=member','content-type':'application/json',...headers},
    body:JSON.stringify({expectedAccountId:owner.id,...body}),
  });
  try{
    const input={email:' '+recipient.email.toUpperCase()+' '};
    assert.equal((await post({term:recipient.email},{},'member-search')).status,404);
    assert.equal((await post(input,{cookie:''})).status,401);
    assert.equal((await post(input,{cookie:'overdrive_account_session=anonymous'})).status,401);
    assert.equal((await post(input,{origin:'https://bad.invalid'})).status,403);
    assert.equal((await post({...input,expectedAccountId:recipient.id})).status,409);
    assert.equal((await post({...input,term:'name'})).status,400);
    assert.equal((await post({email:[recipient.email]})).status,400);
    assert.equal((await post({email:'ming@gmail'})).status,400);
    assert.deepEqual(f.reads,[]);
    const ok=await post(input);
    assert.equal(ok.status,200);
    assert.equal(ok.headers.get('cache-control'),'no-store');
    assert.deepEqual(await ok.json(),{registered:true,accountId:owner.id});
    assert.deepEqual(await (await post({email:'nobody@example.com'})).json(),{registered:false,accountId:owner.id});
    offline=true;
    const failed=await post(input);
    assert.equal(failed.status,500);
    assert.deepEqual(await failed.json(),{error:'分享設定服務暫時無法使用。'});
    offline=false;
    for(let i=6;i<30;i++)assert.equal((await post(input)).status,200);
    assert.equal((await post(input)).status,429);
    assert.deepEqual(f.writes,[]);
  }finally{await new Promise(r=>server.close(r));}
});
test('stale role edits and removals cannot overwrite a pending or accepted board invitation', async () => {
  const f = fixture();
  const { id } = await f.repo.invite(owner, boardId, inviteInput);
  const change = (status, expected, next) => f.repo.change(owner, boardId, id, next, !next, status, expected);
  await change('待接受', '檢視者', '編輯者');
  await assert.rejects(change('待接受', '檢視者'), { status: 409 });
  await f.repo.respond(recipient, id, true, '編輯者');
  await change('已接受', '編輯者', '檢視者');
  for (const next of [undefined, '編輯者']) {
    await assert.rejects(change('已接受', '編輯者', next), { status: 409 });
    assert.equal(f.state.grants[0].role, '檢視者');
    assert.equal(f.state.grants[0].revoked_at, null);
  }
  assert.equal(f.state.invites[0].role, '編輯者');
  await change('已接受', '檢視者');
  assert.ok(f.state.grants[0].revoked_at);
});
test('S08 five invite durations; default 7d and forever NULL, no invalid option',async()=>{
 for(const [value,days] of [[undefined,7],['24h',1],['3d',3],['7d',7],['30d',30],['forever',null]]){
    assert.equal(boardInvitationDays(value),days);const f=fixture();await f.repo.invite(owner,boardId,{...inviteInput,duration:value});assert.equal(f.writes.find(([sql])=>sql.startsWith('INSERT INTO board_invitations'))[1].at(-1),days);assert.equal(f.state.grants.length,0);
  }
  for(const value of ['0d','2h',0,null,'__proto__'])assert.throws(()=>boardInvitationDays(value),{status:400});
});
test('S08 all three scopes allow legal manager to invite a registered member and lock target scope',async()=>{
  for(const scope of ['personal','team','project']){const f=fixture({scope});const {id}=await f.repo.invite(owner,boardId,inviteInput);assert.equal(f.state.invites[0].id,id);assert.deepEqual(f.events,['begin',...(scope!=='personal'?['team-lock']:[]),...(scope==='project'?['project-lock']:[]),'board-lock','commit','release']);assert.equal(f.state.invites[0].invited_user_id,recipient.id);assert.equal((await f.repo.inbox(recipient)).length,1);assert.equal((await f.repo.inbox(other)).length,0);}
});
test('S08 deny outsider manager, self, unknown/ambiguous account, internal member, elevated role and switched session',async()=>{
  for(const [opts,actor,input,status] of [[{},other,inviteInput,403],[{},owner,{...inviteInput,email:owner.email},400],[{unknown:true},owner,inviteInput,400],[{ambiguous:true},owner,inviteInput,400],[{scope:'project',recipientRole:'檢視者'},owner,inviteInput,409],[{},owner,{...inviteInput,permission:'擁有者'},400],[{sessionChanged:true},owner,inviteInput,401]]){const f=fixture(opts);await assert.rejects(f.repo.invite(actor,boardId,input),{status});assert.equal(f.state.invites.length,0);assert.equal(f.state.grants.length,0);}
});
test('S08 pending duplicate does not replace ID/role/deadline; expired pending can be reissued',async()=>{
  const f=fixture();const {id}=await f.repo.invite(owner,boardId,inviteInput);const original=structuredClone(f.state.invites[0]);await assert.rejects(f.repo.invite(owner,boardId,{...inviteInput,duration:'forever',permission:'編輯者'}),{status:409});assert.deepEqual(f.state.invites,[original]);f.advance(8);await assert.rejects(f.repo.respond(recipient,id,true),{status:404});const {id:newId}=await f.repo.invite(owner,boardId,{...inviteInput,duration:'forever'});assert.notEqual(newId,id);assert.equal(f.state.invites[0].status,'已逾期');assert.equal(f.state.invites[1].deadline,null);
});
test('Personal sharing lists the current board owner with a display name, separate from invitees',async()=>{
  const f=fixture();
  const {members,guests}=await f.repo.sharing(owner,boardId);
  assert.deepEqual(members,[{userId:owner.id,email:owner.email,name:'Alice',role:'擁有者',source:'personal',currentRole:'owner'}]);
  assert.deepEqual(guests,[]);
});
test('S08 acceptance checks ID + email + state + ownership, grant survives invitation deadline',async()=>{
  const f=fixture();const {id}=await f.repo.invite(owner,boardId,inviteInput);
  await assert.rejects(f.repo.respond({...other,email:recipient.email},id,true),{status:404});await assert.rejects(f.repo.respond({...recipient,email:'changed@invalid.example'},id,true),{status:404});
  await f.repo.respond(recipient,id,true);assert.deepEqual(f.state.grants,[{board_id:boardId,user_id:recipient.id,source_invitation_id:id,role:'檢視者',revoked_at:null}]);assert.equal(f.state.invites[0].status,'已接受');assert.equal(f.state.invites[0].verification_deferred_at,null);
  await assert.rejects(f.repo.respond(recipient,id,true),{status:404});f.advance(30);assert.equal((await f.repo.sharing(owner,boardId)).guests[0].status,'已接受');await assert.rejects(f.repo.invite(owner,boardId,inviteInput),{status:409});
});
test('S22 account-bound invitation checks ID and current role without manufacturing verification',async()=>{
  const f=fixture({verified:false});
  const {id}=await f.repo.invite(owner,boardId,inviteInput);
  await assert.rejects(f.repo.respond(other,id,true),{status:404});
  await assert.rejects(f.repo.respond(recipient,id,true,'編輯者'),{status:409});
  assert.equal(f.state.grants.length,0);
  await f.repo.respond(recipient,id,true);
  assert.ok(f.state.invites[0].verification_deferred_at);
  assert.ok(f.writes.every(x=>!String(x.sql??x).includes('user_accounts')));
});
test('S22 non-selected member override is discarded on restricted boards',async()=>{
  const f=fixture({scope:'project',recipientRole:'檢視者'});
  await f.repo.updateRules(owner,boardId,{version:(await f.repo.sharing(owner,boardId)).version,accessMode:'僅限指定成員',allowedMemberIds:[],memberPermissions:[{userId:recipient.id,permission:'編輯者'}]});
  assert.deepEqual(f.state.rules,[[boardId,owner.id,1,null]]);
});
test('S08 transaction rolls back accepted state on grant failure',async()=>{const f=fixture({failGrant:true});const {id}=await f.repo.invite(owner,boardId,inviteInput);await assert.rejects(f.repo.respond(recipient,id,true),/injected write failure/);assert.equal(f.state.invites[0].status,'待接受');assert.equal(f.state.grants.length,0);assert.ok(f.events.includes('rollback'));});
test('S08 reject/cancel never grant, role change and revoke target immutable current grant; stale invite cannot alter regrant',async()=>{
 const f=fixture();let {id}=await f.repo.invite(owner,boardId,inviteInput);await f.repo.respond(recipient,id,false);assert.equal(f.state.invites[0].status,'已拒絕');assert.equal(f.state.grants.length,0);await assert.rejects(f.repo.respond(recipient,id,true),{status:404});
 ({id}=await f.repo.invite(owner,boardId,inviteInput));await f.repo.change(owner,boardId,id,undefined,true);assert.equal(f.state.invites[1].status,'已撤銷');await assert.rejects(f.repo.respond(recipient,id,true),{status:404});
 ({id}=await f.repo.invite(owner,boardId,inviteInput));await f.repo.change(owner,boardId,id,'編輯者',false);await f.repo.respond(recipient,id,true);await f.repo.change(owner,boardId,id,'檢視者',false);assert.equal(f.state.grants[0].role,'檢視者');assert.equal(f.state.invites[2].role,'編輯者');await f.repo.change(owner,boardId,id,undefined,true);assert.ok(f.state.grants[0].revoked_at);assert.equal(f.state.invites[2].status,'已接受');
 const fresh=await f.repo.invite(owner,boardId,inviteInput);await f.repo.respond(recipient,fresh.id,true);await assert.rejects(f.repo.change(owner,boardId,id,'編輯者',false),{status:404});assert.equal(f.state.grants[0].source_invitation_id,fresh.id);assert.equal(f.state.grants[0].role,'檢視者');
});
test('S08 internal rule save uses exact member IDs and cannot grant outsider or overwrite direct shares',async()=>{
  const f=fixture({scope:'project',recipientRole:'檢視者'});
  const initial=await f.repo.sharing(owner,boardId);
  await f.repo.updateRules(owner,boardId,{version:initial.version,accessMode:'僅限指定成員',allowedMemberIds:[recipient.id],memberPermissions:[{userId:recipient.id,permission:'編輯者'}]});
  assert.deepEqual(f.state.rules,[[boardId,recipient.id,1,'編輯者'],[boardId,owner.id,1,null]]);
  const {version}=await f.repo.sharing(owner,boardId);
  await assert.rejects(f.repo.updateRules(owner,boardId,{version,accessMode:'僅限指定成員',allowedMemberIds:[other.id],memberPermissions:[]}),{status:400});
  assert.equal(f.state.rules.length,2);
  assert.equal(f.state.grants.length,0);
  await assert.rejects(f.repo.updateRules(owner,boardId,{version,accessMode:'團隊成員皆可存取',allowedMembers:[recipient.email],memberPermissions:[]}),{status:400});
});
test('S26 sharing shows the effective project role and rejects stale board forms on parent changes',async()=>{
  for(const recipientRole of ['編輯者',null]){
    const f=fixture({scope:'project',recipientRole});
    f.state.projectRole='檢視者';
    const share=()=>f.repo.sharing(owner,boardId);
    const save=(snapshot,permission)=>f.repo.updateRules(owner,boardId,{...snapshot,
      memberPermissions:permission?[{userId:recipient.id,permission}]:[]});
    const find=data=>data.members.find(member=>member.userId===recipient.id);
    const initial=await share();
    assert.equal(find(initial).role,'檢視者');
    assert.equal(find(initial).source,'project');
    assert.equal(find(initial).currentRole,recipientRole?'viewer':'guest-viewer');
    await save(initial,'編輯者');
    const edited=await share();
    assert.equal(find(edited).currentRole,recipientRole?'editor':'guest-editor');
    await save(edited,'blocked');
    const blocked=await share();
    assert.equal(find(blocked).currentRole,null);
    f.state.projectRole='編輯者';
    await assert.rejects(save(blocked,null),{status:409});
    assert.equal(find(await share()).currentRole,null);
    await save(await share(),null);
    assert.equal(find(await share()).currentRole,recipientRole?'editor':'guest-editor');
    f.state.projectRole='blocked';
    assert.equal(find(await share()),undefined);
    await assert.rejects(f.repo.invite(owner,boardId,inviteInput),{status:409});
  }
});
test('S26 project removal blocks an old board link before a request is created, including stale forms',async()=>{
  for(const recipientRole of [null,'編輯者']){
    const f=fixture({scope:'project',recipientRole});
    assert.deepEqual(await f.repo.own(recipient,boardId),{request:null,invitationId:null});
    f.state.projectRole='blocked';
    assert.deepEqual(await f.repo.own(recipient,boardId),{request:null,invitationId:null,projectAccessRequired:true});
    await assert.rejects(f.repo.submit(recipient,boardId,{permission:'編輯者'}),{status:403,message:/恢復專案權限/});
    assert.equal(f.writes.length,0);
  }
});
test('S26 only an actionable board invitation prevents an access request',async()=>{
  const f=fixture({scope:'project',journal:{capture:async()=>({roles:new Map([[owner.id,'owner']])}),append:async()=>{}}});
  const {id}=await f.repo.invite(owner,boardId,inviteInput);
  assert.equal((await f.repo.own(recipient,boardId)).invitationId,id);
  await assert.rejects(f.repo.submit(recipient,boardId,{permission:'檢視者'}),{status:409});
  // A pre-upgrade invitation whose original sender is no longer a manager.
  f.state.invites[0].invited_by_user_id=other.id;
  assert.equal((await f.repo.own(recipient,boardId)).invitationId,null);
  assert.equal(f.state.invites[0].status,'待接受');
  await f.repo.submit(recipient,boardId,{permission:'檢視者'});
  assert.equal(f.state.invites[0].status,'已撤銷');
  assert.equal(f.state.request.userId,recipient.id);
  assert.deepEqual(f.state.grants,[]);
});
test('S26 a pending board request survives project removal for rejection or cancellation only',async()=>{
  for(const decision of ['reject','cancel']){
    const f=fixture({scope:'project',journal:{capture:async()=>({roles:new Map([[owner.id,'owner']])}),append:async()=>{}}});
    const {id}=await f.repo.submit(recipient,boardId,{permission:'編輯者'});
    const pending=async()=> (await f.repo.sharing(owner,boardId)).requests[0];
    assert.equal((await pending()).projectAccessRequired,undefined);
    f.state.projectRole='blocked';
    assert.deepEqual(await f.repo.own(recipient,boardId),{request:{id,permission:'編輯者'},invitationId:null,projectAccessRequired:true});
    assert.deepEqual(await f.repo.own(other,boardId),{request:null,invitationId:null});
    assert.equal((await pending()).projectAccessRequired,true);
    await assert.rejects(f.repo.decide(owner,boardId,id,'approve'),{status:403,message:/專案權限/});
    assert.equal(f.writes.length,1);
    f.state.projectRole=null;
    assert.equal((await pending()).projectAccessRequired,undefined);
    f.state.projectRole='blocked';
    assert.equal((await f.repo.decide(decision==='reject'?owner:recipient,boardId,id,decision)).accessChanged,false);
    assert.equal(await pending(),undefined);
    assert.deepEqual(f.state.grants,[]);
  }
});
test('S26 a stale invitation or direct editor grant cannot bypass project exclusion',async()=>{
  const f=fixture({scope:'project'});
  const {id}=await f.repo.invite(owner,boardId,inviteInput);
  f.state.projectRole='blocked';
  await assert.rejects(f.repo.respond(recipient,id,true),{status:409});
  f.state.grants.push({board_id:boardId,user_id:recipient.id,role:'編輯者',revoked_at:null});
  const acl=createTeamBoardAclAdapter(f.pool);
  const who={boardId,userId:recipient.id,email:recipient.email};
  assert.equal(await acl.getBoardRole(f.pool,who),null);
  assert.deepEqual(await acl.getBoardRoles(f.pool,[who]),[null]);
});
test('03 missing or stale version rejects the complete form, even after a rejoin with no overrides',async()=>{
  const f=fixture({scope:'team',recipientRole:'檢視者'});
  const initial=await f.repo.sharing(owner,boardId);
  const update={accessMode:'僅限指定成員',allowedMemberIds:[recipient.id],memberPermissions:[]};
  await assert.rejects(f.repo.updateRules(owner,boardId,update),{status:409});
  f.state.membershipVersion='second';
  await assert.rejects(f.repo.updateRules(owner,boardId,{...update,version:initial.version}),{status:409});
  assert.deepEqual(f.writes,[]);
  const fresh=await f.repo.sharing(owner,boardId);
  await f.repo.updateRules(owner,boardId,{...update,version:fresh.version});
  assert.equal(f.state.mode,'僅限指定成員');
});
test('11 locked owner and self rules reject role and selection changes before writes',async()=>{
  const f=fixture({scope:'team',recipientRole:'編輯者'});
  const initial=await f.repo.sharing(owner,boardId);
  for(const [actor,target,reason] of [[owner,owner,/擁有者/],[recipient,owner,/擁有者/],[recipient,recipient,/自己/]]){
    const rule={userId:target.id,permission:'檢視者'};
    await assert.rejects(f.repo.updateRules(actor,boardId,{...initial,memberPermissions:[rule]}),{status:403,message:reason});
    await assert.rejects(f.repo.updateRules(actor,boardId,{...initial,allowedMemberIds:[target.id]}),{status:403,message:reason});
  }
  assert.deepEqual(f.writes,[]);
  const override={userId:recipient.id,permission:'編輯者'};
  await f.repo.updateRules(owner,boardId,{...initial,memberPermissions:[override]});
  const session=await f.repo.sharing(recipient,boardId);
  await assert.rejects(f.repo.updateRules(recipient,boardId,{...session,memberPermissions:[]}),{status:403});
  await f.repo.updateRules(recipient,boardId,{...session,accessMode:'僅限指定成員'});
  assert.deepEqual(f.state.rules,[[boardId,recipient.id,1,'編輯者']]);
  const selected=await f.repo.sharing(owner,boardId);
  await f.repo.updateRules(owner,boardId,{...selected,allowedMemberIds:[]});
  assert.deepEqual(f.state.rules,[[boardId,owner.id,1,null]]);
});
test('11 mode changes retain existing protected rules without exposing or changing hidden overrides',async()=>{
  const f=fixture({scope:'team',recipientRole:'管理員'});
  // A role set before promotion is now read-only, even though it has no effect.
  f.state.rules.push([boardId,recipient.id,0,'編輯者']);
  const initial=await f.repo.sharing(owner,boardId);
  assert.equal(initial.members.find(m=>m.userId===recipient.id).currentRole,'owner');
  await assert.rejects(f.repo.updateRules(owner,boardId,{...initial,accessMode:'僅限指定成員',memberPermissions:[]}),{status:403});
  await f.repo.updateRules(owner,boardId,{...initial,accessMode:'僅限指定成員'});
  const restricted=await f.repo.sharing(owner,boardId);
  assert.deepEqual(restricted.allowedMemberIds,[owner.id]);
  assert.deepEqual(restricted.memberPermissions,[]);
  await assert.rejects(f.repo.updateRules(owner,boardId,{...restricted,allowedMemberIds:[owner.id,recipient.id]}),{status:403});
  await assert.rejects(f.repo.updateRules(owner,boardId,{...restricted,memberPermissions:[{userId:recipient.id,permission:'檢視者'}]}),{status:403});
  await f.repo.updateRules(owner,boardId,{...restricted,accessMode:'團隊成員皆可存取',allowedMemberIds:[]});
  const all=await f.repo.sharing(owner,boardId);
  assert.deepEqual(all.allowedMemberIds,[owner.id]);
  assert.deepEqual(all.memberPermissions,initial.memberPermissions);
});
test('S08 personal direct grants list and authorize by stable ID (not reused email), viewer/edit/delete distinction',async()=>{
 const acl=createTeamBoardAclAdapter({});let permission='檢視者';const calls=[];
 const db={async execute(s,a){calls.push([s,a]);if(s.startsWith('SELECT project_id'))return [[{projectId:null,directTeamId:null}]];if(s.includes('owner_user_id = ?')&&s.includes('FROM boards WHERE'))return [a[1]===owner.id?[{id:boardId}]:[]];if(s.includes('FROM boards b')&&s.includes('owner_user_id = ?')&&s.includes('b.project_id IS NULL'))return [a[0]===owner.id?[{id:boardId,accessRole:'owner'}]:[]];if(s.includes('FROM board_members i JOIN boards'))return [a[0]===recipient.id&&permission?[{id:boardId,projectId:null,directTeamId:null,creatorId:owner.id,guestPermission:permission}]:[]];if(s.includes('FROM boards b LEFT JOIN projects'))return [[]];if(s.includes('SELECT role AS permission FROM board_members'))return [a[1]===recipient.id&&permission?[{permission}]:[]];throw Error(s);}};
 const r={boardId,userId:recipient.id,email:'changed@invalid.example'};assert.equal(await acl.getBoardRole(db,r),'guest-viewer');assert.equal(await acl.authorizeBoard(db,{...r,action:'board:read'}),true);assert.equal(await acl.authorizeBoard(db,{...r,action:'board:edit'}),false);assert.equal(await acl.authorizeBoard(db,{...r,action:'board:delete'}),false);const list=await acl.listBoards(db,r);assert.equal(list.length,1);assert.equal(list[0].isDirectShare,true);assert.equal(list[0].canMove,false);
 assert.equal(await acl.authorizeBoard(db,{...r,userId:other.id,email:recipient.email,action:'board:read'}),false);permission='編輯者';assert.equal(await acl.authorizeBoard(db,{...r,action:'workflow:execute'}),true);permission=null;assert.equal(await acl.authorizeBoard(db,{...r,action:'board:read'}),false);assert.ok(calls.every(([s])=>!s.includes('board_team_guest_invitations')));
});
test('sharing follows the effective board role and rechecks it for mutations', async () => {
 const rules = { accessMode:'團隊成員皆可存取', allowedMemberIds:[], memberPermissions:[] };
 const internal = fixture({scope:'project',recipientRole:'編輯者'});
 const initial=await internal.repo.sharing(recipient,boardId);
 assert.equal(initial.teamId,'team-a');
 await internal.repo.updateRules(recipient,boardId,{...rules,version:initial.version});
 await internal.repo.updateRules(owner,boardId,{...rules,version:initial.version,memberPermissions:[{userId:recipient.id,permission:'檢視者'}]});
 const count = internal.writes.length;
 await assert.rejects(internal.repo.sharing(recipient,boardId),{status:403});
 await assert.rejects(internal.repo.updateRules(recipient,boardId,{...rules,version:initial.version}),{status:403});
 assert.equal(internal.writes.length,count);

 const personal = fixture();
 const {id} = await personal.repo.invite(owner,boardId,{...inviteInput,permission:'編輯者'});
 await personal.repo.respond(recipient,id,true);
 await assert.rejects(personal.repo.sharing(recipient,boardId),{status:403});
 await assert.rejects(personal.repo.invite(recipient,boardId,{email:other.email,permission:'檢視者'}),{status:403});
});
test('S08 HTTP requires cookie, origin, expectedAccountId; routes all mutations and rechecks after successful commit only',async()=>{
 const calls=[],rechecks=[];const pool={async execute(s,a){assert.match(s,/account_sessions/);return [a[0].equals(hashSessionToken('s08'))?[owner]:[]];}};
 const repo=new Proxy({}, {get:(_,name)=>async(...args)=>{calls.push([name,args]);if(name==='inbox')return [];if(name==='sharing')return {guests:[]};return {ok:true,boardId,accessChanged:name==='change'};}});
 const server=createServer((req,res)=>void handleBoardSharingRequest({req,res,pathname:new URL(req.url,'http://x').pathname,pool,allowedOrigins:new Set([origin]),repository:repo,rooms:{recheckBoardAccess:id=>rechecks.push(id)}}));await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;const headers={cookie:'overdrive_account_session=s08',origin,'content-type':'application/json'};
 try{const send=(path,method='GET',body={},h=headers)=>fetch(base+path,{method,headers:h,...(method==='GET'?{}:{body:JSON.stringify(body)})});assert.equal((await send('/api/board-guest-invitations','GET',{},{})).status,401);assert.equal((await send(`/api/boards/${boardId}/guests`,'POST',{expectedAccountId:owner.id},{...headers,origin:'https://bad.invalid'})).status,403);assert.equal((await send(`/api/boards/${boardId}/guests`,'POST',{expectedAccountId:other.id})).status,409);assert.equal(calls.length,0);assert.equal(rechecks.length,0);
  for(const [path,method,op] of [[`/api/boards/${boardId}/sharing`,'GET','sharing'],[`/api/boards/${boardId}/sharing`,'PUT','updateRules'],[`/api/boards/${boardId}/guests`,'POST','invite'],[`/api/boards/${boardId}/guests/i`,'PUT','change'],[`/api/boards/${boardId}/guests/i`,'DELETE','change'],['/api/board-guest-invitations','GET','inbox'],['/api/board-guest-invitations/i/accept','POST','respond'],['/api/board-guest-invitations/i/reject','POST','respond']]){const r=await send(path,method,{expectedAccountId:owner.id});assert.ok(r.ok,`${method} ${path}`);assert.equal((await r.json()).accountId,owner.id);assert.equal(calls.at(-1)[0],op);assert.equal(calls.at(-1)[1][0].id,owner.id);}
  assert.equal(rechecks.length,3);
 }finally{await new Promise(r=>server.close(r));}
});
test('S09 journal failure rolls back invitation mutation; append occurs before commit',async()=>{
 let f,fail=true;const calls=[];
 const journal={async capture(db,type,id){assert.equal(type,'board');assert.equal(id,boardId);calls.push('capture');return {state:[],audience:[owner.id]};},async append(db,e){assert.equal(e.action,'board.invitation.created');assert.equal(f.events.at(-1),'board-lock');assert.equal(f.state.invites.length,1);calls.push('append');if(fail)throw Error('journal failed');}};
 f=fixture({journal});await assert.rejects(f.repo.invite(owner,boardId,inviteInput),/journal failed/);assert.equal(f.state.invites.length,0);assert.ok(f.events.includes('rollback'));assert.ok(!f.events.includes('commit'));fail=false;await f.repo.invite(owner,boardId,inviteInput);assert.equal(f.state.invites.length,1);assert.deepEqual(calls,['capture','append','capture','append']);assert.equal(f.events.at(-2),'commit');
});
