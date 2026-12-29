import test from 'node:test';
import assert from 'node:assert/strict';
import { checkBoardRegistration, inviteBoardGuest, updateBoardGuest, revokeBoardGuest, fetchBoardSharing, fetchBoardGuestInvitations, respondBoardGuestInvitation } from '../src/features/workflow/api/boardSharing.ts';
import { normalizeServerBoard, filterBoardList } from '../src/features/workflow/boardState.ts';
import { boardInviteFailure, boardRecipientIssue, sharingFailure, sharingSuccess } from '../src/features/workflow/sharingFeedback.ts';
const key='overdrive:registered-account-id';
function setup(t,id='a'){
  const oldStorage=globalThis.localStorage,oldFetch=globalThis.fetch;
  const store=new Map([[key,id]]),calls=[];
  globalThis.localStorage={getItem:k=>store.get(k)??null};
  globalThis.fetch=async(url,options)=>{calls.push({url,options});return Response.json({accountId:id,invitations:[]});};
  t.after(()=>{globalThis.localStorage=oldStorage;globalThis.fetch=oldFetch;});return {store,calls};
}
test('S22 only complete addresses are checked; recipient identifiers never enter the invitation',async t=>{
  const {calls}=setup(t);
  const {signal}=new AbortController();
  for(const value of ['','王小明','a','a@','a@domain','a@domain.','a@domain.c','a..b@example.test',
    'a@-domain.test','a@one.test,b@two.test','a'.repeat(65)+'@example.test','a@'+'a.'.repeat(126)+'com']){
    await assert.rejects(checkBoardRegistration('b',value,'a',signal));
    await assert.rejects(inviteBoardGuest('b',value,'檢視者','24h','a'));
  }
  await assert.rejects(checkBoardRegistration('b','a@example.test','another',signal));
  assert.equal(calls.length,0);
  const value='  New.User+1@EXAMPLE.test ';
  globalThis.fetch=async(url,options)=>{
    calls.push({url,options});
    return Response.json({accountId:'a',registered:true});
  };
  assert.equal(await checkBoardRegistration('board/a',value,'a',signal),true);
  const {url,options}=calls[0];
  assert.match(url,/board%2Fa\/email-registration$/);
  assert.equal(options.method,'POST');
  assert.equal(options.cache,'no-store');
  assert.deepEqual(JSON.parse(options.body),{email:'new.user+1@example.test',expectedAccountId:'a'});
  await inviteBoardGuest('board/a',value,'檢視者','24h','a');
  assert.deepEqual(JSON.parse(calls[1].options.body),{email:'new.user+1@example.test',permission:'檢視者',duration:'24h',expectedAccountId:'a'});
});
test('S22 registration failures, malformed responses and account changes are never treated as unregistered',async t=>{
  const {store}=setup(t);
  const check=()=>checkBoardRegistration('board','a@example.test','a',new AbortController().signal);
  for(const status of [401,403,409,429,503]){
    globalThis.fetch=async()=>Response.json({accountId:'a',registered:false},{status});
    await assert.rejects(check(),{status});
  }
  for(const body of [{accountId:'a'},{accountId:'a',registered:'false'},{accountId:'b',registered:true}]){
    globalThis.fetch=async()=>Response.json(body);
    await assert.rejects(check());
  }
  globalThis.fetch=async()=>{throw new TypeError('offline');};
  await assert.rejects(check());
  globalThis.fetch=async()=>{store.set(key,'b');return Response.json({accountId:'a',registered:true});};
  await assert.rejects(check());
});
test('S26 duplicate invitations distinguish inherited team, project, removed and expired access',()=>{
  const email='person@example.test';
  const data={ accountId:'self', members:[], guests:[], memberPermissions:[] };
  const issue=()=>boardRecipientIssue(email,undefined,data);
  assert.equal(boardRecipientIssue(email,email.toUpperCase(),data),'boardInviteSelf');
  assert.equal(issue(),undefined);
  data.members.push({userId:'self',email});
  assert.equal(issue(),'boardInviteSelf');
  data.members[0].userId='other';
  assert.equal(issue(),'boardInviteTeamMember');
  data.members[0].teamMember=false;
  assert.equal(issue(),'boardInviteProjectMember');
  data.memberPermissions.push({userId:'other',permission:'blocked'});
  assert.equal(issue(),'boardInviteRestoreMember');
  data.memberPermissions=[];
  data.members[0].source='personal';
  assert.equal(issue(),'boardInviteHasAccess');
  data.members=[];
  const guest={email:email.toUpperCase(),status:'待接受',expiresAt:null};
  data.guests.push(guest);
  assert.equal(issue(),'boardInvitePending');
  guest.expiresAt='2000-01-01T00:00:00Z';
  assert.equal(issue(),undefined);
  guest.status='已接受';
  assert.equal(issue(),'boardInviteHasAccess');
  guest.status='已拒絕';
  assert.equal(issue(),undefined);
});
test('11 bilingual sharing feedback covers API conflicts and access control without exposing unknown errors',()=>{
  for(const [message,text] of [
    ['不能邀請自己。','You cannot invite yourself.'],
    ['已發送邀請，正在等待對方接受。','An invitation is already pending.'],
    ['此會員已有白板存取權限。','already has access'],
    ['只有白板擁有者與內部編輯者可管理分享。','permission to manage sharing'],
  ]){
    const issue=new Error(message);
    assert.ok(boardInviteFailure(issue,'en').includes(text));
    assert.ok(boardInviteFailure(issue,'zh-TW').includes(message.includes('管理分享')?'管理此白板分享':message));
  }
  assert.ok(!boardInviteFailure(new Error('internal error'),'en').includes('internal error'));
  const excluded = new Error('請先恢復此會員的專案權限。');
  assert.match(boardInviteFailure(excluded,'en'),/project access/);
  const projectMember = new Error('此會員已有專案權限，請在白板成員清單設定。');
  assert.match(boardInviteFailure(projectMember,'en'),/project member/);
  assert.match(boardInviteFailure(projectMember,'zh-TW'),/專案/);
  assert.equal(sharingSuccess('remove','zh-TW'),'已從白板移除成員');
  assert.equal(sharingSuccess('remove','en'),'Member removed from the board');
  assert.match(sharingFailure('save',new Error('無法在此變更自己的白板權限。'),'en'),/your own board permissions/);
  assert.match(sharingFailure('save',new Error('無法在此變更白板擁有者的權限。'),'en'),/board owner/);
  assert.match(sharingFailure('request',new Error('請先聯絡專案管理者恢復專案權限，再申請白板存取。'),'en'),/restore your project access/);
  assert.match(sharingFailure('approve',new Error('請先恢復這位會員的專案權限。'),'en'),/project access before approving/);
});
test('S08 invite sends role, five deadline values, cookie and immutable session expectation',async t=>{
  const {calls}=setup(t);
  for(const duration of ['24h','3d','7d','30d','forever'])await inviteBoardGuest('board/a','b@example.invalid','檢視者',duration,'a');
  assert.deepEqual(calls.map(c=>JSON.parse(c.options.body).duration),['24h','3d','7d','30d','forever']);
  for(const c of calls){assert.match(c.url,/board%2Fa\/guests$/);assert.equal(c.options.credentials,'include');assert.equal(JSON.parse(c.options.body).expectedAccountId,'a');}
});
test('S26 guest edits and removals bind the original role, status, invitation ID and account',async t=>{
  const {calls}=setup(t);
  for (const status of ['待接受','已接受']) {
    await updateBoardGuest('b','i/1','編輯者','a',status,'檢視者');
    await revokeBoardGuest('b','i/1','a',status,'編輯者');
    const [change,remove] = calls.slice(-2);
    assert.equal(change.options.method,'PUT');
    assert.deepEqual(JSON.parse(change.options.body),{expectedRole:'檢視者',expectedStatus:status,permission:'編輯者',expectedAccountId:'a'});
    assert.equal(remove.options.method,'DELETE');
    assert.deepEqual(JSON.parse(remove.options.body),{expectedRole:'編輯者',expectedStatus:status,expectedAccountId:'a'});
  }
  await respondBoardGuestInvitation('i/1','accept','a');await respondBoardGuestInvitation('i/1','reject','a');
  assert.deepEqual(calls.slice(-2).map(c=>c.options.method),['POST','POST']);
  assert.ok(calls.every(c=>c.url.includes('i%2F1')));
  assert.ok(calls.every(c=>JSON.parse(c.options.body).expectedAccountId==='a'));
});
test('S08 mismatched account blocks mutation before network and stale response is rejected',async t=>{
  const {store,calls}=setup(t);await assert.rejects(inviteBoardGuest('b','c@example.invalid','編輯者','24h','other'));assert.equal(calls.length,0);
  globalThis.fetch=async()=>{store.set(key,'other');return Response.json({accountId:'a',guests:[{id:'secret'}]});};await assert.rejects(fetchBoardSharing('b','a'));
  globalThis.fetch=async()=>Response.json({accountId:'a',invitations:[]});await assert.rejects(fetchBoardGuestInvitations('other'));
});
test('S08 personal direct share and inherited access remain distinct in S07 list filter',()=>{
 const data=[{id:'a',name:'direct',isDirectShare:true},{id:'b',name:'team',teamId:'t',directTeamId:'t'},{id:'c',name:'project',projectId:'p',isMine:true}].map(normalizeServerBoard);assert.deepEqual(filterBoardList(data,'all','shared','').map(b=>b.id),['a']);assert.deepEqual(filterBoardList(data,'personal','shared','').map(b=>b.id),['a']);
});
