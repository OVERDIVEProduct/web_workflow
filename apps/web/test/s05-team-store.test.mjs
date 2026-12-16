import test from 'node:test';
import assert from 'node:assert/strict';
import { readTeamData,writeTeamData,refreshTeamData,resetTeamData,mutateTeam,mutateProject,teamStatus } from '../src/features/teams/teamStore.ts';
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
 const map=setup();map.set(legacyKey('A'),JSON.stringify({teams:[{id:'legacy',members:[]}],projects:[]}));server('A');await refreshTeamData();assert.equal(readTeamData().teams.length,1);globalThis.fetch=async()=>response({error:'失效'},401);await refreshTeamData();assert.equal(readTeamData().teams.length,0);assert.equal(teamStatus().error,'失效');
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

test('S06 project API is authoritative and mutations bind account then refresh without writing legacy storage',async()=>{
 const map=setup();const local={teams:[],projects:[{id:'old'}]};map.set(legacyKey('A'),JSON.stringify(local));const calls=[];let projects=[];
 globalThis.fetch=async(url,opts)=>{calls.push([url,opts]);if(opts.method==='POST'){projects=[{id:'formal-project',teamId:'formal',name:'DB project'}];return response({id:'formal-project'},201);}return response(url.endsWith('/api/teams')?{accountId:'A',teams:[team]}:url.endsWith('/api/projects')?{accountId:'A',projects}:{accountId:'A',invitations:[]});};
 await refreshTeamData();assert.equal(readTeamData().projects.length,0);await mutateProject('/api/projects','POST',{teamId:'formal',name:'DB project'});assert.equal(readTeamData().projects[0].id,'formal-project');assert.equal(JSON.parse(calls.find(x=>x[1].method==='POST')[1].body).expectedAccountId,'A');assert.equal(map.get(legacyKey('A')),JSON.stringify(local));map.set(accountKey,'B');assert.equal(readTeamData().projects.length,0);
});
