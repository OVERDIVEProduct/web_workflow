import test from 'node:test';
import assert from 'node:assert/strict';
import { checksumFor, schemaContract, schemaVersion, schemaChecksum } from '../src/schemaContract.js';
import { localSteps, verifyMigrationManifest } from '../../../scripts/database/migration-manifest.mjs';
import { compareSchemas, typeRisk } from '../../../scripts/database/schema-diff.mjs';
import { explain, classify, routeFor } from '../../../scripts/database/local-plan.mjs';
import { localSettings, safeError } from '../../../scripts/database/local-migration.mjs';
import { statementsFor, runLocal } from '../../../scripts/database/local-upgrade.mjs';
import { compareProof } from '../../../scripts/database/local-backup.mjs';

const manifest = verifyMigrationManifest();
const steps = localSteps(manifest);
const ledger = checksum => [{version:schemaVersion,checksum}];
const current = schemaContract.tables[0];
const diff = update=>{
  const next = structuredClone(current);
  update(next);
  return compareSchemas({tables:[current]},{tables:[next]});
};

test('verified S14 paths do not replay old scripts or trust table counts',()=>{
  assert.deepEqual(steps.map(s=>s.revision),['013','014','015','016','017']);
  assert.deepEqual(steps.map(s=>s.before.tables.length),[29,30,30,32,33]);
  assert.deepEqual(steps.map(s=>s.after.tables.length),[30,30,32,33,34]);
  assert.equal(steps[0].to,steps[1].from);
  assert.equal(steps[1].to,steps[2].from);
  assert.equal(steps.at(-1).to,schemaChecksum);
  for (const s of steps) {
    assert.equal(statementsFor(s).length,s.revision==='014' ? 1 : 4);
    assert.throws(()=>statementsFor({...s,sha256:'0'.repeat(64)}),/校驗/);
    assert.throws(()=>statementsFor({...s,revision:'999'}),/格式/);
    assert.equal(classify(compareSchemas(s.before,s.after)),'low');
  }
  assert.deepEqual(routeFor(ledger(steps[0].from),steps),steps);
  assert.deepEqual(routeFor(ledger(steps[1].from),steps),steps.slice(1));
  assert.deepEqual(routeFor(ledger(steps[2].from),steps),steps.slice(2));
  assert.deepEqual(routeFor(ledger(steps[4].from),steps),steps.slice(4));
  assert.deepEqual(routeFor(ledger(schemaChecksum),steps),[]);
  for (const rows of [[],ledger('bad'),[...ledger(schemaChecksum),...ledger(schemaChecksum)],[{version:'S13',checksum:schemaChecksum}]]) {
    assert.equal(routeFor(rows,steps),null);
  }
});

test('the two S14 014 sources converge without replaying onboarding or sharing',()=>{
  const [sharing]=routeFor(ledger('decb5f0f0ea5d993f2e0b4c7678015295a10316cff207e5020055013c5a6d9c5'),steps);
  const legacy=routeFor(ledger('0051e05bbf3020ddd8cb7db71c846f8641eb985015b521c51d1379f19870c4b7'),steps);
  assert.equal(legacy.length,3);
  const [patch]=legacy;
  assert.equal(patch.to,steps[2].to);
  assert.deepEqual(compareSchemas(patch.before,patch.after).map(c=>[c.kind,c.to.name]),[['column','onboarding_stage']]);
  assert.deepEqual(statementsFor(patch),statementsFor(steps[1]));
  assert.match(statementsFor(patch)[0],/^ALTER TABLE user_accounts ADD COLUMN onboarding_stage /);
  assert.deepEqual(statementsFor({...patch,resume:true}),[]);
  assert.equal(sharing.revision,'015');
  assert.doesNotMatch(statementsFor(sharing).join(' '),/ALTER TABLE/i);
});

test('tampered source and dependency declarations cannot be selected',()=>{
  for (const change of [
    m=>m.localUpgrades.reverse(),
    m=>m.localUpgrades[0].addedTables.push('missing'),
    m=>m.localUpgrades[0].from='0'.repeat(64),
    m=>m.localUpgrades[2].legacySharingChecksum='0'.repeat(64),
    m=>m.migrations.at(-1).dependsOn=[],
    m=>m.localUpgrades[1].renames=[{table:'boards',from:'name',to:'id'}],
  ]) {
    const m = structuredClone(manifest);
    change(m);
    assert.throws(()=>localSteps(m),/契約/);
  }
});

test('future column-only revisions reconstruct the exact old contract and require an explicit rename',()=>{
  const next = structuredClone(schemaContract);
  const field = next.tables[0].columns.find(c=>c.name==='display_name');
  field.name = 'nickname';
  const renames = [{table:current.name,from:'display_name',to:'nickname'}];
  const m = structuredClone(manifest);
  const id = 'v42.s14.test-rename.v1';
  m.migrations.push({id,path:'migrations/018_example.sql',dependsOn:[steps.at(-1).id]});
  m.localUpgrades.push({id,from:schemaChecksum,to:checksumFor(next),previousTables:[{position:0,table:current}],renames});
  const step = localSteps(m,next).at(-1);
  assert.equal(checksumFor(step.before),schemaChecksum);
  const explicit = compareSchemas(step.before,next,step.renames);
  assert.equal(explicit[0].action,'rename');
  assert.equal(classify(explicit),'medium');
  assert.match(explain(explicit[0]),/display_name.*nickname/);
  assert.equal(classify(compareSchemas(step.before,next)),'high');
});

test('column additions, changing nullability, defaults, narrowing and deletion are distinguished',()=>{
  const extra = {...current.columns[1],name:'extra',nullable:true};
  assert.equal(classify(diff(t=>t.columns.push(extra))),'low');
  assert.equal(classify(diff(t=>t.columns.push({...extra,nullable:false,default:'new'}))),'low');
  assert.equal(classify(diff(t=>t.columns.push({...extra,nullable:false}))),'high');
  assert.equal(classify(diff(t=>t.columns[2].type='varchar(80)')),'medium');
  assert.equal(classify(diff(t=>t.columns[2].type='varchar(20)')),'high');
  assert.equal(classify(diff(t=>t.columns.find(c=>c.nullable).nullable=false)),'high');
  assert.equal(classify(diff(t=>t.columns[2].default='new')),'medium');
  assert.equal(classify(diff(t=>t.columns.splice(2,1))),'high');
  assert.equal(classify(diff(t=>t.columns.reverse())),'high');
  assert.equal(classify(compareSchemas(schemaContract,{tables:[]})),'high');
  assert.equal(typeRisk('int unsigned','bigint'),'medium');
  assert.equal(typeRisk('int','int unsigned'),'high');
  assert.equal(typeRisk('decimal(12,2)','decimal(12,1)'),'high');
  assert.equal(classify([{level:'medium',impact:{outOfRange:1}}]),'high');
});

test('foreign keys, indexes, generated values and checks cannot drift silently',()=>{
  assert.equal(classify(diff(t=>t.indexes.push({name:'idx',unique:false,columns:['display_name']}))),'medium');
  assert.equal(classify(diff(t=>t.indexes.push({name:'idx',unique:true,columns:['display_name']}))),'high');
  assert.equal(classify(diff(t=>t.columns[2].expression='1+1')),'high');
  const changed = structuredClone(schemaContract);
  changed.tables.find(t=>t.foreignKeys.length).foreignKeys[0].delete='CASCADE_TEST';
  changed.tables.find(t=>t.checks.length).checks[0].expression='1=1';
  const changes = compareSchemas(schemaContract,changed);
  assert.deepEqual(changes.map(x=>x.kind).sort(),['check','foreignKey']);
  assert.equal(classify(changes),'high');
});

test('local credentials use env, reject remote or conflicting targets and never print driver errors',async()=>{
  const config = localSettings({MYSQL_USER:'demo',MYSQL_PASSWORD:'fixture'});
  assert.equal(config.options.password,'fixture');
  assert.equal(config.options.port,3306);
  assert.equal(config.askUser,false);
  assert.equal(localSettings().askUser,true);
  assert.equal(localSettings({MYSQL_USER:'a',MYSQL_PASSWORD:'old'},{MYSQL_USER:'b'}).options.password,'');
  for (const env of [{NODE_ENV:'production'},{MYSQL_HOST:'db'},{MYSQL_DATABASE:'other'},
    {MYSQL_PORT:'3306x'},{MYSQL_PORT:'0'},{MYSQL_SOCKET:'/tmp/db'},{MYSQL_LOCAL_SERVER_UUID:'bad'}]) {
    assert.throws(()=>localSettings(env));
    assert.throws(()=>localSettings({},env));
  }
  assert.throws(()=>localSettings({MYSQL_PORT:'3306'},{MYSQL_PORT:'3307'}),/衝突/);
  assert.doesNotMatch(safeError({code:'UNKNOWN',message:'secret',sql:'secret'}),/secret/);
  await assert.rejects(runLocal(null,config.options,{operation:'force'}),/本機/);
  await assert.rejects(runLocal(null,{...config.options,host:'remote'},{operation:'migrate'}),/本機/);
});

test('row proofs require both content and counts, only verified ledger transitions may differ',()=>{
  const before = {boards:{count:1,sha256:'a'},schema_migrations:{count:1,sha256:'b'}};
  for (const boards of [undefined,{count:1,sha256:'b'},{count:2,sha256:'a'}]) {
    assert.throws(()=>compareProof(before,{...before,boards},{allowLedgerChange:true}),/boards/);
  }
  const after = {...before,schema_migrations:{count:1,sha256:'c'}};
  assert.throws(()=>compareProof(before,after),/schema_migrations/);
  compareProof(before,after,{allowLedgerChange:true});
});


test('retention removes only older complete backups for the same database',async()=>{
  const {mkdtemp,mkdir,writeFile,readdir,rm} = await import('node:fs/promises');
  const {join,resolve,dirname} = await import('node:path');
  const {pruneBackups,fileDigest} = await import('../../../scripts/database/local-backup.mjs');
  const {tmpdir} = await import('node:os');
  const {realpath} = await import('node:fs/promises');
  const parent = await realpath(tmpdir());
  const base = await mkdtemp(join(parent,'overdrive-retention-'));
  const target = {uuid:'test-instance',port:3306,database:'overdrive'};
  const make = async (name,date,complete=true,identity=target) => {
    const dir=join(base,name); await mkdir(dir);
    await writeFile(join(dir,'overdrive.sql'),'fixture');
    const receipt={target:identity,planId:'test',sha256:await fileDigest(join(dir,'overdrive.sql')),createdAt:date,finishedAt:date};
    for(const kind of complete ? ['backup','restore','applied'] : ['backup'])
      await writeFile(join(dir,kind+'.receipt.json'),JSON.stringify(receipt));
    return dir;
  };
  try {
    await make('2026-01-01T00-00-00-000Z-old','2026-01-01');
    await make('2026-01-02T00-00-00-000Z-failed','2026-01-02',false);
    await make('2026-01-03T00-00-00-000Z-other','2026-01-03',true,{...target,uuid:'other'});
    const latest=await make('2026-01-04T00-00-00-000Z-latest','2026-01-04');
    assert.equal(await pruneBackups(latest,target),1);
    assert.equal((await readdir(base)).length,3);
    assert.equal(await pruneBackups(latest,target),0);
    await writeFile(join(latest,'overdrive.sql'),'changed');
    await assert.rejects(pruneBackups(latest,target));
  } finally {
    if(dirname(resolve(base))===parent) await rm(base,{recursive:true,force:true});
  }
});
