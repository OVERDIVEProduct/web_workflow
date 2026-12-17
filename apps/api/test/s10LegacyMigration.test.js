import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sha256,verifyBackup,buildLegacyPlan} from '../scripts/s10LegacyPlan.js';
import {isolationOptions,inspectDatabase,main} from '../scripts/migrateS10.js';
import {schemaContract,schemaChecksum,schemaVersion} from '../src/schemaContract.js';
const board='00000000-0000-4000-8000-000000000001', account='00000000-0000-4000-8000-000000000002';
const document={id:board,nodes:[{id:'n',type:'manualTrigger',position:{x:10,y:20},data:{label:'start',pinnedData:[{json:{test:1}}]}}],edges:[],groups:[]};
const entry=(key,value)=>({key,scope:'unverified',raw:JSON.stringify(value)});
const payload=()=>({origin:'http://localhost:5173',createdAt:'2026-12-14T00:00:00Z',accountScope:account,localStorage:[entry('overdrive:boards',[{id:board,name:'synthetic',storage:'local'}]),entry('overdrive:workflow:'+board,document)],indexedDB:{present:true,records:[{key:board,value:document,scope:'unverified'}]},databaseInventory:[]});
const wrap=value=>{const payloadJson=JSON.stringify(value);return {format:'overdrive.s10.browser-backup.v1',payloadJson,sha256:sha256(payloadJson)};};
test('S10 hash verifies raw JSON, Pin Data and exact original ID; corruption fails closed',()=>{
 const value=payload(),backup=wrap(value);assert.deepEqual(verifyBackup(backup),value);const plan=buildLegacyPlan(backup);assert.equal(plan.writeEnabled,false);assert.equal(plan.items[0].id,board);assert.ok(plan.items[0].reasons.includes('identity-review-required'));assert.ok(!plan.items[0].reasons.includes('document-conflict'));assert.ok(!JSON.stringify(plan).includes('pinnedData'));assert.throws(()=>verifyBackup({...backup,payloadJson:backup.payloadJson+' '}),/hash invalid/);
});
test('S10 explicit owner mapping binds exact backup and content, never authorizes apply',()=>{
 const backup=wrap(payload()),p=buildLegacyPlan(backup);const review={backupSha256:backup.sha256,identities:[{kind:'board',id:board,userId:account,sourceHash:p.items[0].sourceHash,evidence:'synthetic reviewer confirmation'}]};const reviewed=buildLegacyPlan(backup,review);assert.equal(reviewed.items[0].reviewedUserId,account);assert.equal(reviewed.items[0].status,'blocked-until-reviewed');assert.equal(reviewed.writeEnabled,false);assert.throws(()=>buildLegacyPlan(backup,{...review,backupSha256:'bad'}),/not bound/);assert.throws(()=>buildLegacyPlan(backup,{...review,identities:[...review.identities,...review.identities]}),/Duplicate reviewed/);
});
test('S10 conflicts, orphan documents, malformed JSON, missing organization and old cache never import',()=>{
 const v=payload();v.indexedDB.records[0].value={...document,nodes:[]};v.indexedDB.records.push({key:'unlisted',value:{id:'unlisted',nodes:[],edges:[]}});v.localStorage.push(entry('overdrive:server-boards',[{id:board,name:'stale'}]),entry('overdrive:team-preview',{teams:[],projects:[{id:'project-old',teamId:'absent'}]}),{key:'overdrive:workflow:broken',scope:'unverified',raw:'{'});const p=buildLegacyPlan(wrap(v));const b=p.items.find(x=>x.kind==='board');assert.ok(b.reasons.includes('document-conflict'));assert.ok(b.reasons.includes('server-reference-conflict'));assert.ok(p.items.find(x=>x.kind==='project').reasons.includes('team-reference-needs-db-review'));assert.ok(p.issues.some(x=>x.code==='orphan-document-no-catalogue'));assert.ok(p.issues.some(x=>x.code==='malformed-json'));assert.equal(p.writeEnabled,false);
});
test('S10 CLI refuses apply and production-shaped DB arguments; verified unpack creates no overwrite',async()=>{
 await assert.rejects(main(['--database=overdrive','--apply'],{}),/no apply/);assert.throws(()=>isolationOptions({MYSQL_HOST:'127.0.0.1',MYSQL_PORT:'3306',MYSQL_DATABASE:'overdrive',MYSQL_USER:'overdrive_app'},'overdrive'),/isolated/);assert.throws(()=>isolationOptions({MYSQL_HOST:'remote',MYSQL_PORT:'33306',MYSQL_DATABASE:'overdrive',MYSQL_USER:'overdrive_app'},'overdrive'),/isolated/);assert.equal(isolationOptions({MYSQL_HOST:'127.0.0.1',MYSQL_PORT:'33306',MYSQL_DATABASE:'overdrive',MYSQL_USER:'diagnostic'},'overdrive').port,33306);
 const dir=mkdtempSync(join(tmpdir(),'s10-offline-test-'));try{const backup=wrap(payload());const src=join(dir,'backup.json'),out=join(dir,'plan.json'),unpack=join(dir,'unpacked.json');writeFileSync(src,JSON.stringify(backup));const result=await main([`--backup=${src}`,`--out=${out}`,`--unpack=${unpack}`]);assert.equal(result.writeEnabled,false);assert.deepEqual(JSON.parse(readFileSync(unpack,'utf8')),verifyBackup(backup));assert.deepEqual(JSON.parse(readFileSync(src,'utf8')),backup);await assert.rejects(main([`--backup=${src}`,`--out=${out}`]),{code:'EEXIST'});}finally{rmSync(dir,{recursive:true,force:true});}
});
test('S10 read-only schema diagnostic scans every declared table and FK without mutating data',async()=>{
 const sqls=[];const db={async query(sql){sqls.push(sql);if(sql.startsWith('SELECT DATABASE'))return [[{db:'overdrive',version:'8.4.4'}]];if(sql.startsWith('SELECT version,'))return [[{version:schemaVersion,checksum:schemaChecksum}]];if(sql.startsWith('SELECT \'table:'))return [[]];if(sql.includes('information_schema.TABLES'))return [[]];if(sql.includes('SUM(OCTET_LENGTH'))return [[{bytes:'0'}]];throw Error(sql.slice(0,120));},async execute(sql){sqls.push(sql);return [[{n:'0'}]];}};
 const report=await inspectDatabase(db);assert.equal(Object.keys(report.counts).length,schemaContract.tables.length);assert.equal(report.orphans.length,schemaContract.tables.reduce((s,t)=>s+t.foreignKeys.length,0));assert.ok(report.retirement.every(x=>x.dropAllowed===false));assert.ok(sqls.every(sql=>sql.startsWith('SELECT')));
});

test('S10.13 verifies storage scope independently of the envelope hash',()=>{
 const v=payload();
 const scoped={...entry('overdrive:boards:account:'+account,[]),scope:'selected-scope'};
 v.localStorage.push(scoped);
 assert.deepEqual(verifyBackup(wrap(v)),v);
 scoped.scope='unverified';
 assert.throws(()=>verifyBackup(wrap(v)),/scope mismatch/);
 scoped.scope='selected-scope';
 scoped.key='overdrive:boards:account:'+board;
 assert.throws(()=>verifyBackup(wrap(v)),/scope mismatch/);
 scoped.key='overdrive:boards';
 assert.throws(()=>verifyBackup(wrap({...v,localStorage:[scoped]})),/scope mismatch/);
});
test('S10.13 reports byte-identical duplicate IDs within a catalogue or IndexedDB store',()=>{
 const v=payload();
 const catalogue=JSON.parse(v.localStorage[0].raw);
 v.localStorage[0].raw=JSON.stringify([...catalogue,...catalogue]);
 v.indexedDB.records.push(v.indexedDB.records[0]);
 const plan=buildLegacyPlan(wrap(v));
 assert.ok(plan.items[0].reasons.includes('duplicate-catalogue-id'));
 assert.ok(plan.items[0].reasons.includes('duplicate-document-key'));
 assert.ok(plan.issues.some(issue=>issue.code==='duplicate-document-key'));
 assert.equal(plan.writeEnabled,false);
});
