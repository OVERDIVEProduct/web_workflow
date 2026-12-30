import test from 'node:test';
import assert from 'node:assert/strict';
import { t } from '../src/features/preferences/translations.ts';
import { readTeamData,writeTeamData,refreshTeamData,resetTeamData,mutateTeam,mutateProject,teamStatus,getTeamInvitations,invalidateTeamManagement } from '../src/features/teams/teamStore.ts';
const accountKey='overdrive:registered-account-id';
const legacyKey=id=>`overdrive:team-preview:account:${id}`;
function setup(id='A') {const map=new Map([[accountKey,id]]);globalThis.localStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)};globalThis.window=new EventTarget();resetTeamData();return map;}
const team={id:'formal',name:'MySQL',owner:'A',ownerUserId:'A',createdAt:1,members:[]};
const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
function server(id,items=[team]) {globalThis.fetch=async url=>response(url.endsWith('/api/teams')?{accountId:id,teams:items}:url.endsWith('/api/projects')?{accountId:id,projects:[]}:{accountId:id,invitations:[]});}
test('S06 local teams, invites and projects cannot become formal authority; all local data preserved',async()=>{
 const map=setup();const old={teams:[{id:'legacy',members:[]}],projects:[{id:'p',teamId:'legacy',name:'P',description:'',priority:null}],invitations:[{id:'old'}]};map.set(legacyKey('A'),JSON.stringify(old));
 assert.equal(readTeamData().teams.length,0);assert.equal(readTeamData().projects.length,0);assert.equal(readTeamData().invitations.length,0);
 server('A');await refreshTeamData();assert.deepEqual(readTeamData().teams.map(x=>x.id),['formal']);assert.equal(map.get(legacyKey('A')),JSON.stringify(old));
 assert.throws(()=>writeTeamData({...readTeamData(),projects:[{...old.projects[0],name:'New'}]}),/未覆寫原始資料/);assert.equal(map.get(legacyKey('A')),JSON.stringify(old));
});
test('S05 server error does not fallback to local team; failed authorization clears cache',async()=>{
 const map=setup();map.set(legacyKey('A'),JSON.stringify({teams:[{id:'legacy',members:[]}],projects:[]}));server('A');await refreshTeamData();assert.equal(readTeamData().teams.length,1);globalThis.fetch=async()=>response({error:'失效'},401);await refreshTeamData();assert.equal(readTeamData().teams.length,0);assert.equal(teamStatus().error,t('zh-TW','requestSignIn'));
});
test('S05 late old-account response is discarded; account mismatch does not expose teams',async()=>{
 const map=setup();let release;const gate=new Promise(r=>release=r);globalThis.fetch=async url=>{await gate;return response(url.endsWith('/api/teams')?{accountId:'A',teams:[team]}:url.endsWith('/api/projects')?{accountId:'A',projects:[]}:{accountId:'A',invitations:[]});};const old=refreshTeamData();map.set(accountKey,'B');resetTeamData();server('B',[]);await refreshTeamData();release();await old;assert.equal(readTeamData().teams.length,0);server('A');await refreshTeamData();assert.equal(readTeamData().teams.length,0);assert.match(teamStatus().error,/不一致/);
});
test('S05 mutation sends expected account ID and refreshes authority without writing team storage',async()=>{
 const map=setup();server('A',[]);await refreshTeamData();const calls=[];globalThis.fetch=async(url,options)=>{calls.push([url,options]);if(options.method==='POST')return response({id:'formal'},201);return response(url.endsWith('/api/teams')?{accountId:'A',teams:[team]}:url.endsWith('/api/projects')?{accountId:'A',projects:[]}:{accountId:'A',invitations:[]});};await mutateTeam('/api/teams','POST',{name:'MySQL'});assert.equal(JSON.parse(calls[0][1].body).expectedAccountId,'A');assert.equal(calls[0][1].credentials,'include');assert.equal(readTeamData().teams.length,1);assert.equal(map.has(legacyKey('A')),false);
});
test('S05 corrupted legacy storage is never overwritten by project preview writes',()=>{
 const map=setup();map.set(legacyKey('A'),'{invalid-json');assert.throws(()=>writeTeamData({teams:[],projects:[]}),/未覆寫原始資料/);assert.equal(map.get(legacyKey('A')),'{invalid-json');
});

test('05/09 transient reads preserve the last good data while successful slices still update', async () => {
  setup();
  const endpoints = ['teams','team-invitations','projects'];
  let failed, version = 0;
  globalThis.fetch = async (url, options) => {
    assert.ok(options.signal instanceof AbortSignal);
    const name = url.split('/').pop();
    if (name === failed) {
      if (name === 'teams') throw new TypeError('offline');
      if (name === 'team-invitations') throw new DOMException('timeout', 'TimeoutError');
      return response({error:'unavailable'}, 503);
    }
    return response({accountId:'A', [name === 'team-invitations' ? 'invitations' : name]: [{version}]});
  };
  await refreshTeamData();
  for (const name of endpoints) {
    const before = readTeamData();
    failed = name;
    version++;
    await refreshTeamData();
    assert.ok(teamStatus().error);
    assert.equal(teamStatus().ready, true);
    const data = readTeamData();
    for (const key of ['teams','invitations','projects']) {
      const unavailable = name === (key === 'invitations' ? 'team-invitations' : key);
      assert.equal(data[key][0].version, unavailable ? before[key][0].version : version);
    }
  }
  failed = undefined;
  await refreshTeamData(true);
  assert.equal(teamStatus().error, '');
  assert.equal(readTeamData().projects[0].version, version);
});

test('09 successful role PATCH survives GET projects failure and a retry sends only reads', async () => {
  setup();
  server('A');
  await refreshTeamData();
  const writes = [];
  let available = false;
  globalThis.fetch = async (url,options) => {
    if (options.method !== 'GET') {
      writes.push(options.method);
      assert.equal(JSON.parse(options.body).expectedAccountId, 'A');
      return response({ok:true});
    }
    if (url.endsWith('/api/projects')) return available
      ? response({accountId:'A', projects:[{id:'p'}]}) : response({},503);
    if (url.endsWith('/api/teams')) return response({accountId:'A',teams:[{...team,members:[{userId:'B',role:'編輯者'}]}]});
    return response({accountId:'A',invitations:[]});
  };
  await mutateTeam('/api/teams/formal/members/B','PATCH',{role:'編輯者'});
  assert.ok(teamStatus().error);
  assert.equal(readTeamData().teams[0].members[0].role,'編輯者');
  available = true;
  await refreshTeamData(true);
  assert.equal(teamStatus().error, '');
  assert.deepEqual(writes,['PATCH']);
  assert.equal(readTeamData().projects[0].id,'p');
});

test('05 a delayed roster cannot restore access after a newer refresh, even when projects fail', async () => {
  setup();
  server('A',[{...team,canManage:true}]);
  await refreshTeamData();
  const gate = Promise.withResolvers();
  globalThis.fetch = async url => {
    await gate.promise;
    return response(url.endsWith('/teams') ? {accountId:'A',teams:[{...team,canManage:true}]} :
      url.endsWith('/projects') ? {accountId:'A',projects:[]} : {accountId:'A',invitations:[{id:'old'}]});
  };
  const old = refreshTeamData();
  globalThis.fetch = async url => url.endsWith('/projects') ? response({},500) : response(url.endsWith('/teams')
    ? {accountId:'A',teams:[{...team,canManage:false}]} : {accountId:'A',invitations:[]});
  await refreshTeamData(true);
  gate.resolve();
  await old;
  assert.equal(readTeamData().teams[0].canManage, false);
  assert.deepEqual(readTeamData().invitations, []);
  assert.ok(teamStatus().error);
});

test('05 a denied invitation list removes cached manager controls even when the team refresh fails', async () => {
  setup();
  server('A',[{...team,canManage:true,canDelete:true}]);
  await refreshTeamData();
  globalThis.fetch = async () => response({},503);
  invalidateTeamManagement(readTeamData().teams[0],403);
  await refreshTeamData();
  assert.equal(readTeamData().teams[0].canManage,false);
  assert.equal(readTeamData().teams[0].canDelete,false);
  invalidateTeamManagement(readTeamData().teams[0],404);
  await refreshTeamData();
  assert.deepEqual(readTeamData().teams,[]);
});

test('05 an old manager invitation response is discarded after a session switch', async () => {
  const map = setup();
  server('A');
  await refreshTeamData();
  const gate = Promise.withResolvers();
  globalThis.fetch = async () => {
    await gate.promise;
    return response({accountId:'A',invitations:[{id:'private'}]});
  };
  const old = getTeamInvitations(team.id);
  map.set(accountKey,'B');
  resetTeamData();
  server('B',[]);
  await refreshTeamData();
  gate.resolve();
  await assert.rejects(old,/切換/);
  assert.deepEqual(readTeamData().teams,[]);
});

test('05/09 manager writes distinguish a changed session from a business conflict', async () => {
  setup();
  server('A');
  await refreshTeamData();
  const invite = () => mutateTeam('/api/teams/formal/invitations','POST',{email:'person@example.test'});
  globalThis.fetch = async () => response({error:'duplicate'},409);
  await assert.rejects(invite(),{status:409});
  assert.equal(readTeamData().teams.length,1);
  globalThis.fetch = async () => response({error:'session changed',code:'TEAM_SESSION_CHANGED'},409);
  await assert.rejects(invite(),{status:409,code:'TEAM_SESSION_CHANGED'});
  assert.deepEqual(readTeamData(),{teams:[],projects:[],invitations:[]});
});

test('S06 project API is authoritative and mutations bind account then refresh without writing legacy storage',async()=>{
 const map=setup();const local={teams:[],projects:[{id:'old'}]};map.set(legacyKey('A'),JSON.stringify(local));const calls=[];let projects=[];
 globalThis.fetch=async(url,opts)=>{calls.push([url,opts]);if(opts.method==='POST'){projects=[{id:'formal-project',teamId:'formal',name:'DB project'}];return response({id:'formal-project'},201);}return response(url.endsWith('/api/teams')?{accountId:'A',teams:[team]}:url.endsWith('/api/projects')?{accountId:'A',projects}:{accountId:'A',invitations:[]});};
 await refreshTeamData();assert.equal(readTeamData().projects.length,0);await mutateProject('/api/projects','POST',{teamId:'formal',name:'DB project'});assert.equal(readTeamData().projects[0].id,'formal-project');assert.equal(JSON.parse(calls.find(x=>x[1].method==='POST')[1].body).expectedAccountId,'A');assert.equal(map.get(legacyKey('A')),JSON.stringify(local));map.set(accountKey,'B');assert.equal(readTeamData().projects.length,0);
});
