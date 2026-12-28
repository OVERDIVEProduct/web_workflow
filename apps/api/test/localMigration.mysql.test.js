import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readFile, readdir, appendFile } from 'node:fs/promises';
import mysql from 'mysql2/promise';
import { schemaChecksum, assertSchemaVersion } from '../src/schemaContract.js';
import { localSteps, verifyMigrationManifest } from '../../../scripts/database/migration-manifest.mjs';
import { inspectImpact, compareSchemas } from '../../../scripts/database/schema-diff.mjs';
import { localPlan, classify } from '../../../scripts/database/local-plan.mjs';
import { checkStartup } from '../../../scripts/database/startup-check.mjs';
import { runLocal } from '../../../scripts/database/local-upgrade.mjs';
import { dataProof, tools84, withTemporaryMysql, fileDigest } from '../../../scripts/database/local-backup.mjs';

// Always create our own source AND rehearsal servers. Never load a user's .env or use an existing port.
const skip = process.env.npm_lifecycle_event !== 'test:db:migration:mysql' && process.env.S14_LOCAL_MIGRATION_TEST !== '1';
const steps = localSteps(verifyMigrationManifest());

function assertLaunchOptions(lines) {
  const text = lines.join('\n');
  assert.deepEqual(text.match(/npm run (?:dev|stop):[\w-]+/g), [
    'npm run dev:local', 'npm run dev:cloudflare', 'npm run stop:cloudflare',
  ]);
  assert.ok(text.includes('http://127.0.0.1:5173/'));
  assert.match(text,/Frontend HTTPS/);
}

async function preflight({options,uuid}, command='dev:local') {
  assert.equal(options.host,'127.0.0.1');
  assert.notEqual(options.port,3306);
  const result=await checkStartup({
    MYSQL_HOST:options.host, MYSQL_PORT:String(options.port), MYSQL_DATABASE:'overdrive',
    MYSQL_USER:options.user, MYSQL_PASSWORD:options.password, MYSQL_LOCAL_SERVER_UUID:uuid,
  },command);
  assert.ok(!result.message.includes(options.password));
  if (!result.ok) assert.match(result.message,/已停止啟動/);
  return result;
}

async function fixture({db,options,uuid,scratch},step) {
  assert.notEqual(options.port,3306);
  for (const table of step.before.tables) await db.query(table.ddl);
  await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',
    [step.before.version,step.from]);
  const user = randomUUID(), board = randomUUID();
  await db.execute('INSERT INTO user_accounts(id,email,display_name,avatar_data) VALUES(?,?,?,?)',
    [user,user+'@example.test','測試會員',Buffer.from([0,10,128,255])]);
  await db.execute('INSERT INTO boards(id,created_by_user_id,owner_user_id,name,metadata_json) VALUES(?,?,?,?,?)',
    [board,user,user,'測試白板',JSON.stringify({test:true,title:'中文'})]);
  await db.execute('INSERT INTO board_yjs_updates(board_id,update_hash,update_data) VALUES(?,UNHEX(SHA2(?,256)),?)',
    [board,'fixture',Buffer.from([255,0,32,1,2,10])]);
  const calls = [], output = [];
  const backupBase = join(scratch,'private-backups');
  const target = {port:options.port,uuid};
  const plan = () => localPlan(db,target);
  const run = (operation,confirm=async()=>true) => runLocal(db,options,{
    operation, uuid, backupBase, log:line=>output.push(line),
    confirm:async (prompt,expected)=>{ calls.push(expected); return confirm(prompt.includes('確定套用') ? expected : 'start'); },
  });
  return {plan,run,target,calls,output,backupBase};
}

test('29 → 013 → 014 → 015 verifies restore, original rows and binary data, repeat is a no-op', {skip},async()=>{
  await withTemporaryMysql(tools84(),async ctx=>{
    const {db,options,uuid} = ctx;
    const empty=await preflight(ctx);
    assert.equal(empty.ok,false);
    assert.match(empty.message,/全新空庫/);
    assert.doesNotMatch(empty.message,/db:(?:migrate|update)/);
    const {plan,run,calls,output,backupBase} = await fixture(ctx,steps[0]);
    const before = await dataProof(db,steps[0].before);
    const old=await preflight(ctx);
    assert.equal(old.ok,false);
    assert.match(old.message,/29 張表[\s\S]*34 張表[\s\S]*修訂 013[\s\S]*修訂 014/);
    assert.match(old.message,/onboarding_stage[\s\S]*修訂 015[\s\S]*db:status:local[\s\S]*db:update[\s\S]*db:status:local[\s\S]*dev:local/);
    assert.deepEqual(await dataProof(db,steps[0].before),before);
    assert.equal(await run('status'),'ready');
    assert.deepEqual(calls,[]);
    assert.deepEqual((await plan()).steps.map(s=>s.revision),['013','014','015','016','017']);
    assert.equal(await run('migrate',async()=>false),'cancelled');
    assert.deepEqual(calls.splice(0),['y']);
    await assert.rejects(readdir(backupBase),{code:'ENOENT'});
    assert.deepEqual(await dataProof(db,steps[0].before),before);
    assert.doesNotMatch(output.join('\n'),/npm run (?:dev|stop):/);
    const applying = output.length;
    assert.equal(await run('migrate'),'applied');
    const applied = output.slice(applying);
    assert.match(applied.join('\n'),/升級完成[\s\S]*npm run db:status:local[\s\S]*npm run dev:local/);
    assertLaunchOptions(applied);
    assert.deepEqual(calls.splice(0),['y','y']);
    const repeating = output.length;
    assert.equal(await run('migrate'),'current');
    assertLaunchOptions(output.slice(repeating));
    const checking = output.length;
    assert.equal(await run('status'),'current');
    assert.doesNotMatch(output.slice(checking).join('\n'),/npm run (?:dev|stop):/);
    assert.equal(calls.length,0);
    assert.equal((await plan()).checksum,schemaChecksum);
    await assertSchemaVersion(db);
    const current=await preflight(ctx);
    assert.equal(current.ok,true,current.message);
    assert.match(current.message,/017（34 張表）/);
    assert.doesNotMatch(current.message,/db:(?:migrate|update)/);
    const after = await dataProof(db,steps[0].before);
    for (const name of Object.keys(before)) if (name!=='schema_migrations') assert.deepEqual(after[name],before[name]);
    const copies = await readdir(backupBase);
    assert.equal(copies.length,1);
    const dir = join(backupBase,copies[0]);
    const sha = await fileDigest(join(dir,'overdrive.sql'));
    for (const name of ['backup','restore','applied']) {
      const json = await readFile(join(dir,name+'.receipt.json'),'utf8');
      assert.equal(json.includes(options.password),false);
      const record = JSON.parse(json);
      assert.equal(record.sha256,sha);
      if (name==='restore') assert.notEqual(record.uuid,uuid);
    }
    assert.equal(output.join('').includes(options.password),false);
  });
});

test('013 → 014 → 015 checks identity, lock, pending clients, final cancellation and backup tampering', {skip},async()=>{
  await withTemporaryMysql(tools84(),async ctx=>{
    const {db,options} = ctx;
    const {plan,run,target,backupBase,output} = await fixture(ctx,steps[1]);
    const old=await preflight(ctx,'dev:cloudflare');
    assert.equal(old.ok,false);
    assert.match(old.message,/013（30 張表）/);
    assert.match(old.message,/notifications/);
    assert.match(old.message,/board_access_requests/);
    assert.match(old.message,/npm run dev:cloudflare/);
    assert.doesNotMatch(old.message,/修訂 013|dev:local/);
    const mismatch=await preflight({...ctx,uuid:randomUUID()});
    assert.equal(mismatch.ok,false);
    assert.match(mismatch.message,/UUID/);
    assert.doesNotMatch(mismatch.message,/db:(?:migrate|update)/);
    assert.deepEqual((await plan()).steps.map(s=>s.revision),['014','015','016','017']);
    await assert.rejects(localPlan(db,{...target,uuid:randomUUID()}),/UUID/);
    const other = await mysql.createConnection(options);
    try {
      await other.query("SELECT GET_LOCK('overdrive:schema',0)");
      await assert.rejects(run('migrate'),/結構鎖/);
      await other.query("DO RELEASE_LOCK('overdrive:schema')");
      await assert.rejects(run('migrate'),/其他連線/);
    } finally { await other.end(); }
    const before = await dataProof(db,steps[1].before);
    assert.equal(await run('migrate',async text=>text!=='y'),'cancelled');
    assert.deepEqual(await dataProof(db,steps[1].before),before);
    await assert.rejects(run('migrate',async text=>{
      if (text==='y') {
        const last = (await readdir(backupBase)).sort().at(-1);
        await appendFile(join(backupBase,last,'overdrive.sql'),'\n-- modified\n');
      }
      return true;
    }),/備份檔內容已變更/);
    assert.deepEqual(await dataProof(db,steps[1].before),before);
    await assert.rejects(run('migrate',async text=>{
      if (text==='y') await db.query("UPDATE boards SET name='演練後修改'");
      return true;
    }),/資料筆數或內容已變動/);
    assert.equal((await plan()).checksum,steps[1].from);
    assert.doesNotMatch(output.join('\n'),/npm run (?:dev|stop):/);
    assert.equal(await run('migrate'),'applied');
    const [[board]] = await db.query('SELECT name FROM boards');
    assert.equal(board.name,'演練後修改');
    assert.equal((await plan()).mode,'current');
    assert.equal((await preflight(ctx,'dev:cloudflare')).ok,true);
  });
});

test('main 014 preserves tour progress while installing only sharing tables', {skip},async()=>{
  await withTemporaryMysql(tools84(),async ctx=>{
    const {db}=ctx;
    const {plan,run}=await fixture(ctx,steps[2]);
    await db.query("UPDATE user_accounts SET onboarding_stage='skip_editor'");
    assert.deepEqual((await plan()).steps.map(s=>s.revision),['015','016','017']);
    const preview=await preflight(ctx,'dev:cloudflare');
    assert.match(preview.message,/014（30 張表）[\s\S]*修訂 015[\s\S]*npm run db:update/);
    assert.doesNotMatch(preview.message,/修訂 014|onboarding_stage/);
    assert.equal(await run('migrate'),'applied');
    const [[account]]=await db.query('SELECT onboarding_stage FROM user_accounts');
    assert.equal(account.onboarding_stage,'skip_editor');
    await assertSchemaVersion(db);
  });
});

test('016 → 017 adds an empty project invitation table without changing existing project grants', {skip},async()=>{
  await withTemporaryMysql(tools84(),async ctx=>{
    const {db}=ctx;
    const {plan,run}=await fixture(ctx,steps[4]);
    const [[account]]=await db.query('SELECT id,email FROM user_accounts LIMIT 1');
    const team=randomUUID(), project=randomUUID();
    await db.execute('INSERT INTO teams(id,name,owner_email,owner_user_id) VALUES (?,?,?,?)',[team,'保留團隊',account.email,account.id]);
    await db.execute('INSERT INTO team_members(team_id,email,role,user_id) VALUES (?,?,?,?)',[team,account.email,'擁有者',account.id]);
    await db.execute("INSERT INTO projects(id,team_id,name,owner_user_id,visibility) VALUES (?,?,?,?,'Private')",[project,team,'保留專案',account.id]);
    await db.execute("INSERT INTO project_members(project_id,user_id,role,source) VALUES (?,?,'檢視者','team')",[project,account.id]);
    const before=await dataProof(db,steps[4].before);
    assert.deepEqual((await plan()).steps.map(step=>step.revision),['017']);
    assert.equal(await run('migrate'),'applied');
    await assertSchemaVersion(db);
    const after=await dataProof(db,steps[4].before);
    for (const name of Object.keys(before)) if (name!=='schema_migrations') assert.deepEqual(after[name],before[name]);
    const [[{count}]]=await db.query('SELECT COUNT(*) AS count FROM project_invitations');
    assert.equal(count,0);
  });
});

test('old S22 014 preserves pending requests, notifications and Yjs bytes when adding onboarding', {skip},async()=>{
  await withTemporaryMysql(tools84(),async ctx=>{
    const {db}=ctx;
    const legacy = steps[2].alternative;
    const {plan,run}=await fixture(ctx,legacy);
    const [[{id,owner}]]=await db.query('SELECT id,owner_user_id AS owner FROM boards');
    const applicant=randomUUID(), request=randomUUID();
    await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES(?,?,?)',[applicant,applicant+'@example.test','申請人']);
    await db.execute("INSERT INTO board_access_requests(id,board_id,user_id,role,reason,status,pending_slot) VALUES(?,?,?,'檢視者','保留申請','pending',1)",[request,id,applicant]);
    await db.execute("INSERT INTO notifications(recipient_id,event_kind,resource_id,event_key) VALUES(?,'request.created',?,?)",[owner,id,request]);
    const before=await dataProof(db,legacy.before);
    const preview=await preflight(ctx);
    assert.match(preview.message,/舊 S22 014[\s\S]*onboarding_stage[\s\S]*db:update/);
    assert.match(preview.message,/account_password_reset_quotas/);
    assert.equal((await plan()).steps.length,3);
    assert.equal(await run('migrate'),'applied');
    const after=await dataProof(db,legacy.before);
    for (const name of Object.keys(before)) if (name!=='schema_migrations') assert.deepEqual(after[name],before[name]);
    assert.equal(await run('migrate'),'current');
    await assertSchemaVersion(db);
  });
});

test('interrupted onboarding resumes only with the precise verified post-ALTER structure', {skip},async()=>{
  await withTemporaryMysql(tools84(),async ctx=>{
    const {db}=ctx;
    const {plan,run}=await fixture(ctx,steps[1]);
    await db.query('ALTER TABLE user_accounts ADD COLUMN onboarding_stage VARCHAR(60) NULL');
    assert.equal(await run('migrate'),'blocked');
    await db.query('ALTER TABLE user_accounts MODIFY onboarding_stage VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL');
    const pending=await plan();
    assert.equal(pending.steps[0].resume,true);
    assert.equal(pending.steps[1].revision,'015');
    assert.match((await preflight(ctx)).message,/僅補登版本/);
    assert.equal(await run('migrate'),'applied');
    await assertSchemaVersion(db);
  });
});

test('unknown ledger, same-count column drift and partial 015 never migrate', {skip},async()=>{
  await withTemporaryMysql(tools84(),async ctx=>{
    const {db} = ctx;
    const {plan,run,calls,output} = await fixture(ctx,steps[2]);
    async function refused(reason) {
      const result=await preflight(ctx);
      assert.equal(result.ok,false);
      assert.match(result.message,reason);
      assert.doesNotMatch(result.message,/db:(?:migrate|update)/);
    }
    await db.query("UPDATE schema_migrations SET checksum=UNHEX(SHA2('unknown',256))");
    await refused(/無法辨識/);
    assert.equal(await run('migrate'),'blocked');
    await db.execute('UPDATE schema_migrations SET checksum=UNHEX(?)',[steps[2].from]);
    await db.query('ALTER TABLE user_accounts MODIFY display_name VARCHAR(60) NOT NULL');
    await refused(/user_accounts\.display_name 定義不符/);
    const drift = await plan();
    assert.equal(drift.mode,'blocked');
    assert.equal(drift.tables,30);
    assert.equal(drift.differences[0].impact.nonNull,1);
    await db.query('ALTER TABLE user_accounts MODIFY display_name VARCHAR(40) NOT NULL');
    await db.query('CREATE PROCEDURE interrupted_upgrade() SELECT 1');
    await refused(/程序/);
    assert.equal(await run('migrate'),'blocked');
    await db.query('DROP PROCEDURE interrupted_upgrade');
    await db.query(steps[2].after.tables.find(t=>t.name==='notifications').ddl);
    assert.equal((await plan()).tables,31);
    await refused(/notifications 多出/);
    assert.equal(await run('migrate'),'blocked');
    assert.doesNotMatch(output.join('\n'),/npm run (?:dev|stop):/);
    assert.deepEqual(calls,[]);
  });
});

test('column and constraint impact counts use real data and a legitimate rename preserves bytes', {skip},async()=>{
  await withTemporaryMysql(tools84(),async ctx=>{
    const {db} = ctx;
    const step = steps[1];
    await fixture(ctx,step);
    const id = randomUUID();
    await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES(?,?,?)',[id,id+'@example.test','測試會員']);
    await db.query('UPDATE boards SET revision=300');
    const next = structuredClone(step.before);
    const users = next.tables.find(t=>t.name==='user_accounts');
    users.columns.find(c=>c.name==='display_name').type = 'varchar(2)';
    users.columns.find(c=>c.name==='google_sub').nullable = false;
    users.indexes.push({name:'display_unique',columns:['display_name'],unique:true});
    const boards = next.tables.find(t=>t.name==='boards');
    boards.columns.find(c=>c.name==='revision').type = 'tinyint unsigned';
    boards.foreignKeys.push({name:'incompatible',columns:['name'],table:'user_accounts',refColumns:['display_name']});
    const changes = await inspectImpact(db,step.before,compareSchemas(step.before,next));
    const impact = (name,kind='column') => changes.find(c=>c.kind===kind && c.to.name===name).impact;
    assert.equal(impact('display_name').tooLong,2);
    assert.equal(impact('google_sub').nullCount,2);
    assert.equal(impact('revision').outOfRange,1);
    assert.equal(impact('display_unique','index').duplicateGroups,1);
    assert.equal(impact('incompatible','foreignKey').orphans,1);
    assert.equal(classify(changes),'high');
    const proof = await dataProof(db,step.before);
    await db.query('ALTER TABLE user_accounts RENAME COLUMN display_name TO nickname');
    const renames = [{table:'user_accounts',from:'display_name',to:'nickname'}];
    assert.deepEqual(await dataProof(db,step.before,renames),proof);
    assert.equal((await localPlan(db,{port:ctx.options.port})).mode,'blocked');
  });
});
