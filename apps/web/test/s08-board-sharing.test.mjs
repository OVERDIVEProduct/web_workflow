import test from 'node:test';
import assert from 'node:assert/strict';
import { inviteBoardGuest, updateBoardGuest, revokeBoardGuest, fetchBoardSharing, fetchBoardGuestInvitations, respondBoardGuestInvitation } from '../src/features/workflow/api/boardSharing.ts';
import { normalizeServerBoard, filterBoardList } from '../src/features/workflow/boardState.ts';
const key='overdrive:registered-account-id';
function setup(t,id='a'){
  const oldStorage=globalThis.localStorage,oldFetch=globalThis.fetch;
  const store=new Map([[key,id]]),calls=[];
  globalThis.localStorage={getItem:k=>store.get(k)??null};
  globalThis.fetch=async(url,options)=>{calls.push({url,options});return Response.json({accountId:id,invitations:[]});};
  t.after(()=>{globalThis.localStorage=oldStorage;globalThis.fetch=oldFetch;});return {store,calls};
}
test('S08 invite sends role, five deadline values, cookie and immutable session expectation',async t=>{
  const {calls}=setup(t);
  for(const duration of ['24h','3d','7d','30d','forever'])await inviteBoardGuest('board/a','b@example.invalid','檢視者',duration,'a');
  assert.deepEqual(calls.map(c=>JSON.parse(c.options.body).duration),['24h','3d','7d','30d','forever']);
  for(const c of calls){assert.match(c.url,/board%2Fa\/guests$/);assert.equal(c.options.credentials,'include');assert.equal(JSON.parse(c.options.body).expectedAccountId,'a');}
});
test('S08 role changes and revoke target invitation ID, not email; inbox accept/reject preserve account',async t=>{
  const {calls}=setup(t);await updateBoardGuest('b','i/1','編輯者','a');await revokeBoardGuest('b','i/1','a');await respondBoardGuestInvitation('i/1','accept','a');await respondBoardGuestInvitation('i/1','reject','a');
  assert.deepEqual(calls.map(c=>c.options.method),['PUT','DELETE','POST','POST']);assert.ok(calls.every(c=>c.url.includes('i%2F1')));assert.ok(calls.every(c=>JSON.parse(c.options.body).expectedAccountId==='a'));
});
test('S08 mismatched account blocks mutation before network and stale response is rejected',async t=>{
  const {store,calls}=setup(t);await assert.rejects(inviteBoardGuest('b','c@example.invalid','編輯者','24h','other'));assert.equal(calls.length,0);
  globalThis.fetch=async()=>{store.set(key,'other');return Response.json({accountId:'a',guests:[{id:'secret'}]});};await assert.rejects(fetchBoardSharing('b','a'));
  globalThis.fetch=async()=>Response.json({accountId:'a',invitations:[]});await assert.rejects(fetchBoardGuestInvitations('other'));
});
test('S08 personal direct share and inherited access remain distinct in S07 list filter',()=>{
 const data=[{id:'a',name:'direct',isDirectShare:true},{id:'b',name:'team',teamId:'t',directTeamId:'t'},{id:'c',name:'project',projectId:'p',isMine:true}].map(normalizeServerBoard);assert.deepEqual(filterBoardList(data,'all','shared','').map(b=>b.id),['a']);assert.deepEqual(filterBoardList(data,'personal','shared','').map(b=>b.id),['a']);
});
