import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { createProjectRepository } from '../src/projectRepository.js';
import { createTeamRepository } from '../src/teamRepository.js';
import { schemaContract, legacySchemaContract, s05SchemaContract, s06SchemaContract, s07SchemaContract, s08SchemaContract, s09SchemaContract, assertSchemaVersion, schemaChecksum } from '../src/schemaContract.js';

// Deliberately strict: dedicated fresh instance, non-default loopback port, dedicated DB user,
// no existing objects. Test fixtures remain for inspection. Never run against real data.
const enabled = process.env.S04_MYSQL_TEST === '1';
const port = Number(process.env.S04_MYSQL_TEST_PORT || 0);
const password = process.env.S04_MYSQL_TEST_PASSWORD || '';
const user = 'overdrive_s04_test';
const root = new URL('../../../', import.meta.url);
const installer = readFileSync(new URL('mysql/OVERDRIVE_V4.2_S13_全新資料庫初始化.sql', root), 'utf8');
const options = { host: '127.0.0.1', port, user, password, charset: 'utf8mb4', allowPublicKeyRetrieval: true };
const upgradeDb = 'overdrive_s04_upgrade_test';

// The SQL is also consumable by MySQL CLI/Workbench; this adapter only strips client DELIMITER directives.
function splitInstaller(text) {
  let delimiter = ';', buffer = '';
  const statements = [];
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const change = /^DELIMITER\s+(\S+)\s*$/.exec(line);
    if (change) { assert.equal(buffer.trim(), ''); delimiter = change[1]; continue; }
    if (/^\s*--/.test(line) || (!line.trim() && !buffer.trim())) continue;
    buffer += line + '\n';
    if (line.trimEnd().endsWith(delimiter)) {
      statements.push(buffer.trimEnd().slice(0, -delimiter.length).trim()); buffer = '';
    }
  }
  assert.equal(buffer.trim(), '');
  return statements;
}
async function install(db, source = installer) {
  for (const statement of splitInstaller(source)) await db.query(statement);
}
async function assertEmpty(db, name) {
  const [[tables]] = await db.execute('SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=?',[name]);
  const [[routines]] = await db.execute('SELECT COUNT(*) AS n FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=?',[name]);
  assert.equal(Number(tables.n)+Number(routines.n),0,`Refusing nonempty schema ${name}. Use a new isolated instance.`);
}
async function freePort() {
  const s=createServer().listen(0,'127.0.0.1'); await once(s,'listening'); const p=s.address().port;
  await new Promise((resolve,reject)=>s.close(e=>e?reject(e):resolve())); return p;
}
function childEnv(database) {
  // Do not forward SMTP, payment credentials, OAuth, dev flags or other database settings.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!(/^(MYSQL_|GOOGLE_|SMTP_|ECPAY_|OVERDRIVE_|EXECUTION_|API_|APP_PUBLIC_URL|NODE_ENV|PORT$)/i.test(k))));
  return {...env, NODE_ENV:'production',MYSQL_HOST:'127.0.0.1',MYSQL_PORT:String(port),MYSQL_DATABASE:database,MYSQL_USER:user,MYSQL_PASSWORD:password,MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL:'true',ECPAY_ENABLED:'false',API_BIND_HOST:'127.0.0.1',EXECUTION_BIND_HOST:'127.0.0.1'};
}
async function startService(t,file,env,health) {
  const child=spawn(process.execPath,[fileURLToPath(new URL(file,root))],{env,stdio:['ignore','pipe','pipe']});
  let logs=''; child.stdout.on('data',b=>logs+=b); child.stderr.on('data',b=>logs+=b);
  const exited=once(child,'exit');
  t.after(async()=>{if(child.exitCode===null&&child.signalCode===null)child.kill();await exited;});
  for(let i=0;i<100;i++) {
    if(child.exitCode!==null||child.signalCode!==null) assert.fail(`Service failed before health check: ${logs}`);
    try { const r=await fetch(health,{signal:AbortSignal.timeout(500)});if(r.ok)return; } catch{}
    await delay(100);
  }
  assert.fail(`Service health check failed: ${logs}`);
}

test('S04 SQL client delimiter parser keeps the procedure as one statement',()=>{
  const statements=splitInstaller(installer);
  assert.equal(statements.filter(s=>s.startsWith('CREATE PROCEDURE')).length,1);
  assert.equal(statements.filter(s=>s.startsWith('CALL overdrive_s13')).length,1);
  assert.equal(statements.filter(s=>s.startsWith('DROP PROCEDURE')).length,1);
  assert.equal(statements.filter(s=>s.startsWith('CREATE TABLE')).length,0);
  assert.ok(statements.find(s=>s.startsWith('CREATE PROCEDURE')).includes('INSERT INTO schema_migrations'));
});

test('S08 real MySQL 8.4: fresh init, S04 adoption and migration, team CRUD/invitations, service startup',{skip:!enabled,timeout:120000},async t=>{
  assert.ok(Number.isInteger(port)&&port>=33306&&port<=65535&&password,'Set S04_MYSQL_TEST_PORT >=33306 and dedicated S04_MYSQL_TEST_PASSWORD.');
  const freshDb=await mysql.createConnection(options);
  t.after(()=>freshDb.end());
  let db=freshDb;
  const [[ver]]=await db.query('SELECT VERSION() AS version');assert.match(ver.version,/^8\.4\./);
  await assertEmpty(db,'overdrive');await assertEmpty(db,upgradeDb);
  // Real installer exactly as delivered; no edits to target/database name.
  await install(db);
  await assertSchemaVersion(db);
  const [[count]]=await db.query("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'");
  assert.equal(Number(count.n), schemaContract.tables.length);
  const [[initial]]=await db.query('SELECT version, checksum, applied_at FROM schema_migrations');
  const id=randomUUID();
  await db.execute('INSERT INTO members(id,display_name) VALUES (?,?)',[id,'S04 synthetic member']);
  await install(db);
  const [[after]]=await db.query('SELECT version, checksum, applied_at FROM schema_migrations');assert.deepEqual(after,initial);
  const [[fixture]]=await db.execute('SELECT display_name FROM members WHERE id=?',[id]);assert.equal(fixture.display_name,'S04 synthetic member');
  // MySQL CHECK enforcement: only synthetic account, no external payment action.
  await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)',[id,`${id}@invalid.example`,'S04 synthetic account']);
  await assert.rejects(db.execute("INSERT INTO orders(id,user_account_id,idempotency_key,total_amount,environment) VALUES (?,?,?,0,'stage')",[randomUUID(),id,randomUUID()]), e=>e.code==='ER_CHECK_CONSTRAINT_VIOLATED');
  // A wrong checksum must not be silently accepted or overwrite any data. Restore our own fixture marker.
  await db.execute('UPDATE schema_migrations SET checksum=UNHEX(?)',[ '0'.repeat(64) ]);
  try { await assert.rejects(install(db),/version\/checksum mismatch/); }
  finally {
    await db.query('DROP PROCEDURE IF EXISTS overdrive_s13_initialize_schema_v1');
    await db.execute('UPDATE schema_migrations SET checksum=UNHEX(?)',[schemaChecksum]);
  }
  await assertSchemaVersion(db);
  // S05 actual repository with dedicated synthetic accounts and no outbound mail/payment.
  const teamPool=mysql.createPool({...options,database:'overdrive'});t.after(()=>teamPool.end());
  const teamRepo=createTeamRepository(teamPool);
  const inviter={id,email:`${id}@invalid.example`};
  const recipient={id:randomUUID(),email:`${randomUUID()}@invalid.example`};
  const outsider={id:randomUUID(),email:`${randomUUID()}@invalid.example`};
  await db.execute('INSERT INTO user_accounts(id,email,display_name,google_sub,google_verified_at) VALUES (?,?,?, ?,CURRENT_TIMESTAMP)',[recipient.id,recipient.email,'S05 recipient',recipient.id]);
  await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)',[outsider.id,outsider.email,'S05 outsider']);
  await db.execute('INSERT INTO account_login_verifications(id,user_account_id,email,code_hash,expires_at,attempts,consumed_at) VALUES (?,?,?,?,DATE_ADD(CURRENT_TIMESTAMP,INTERVAL 1 DAY),0,CURRENT_TIMESTAMP)',[randomUUID(),recipient.id,recipient.email,Buffer.alloc(32,3)]);
  const {id:teamId}=await teamRepo.create(inviter,{name:'S05 synthetic team',invitations:[{email:recipient.email,role:'編輯者'}]});
  assert.equal((await teamRepo.list(inviter)).find(t=>t.id===teamId).members[0].userId,inviter.id);
  assert.equal((await teamRepo.list(outsider)).length,0);
  const inbox=await teamRepo.inbox(recipient);assert.equal(inbox.length,1);assert.ok(inbox[0].emailVerified);
  const [[deadline]]=await db.execute('SELECT TIMESTAMPDIFF(SECOND,created_at,expires_at) AS duration FROM team_invitations WHERE id=?',[inbox[0].id]);assert.ok(Math.abs(Number(deadline.duration)-604800)<=2);
  await assert.rejects(teamRepo.sendInvite(inviter,teamId,{email:recipient.email}),{status:409});
  await assert.rejects(teamRepo.respond(outsider,inbox[0].id,true),{status:404});
  await teamRepo.respond(recipient,inbox[0].id,true);
  await assert.rejects(teamRepo.respond(recipient,inbox[0].id,true),{status:404});
  assert.equal((await teamRepo.list(recipient))[0].role,'編輯者');
  await assert.rejects(teamRepo.update(recipient,teamId,{name:'denied'}),{status:403});
  await teamRepo.update(inviter,teamId,{name:'Renamed'});
  await teamRepo.memberChange(inviter,teamId,recipient.id,'檢視者');
  // Changing current account email cannot transfer or remove formal membership.
  const newEmail=`${randomUUID()}@invalid.example`;
  await db.execute('UPDATE user_accounts SET email=? WHERE id=?',[newEmail,recipient.id]);
  assert.equal((await teamRepo.list({...recipient,email:newEmail}))[0].role,'檢視者');
  await teamRepo.memberChange(inviter,teamId,recipient.id,undefined,true);
  assert.equal((await teamRepo.list(recipient)).length,0);
  const {id:revokeId}=await teamRepo.sendInvite(inviter,teamId,{email:outsider.email,duration:'forever'});
  const [[forever]]=await db.execute('SELECT expires_at FROM team_invitations WHERE id=?',[revokeId]);assert.equal(forever.expires_at,null);
  const pending=await teamRepo.inbox(outsider);assert.equal(pending[0].id,revokeId);assert.equal(Number(pending[0].emailVerified),0);
  await assert.rejects(teamRepo.respond(outsider,revokeId,true),{status:403});
  await teamRepo.revoke(inviter,teamId,revokeId);assert.equal((await teamRepo.inbox(outsider)).length,0);
  const projectId=randomUUID();await db.execute('INSERT INTO projects(id,team_id,name) VALUES (?,?,?)',[projectId,teamId,'S05 project protection']);
  await assert.rejects(teamRepo.remove(inviter,teamId),{status:409});
  await assert.rejects(db.execute('DELETE FROM teams WHERE id=?',[teamId]),e=>e.code==='ER_ROW_IS_REFERENCED_2');
  const projectRepo=createProjectRepository(teamPool);
  const {id:privateProject}=await projectRepo.create(inviter,{teamId,name:'Private fixture',privacy:'Private',ownerEmail:inviter.email});
  await assert.rejects(projectRepo.get(outsider,privateProject),{status:404});
  await assert.rejects(projectRepo.replaceMembers(inviter,privateProject,{members:[{email:newEmail,role:'檢視者'}]}),{status:403});
  await projectRepo.update(inviter,privateProject,{teamId,name:'Renamed fixture',privacy:'Public',ownerEmail:inviter.email});
  assert.equal((await projectRepo.get(inviter,privateProject)).name,'Renamed fixture');
  const {id:protectedProject}=await projectRepo.create(inviter,{teamId,name:'Board protection fixture',privacy:'Private'});
  await db.execute('INSERT INTO boards(id,project_id,created_by_user_id,name,metadata_json,deleted_at) VALUES (?,?,?,?,JSON_OBJECT(),CURRENT_TIMESTAMP)',[randomUUID(),protectedProject,inviter.id,'Synthetic soft-deleted board']);
  await assert.rejects(projectRepo.remove(inviter,protectedProject),{status:409});
  // S07 real move preserves the existing board and attached Workflow JSON.
  const {MysqlBoardRepository}=await import('../src/boardModules/mysqlBoardRepository.js');
  const {createTeamBoardAclAdapter}=await import('../src/boardModules/teamBoardAcl.js');
  const {changeBoardOwnership}=await import('../src/boardModules/boardOwnership.js');
  const moveId=randomUUID();
  await db.execute('INSERT INTO boards(id,created_by_user_id,owner_user_id,name,metadata_json) VALUES (?,?,?,?,JSON_OBJECT())',[moveId,inviter.id,inviter.id,'Move fixture']);
  await db.execute('INSERT INTO workflows(id,board_id,name,graph_json) VALUES (?,?,?,JSON_OBJECT())',[moveId,moveId,'Move graph']);
  const moveAcl=createTeamBoardAclAdapter(teamPool);
  const args={repository:new MysqlBoardRepository(teamPool),acl:moveAcl,session:inviter,boardId:moveId,input:{kind:'project',teamId,projectId:privateProject}};
  await assert.rejects(changeBoardOwnership({...args,input:{kind:'team',teamId}}),{status:400,code:'INVALID_BOARD_TARGET'});
  const [[beforeMove]]=await db.execute('SELECT owner_user_id,direct_team_id,project_id,revision FROM boards WHERE id=?',[moveId]);
  const preview=await changeBoardOwnership(args);assert.ok(preview.canMove);
  const [[afterPreview]]=await db.execute('SELECT owner_user_id,direct_team_id,project_id,revision FROM boards WHERE id=?',[moveId]);assert.deepEqual(afterPreview,beforeMove);
  await changeBoardOwnership({...args,input:{...args.input,token:preview.token},commit:true});
  const [[moved]]=await db.execute('SELECT id,created_by_user_id,owner_user_id,direct_team_id,project_id,revision,name,metadata_json FROM boards WHERE id=?',[moveId]);
  assert.equal(moved.id,moveId);assert.equal(moved.created_by_user_id,inviter.id);assert.equal(moved.owner_user_id,null);
  assert.equal(moved.direct_team_id,null);assert.equal(moved.project_id,privateProject);
  assert.equal(moved.revision,Number(beforeMove.revision)+1);assert.equal(moved.name,'Move fixture');
  assert.deepEqual(typeof moved.metadata_json==='string'?JSON.parse(moved.metadata_json):moved.metadata_json,{});
  const [[graph]]=await db.execute('SELECT board_id,graph_json FROM workflows WHERE id=?',[moveId]);assert.equal(graph.board_id,moveId);assert.deepEqual(typeof graph.graph_json==='string'?JSON.parse(graph.graph_json):graph.graph_json,{});
  assert.equal(await moveAcl.authorizeBoard(db,{userId:inviter.id,email:inviter.email,boardId:moveId,action:'board:delete'}),true);
  assert.equal(await moveAcl.authorizeBoard(db,{userId:outsider.id,email:outsider.email,boardId:moveId,action:'board:read'}),false);
  await assert.rejects(db.execute('UPDATE boards SET direct_team_id=? WHERE id=?',[teamId,moveId]),e=>e.code==='ER_CHECK_CONSTRAINT_VIOLATED');
  const returnInput={kind:'personal'};
  const returnPreview=await changeBoardOwnership({...args,input:returnInput});assert.ok(returnPreview.canMove);
  await changeBoardOwnership({...args,input:{...returnInput,token:returnPreview.token},commit:true});
  await projectRepo.remove(inviter,privateProject);
  const {id:emptyTeam}=await teamRepo.create(inviter,{name:'S05 empty team'});await teamRepo.remove(inviter,emptyTeam);
  assert.ok(!(await teamRepo.list(inviter)).some(t=>t.id===emptyTeam));
  // Existing unversioned schema: create 24 canonical legacy tables, preserve data and explicitly adopt.
  await db.query(`CREATE DATABASE IF NOT EXISTS ${upgradeDb} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  db=await mysql.createConnection({...options,database:upgradeDb});
  const upgradeConnection=db;
  t.after(()=>upgradeConnection.end());
  for(const table of legacySchemaContract.tables.filter(t=>t.name!=='schema_migrations')) await db.query(table.ddl);
  const legacyId=randomUUID();
  await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)',[legacyId,`${legacyId}@invalid.example`,'S04 legacy synthetic account']);
  await db.execute("INSERT INTO account_login_verifications(id,user_account_id,email,code_hash,expires_at,consumed_at) VALUES (?,?,?,?,DATE_ADD(CURRENT_TIMESTAMP,INTERVAL 1 DAY),CURRENT_TIMESTAMP)",[randomUUID(),legacyId,`${legacyId}@invalid.example`,Buffer.alloc(32,1)]);
  const legacyInstaller=installer.replace('CREATE DATABASE IF NOT EXISTS overdrive ','CREATE DATABASE IF NOT EXISTS '+upgradeDb+' ').replace('USE overdrive;','USE '+upgradeDb+';');
  try { await assert.rejects(install(db,legacyInstaller),/existing unversioned schema/); }
  finally { await db.query('DROP PROCEDURE IF EXISTS overdrive_s13_initialize_schema_v1'); }
  const [[missing]]=await db.query("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='schema_migrations'");assert.equal(Number(missing.n),0);
  const script=fileURLToPath(new URL('apps/api/scripts/migrateS04.js',root));
  await promisify(execFile)(process.execPath,[script,`--database=${upgradeDb}`],{env:childEnv(upgradeDb)});
  const [[before]]=await db.execute('SELECT google_verified_at FROM user_accounts WHERE id=?',[legacyId]);assert.equal(before.google_verified_at,null);
  await promisify(execFile)(process.execPath,[script,`--database=${upgradeDb}`,'--apply','--backup-confirmed'],{env:childEnv(upgradeDb)});
  await assertSchemaVersion(db,{contract:legacySchemaContract});
  const [[verified]]=await db.execute('SELECT google_verified_at FROM user_accounts WHERE id=?',[legacyId]);assert.ok(verified.google_verified_at);
  await promisify(execFile)(process.execPath,[script,`--database=${upgradeDb}`,'--apply','--backup-confirmed'],{env:childEnv(upgradeDb)});
  const legacyTeam=randomUUID(),legacyProject=randomUUID();
  await db.execute('INSERT INTO teams(id,name,owner_email) VALUES (?,?,?)',[legacyTeam,'S04 existing team',`${legacyId}@invalid.example`]);
  await db.execute('INSERT INTO projects(id,team_id,name) VALUES (?,?,?)',[legacyProject,legacyTeam,'S04 existing project']);
  const migrate=fileURLToPath(new URL('apps/api/scripts/migrateS05.js',root));
  await promisify(execFile)(process.execPath,[migrate,`--database=${upgradeDb}`],{env:childEnv(upgradeDb)});
  await promisify(execFile)(process.execPath,[migrate,`--database=${upgradeDb}`,'--apply','--backup-confirmed','--identity-confirmed'],{env:childEnv(upgradeDb)});
  await assertSchemaVersion(db,{contract:s05SchemaContract});
  const [[mapped]]=await db.execute('SELECT owner_user_id FROM teams WHERE id=?',[legacyTeam]);assert.equal(mapped.owner_user_id,legacyId);
  const [[member]]=await db.execute('SELECT user_id,role FROM team_members WHERE team_id=?',[legacyTeam]);assert.equal(member.user_id,legacyId);assert.equal(member.role,'擁有者');
  const [[savedProject]]=await db.execute('SELECT team_id FROM projects WHERE id=?',[legacyProject]);assert.equal(savedProject.team_id,legacyTeam);
  const [versions]=await db.query('SELECT version FROM schema_migrations ORDER BY version');assert.deepEqual(versions.map(r=>r.version),['V4.2-S04','V4.2-S05']);
  await promisify(execFile)(process.execPath,[migrate,`--database=${upgradeDb}`,'--apply','--backup-confirmed','--identity-confirmed'],{env:childEnv(upgradeDb)});
  const migrate6=fileURLToPath(new URL('apps/api/scripts/migrateS06.js',root));
  await promisify(execFile)(process.execPath,[migrate6,`--database=${upgradeDb}`],{env:childEnv(upgradeDb)});
  await promisify(execFile)(process.execPath,[migrate6,`--database=${upgradeDb}`,'--apply','--backup-confirmed','--privacy-reviewed'],{env:childEnv(upgradeDb)});
  await assertSchemaVersion(db,{contract:s06SchemaContract});
  const [[legacyPrivacy]]=await db.execute('SELECT visibility,owner_user_id FROM projects WHERE id=?',[legacyProject]);assert.equal(legacyPrivacy.visibility,'Private');assert.equal(legacyPrivacy.owner_user_id,null);
  const [history]=await db.query('SELECT version FROM schema_migrations ORDER BY version');assert.deepEqual(history.map(r=>r.version),['V4.2-S04','V4.2-S05','V4.2-S06']);
  await promisify(execFile)(process.execPath,[migrate6,`--database=${upgradeDb}`,'--apply','--backup-confirmed','--privacy-reviewed'],{env:childEnv(upgradeDb)});
  const migrate7=fileURLToPath(new URL('apps/api/scripts/migrateS07.js',root));
  const oldBoard=randomUUID();
  await db.execute("INSERT INTO boards(id,created_by_user_id,name,metadata_json) VALUES (?,?,?,JSON_OBJECT())",[oldBoard,legacyId,"Legacy board"]);
  await promisify(execFile)(process.execPath,[migrate7,`--database=${upgradeDb}`],{env:childEnv(upgradeDb)});
  await promisify(execFile)(process.execPath,[migrate7,`--database=${upgradeDb}`,'--apply','--backup-confirmed','--ownership-reviewed'],{env:childEnv(upgradeDb)});
  await assertSchemaVersion(db,{contract:s07SchemaContract});
  const [[scope]]=await db.execute("SELECT owner_user_id,created_by_user_id FROM boards WHERE id=?",[oldBoard]);assert.equal(scope.owner_user_id,legacyId);assert.equal(scope.created_by_user_id,legacyId);
  // S08 migration preserves an accepted legacy invite (including expired deadline) and role rules.
  const legacyRecipient=randomUUID(),legacyEmail=`${legacyRecipient}@invalid.example`,legacyInvite=randomUUID(),orgBoard=randomUUID();
  await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)',[legacyRecipient,legacyEmail,'S08 legacy recipient']);
  await db.execute('INSERT INTO boards(id,project_id,created_by_user_id,name,metadata_json) VALUES (?,?,?,?,JSON_OBJECT())',[orgBoard,legacyProject,legacyId,'S08 legacy organization board']);
  await db.execute("INSERT INTO board_team_guest_invitations(id,board_id,email,permission,status,created_at,expires_at,accepted_at) VALUES (?,?,?,?,'已接受',DATE_SUB(CURRENT_TIMESTAMP,INTERVAL 3 DAY),DATE_SUB(CURRENT_TIMESTAMP,INTERVAL 1 DAY),DATE_SUB(CURRENT_TIMESTAMP,INTERVAL 2 DAY))",[legacyInvite,orgBoard,legacyEmail,'檢視者']);
  const migrate8=fileURLToPath(new URL('apps/api/scripts/migrateS08.js',root));
  await assert.rejects(promisify(execFile)(process.execPath,[migrate8,`--database=${upgradeDb}`],{env:childEnv(upgradeDb)}));
  const {mkdtemp,writeFile,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
  const dir=await mkdtemp(join(tmpdir(),'overdrive-s08-fixture-'));t.after(()=>rm(dir,{recursive:true,force:true}));const mapFile=join(dir,'map.json');await writeFile(mapFile,JSON.stringify([{boardId:orgBoard,email:legacyEmail,userId:legacyRecipient}]));
  const migrateArgs=[migrate8,`--database=${upgradeDb}`,`--identity-map=${mapFile}`];
  await promisify(execFile)(process.execPath,migrateArgs,{env:childEnv(upgradeDb)});
  await promisify(execFile)(process.execPath,[...migrateArgs,'--apply','--backup-confirmed','--identity-confirmed','--writers-stopped'],{env:childEnv(upgradeDb)});
  await assertSchemaVersion(db,{contract:s08SchemaContract});
  const migrate9=fileURLToPath(new URL('apps/api/scripts/migrateS09.js',root));
  await promisify(execFile)(process.execPath,[migrate9,`--database=${upgradeDb}`],{env:childEnv(upgradeDb)});
  await promisify(execFile)(process.execPath,[migrate9,`--database=${upgradeDb}`,'--apply','--backup-confirmed','--writers-stopped'],{env:childEnv(upgradeDb)});
  await assertSchemaVersion(db, {contract:s09SchemaContract});
  const orderId = randomUUID(), orderKey = randomUUID();
  await db.execute("INSERT INTO orders(id,user_account_id,idempotency_key,total_amount,environment) VALUES (?,?,?,?, 'stage')", [orderId, legacyId, orderKey, 120]);
  const [[orderBefore]] = await db.execute('SELECT * FROM orders WHERE id=?', [orderId]);
  const upgradeS13 = readFileSync(new URL('mysql/OVERDRIVE_V4.2_S13_既有資料庫版本升級.sql', root), 'utf8').replace(/^USE overdrive;$/m, 'USE ' + upgradeDb + ';');
  for (let run = 0; run < 2; run++) {
    for (const statement of splitInstaller(upgradeS13)) await db.query(statement);
    await assertSchemaVersion(db);
  }
  const [[orderAfter]] = await db.execute('SELECT * FROM orders WHERE id=?', [orderId]);
  assert.deepEqual(orderAfter, orderBefore);
  const [[legacyGrant]]=await db.execute('SELECT user_id,role,source_invitation_id FROM board_members WHERE board_id=?',[orgBoard]);assert.deepEqual(legacyGrant,{user_id:legacyRecipient,role:'檢視者',source_invitation_id:legacyInvite});
  const [[sourceInvite]]=await db.execute('SELECT origin,invited_by_user_id FROM board_invitations WHERE id=?',[legacyInvite]);assert.equal(sourceInvite.origin,'legacy');assert.equal(sourceInvite.invited_by_user_id,null);
  const [[oldInvite]]=await db.execute('SELECT status FROM board_team_guest_invitations WHERE id=?',[legacyInvite]);assert.equal(oldInvite.status,'已接受');
  // Actual S08 fresh data and direct member ACL. No SMTP or outbound calls.
  db=freshDb;
  const {createBoardShareRepository}=await import('../src/boardModules/boardShareRepository.js');
  const {createMetadataJournal}=await import('../src/metadataJournal.js');const journal=createMetadataJournal();
  const shareRepo=createBoardShareRepository(teamPool,{journal}), devShareRepo=createBoardShareRepository(teamPool,{allowUnverifiedInvitation:true,journal});
  const acl=createTeamBoardAclAdapter(teamPool),shareBoard=randomUUID();
  await db.execute('INSERT INTO boards(id,created_by_user_id,owner_user_id,name,metadata_json) VALUES (?,?,?,?,JSON_OBJECT())',[shareBoard,inviter.id,inviter.id,'S08 sharing fixture']);
  const {id:pendingId}=await shareRepo.invite(inviter,shareBoard,{email:outsider.email,permission:'檢視者',duration:'forever'});
  const [[pendingRow]]=await db.execute('SELECT expires_at FROM board_invitations WHERE id=?',[pendingId]);assert.equal(pendingRow.expires_at,null);
  await assert.rejects(shareRepo.invite(inviter,shareBoard,{email:outsider.email,permission:'檢視者'}),{status:409});
  await assert.rejects(shareRepo.respond(outsider,pendingId,true),{status:403});
  await devShareRepo.respond(outsider,pendingId,true);
  const [[deferred]]=await db.execute('SELECT verification_deferred_at FROM board_invitations WHERE id=?',[pendingId]);assert.ok(deferred.verification_deferred_at);
  const grantActor={userId:outsider.id,email:outsider.email,boardId:shareBoard};assert.equal(await acl.authorizeBoard(db,{...grantActor,action:'board:read'}),true);assert.equal(await acl.authorizeBoard(db,{...grantActor,action:'board:edit'}),false);assert.equal(await acl.authorizeBoard(db,{...grantActor,action:'board:delete'}),false);
  assert.ok((await acl.listBoards(db,grantActor)).some(b=>b.id===shareBoard&&b.isDirectShare));
  await shareRepo.change(inviter,shareBoard,pendingId,'編輯者',false);assert.equal(await acl.authorizeBoard(db,{...grantActor,action:'workflow:execute'}),true);
  await shareRepo.change(inviter,shareBoard,pendingId,undefined,true);assert.equal(await acl.authorizeBoard(db,{...grantActor,action:'board:read'}),false);
  const [audits]=await db.execute("SELECT action,details_json FROM audit_logs WHERE resource_id=? ORDER BY id",[shareBoard]);
  assert.deepEqual(audits.map(a=>a.action),['board.invitation.created','board.invitation.accepted','board.sharing.role.changed','board.sharing.revoked']);
  const [[events]]=await db.execute('SELECT COUNT(*) AS n FROM event_outbox o JOIN audit_logs a ON a.id=o.audit_id WHERE a.resource_id=?',[shareBoard]);assert.equal(Number(events.n),4);
  const failing=createBoardShareRepository(teamPool,{journal:{...journal,append:async(...args)=>{await journal.append(...args);throw Error('forced rollback');}}});
  await assert.rejects(failing.invite(inviter,shareBoard,{email:outsider.email,permission:'檢視者'}),/forced rollback/);
  const [[afterRollback]]=await db.execute('SELECT COUNT(*) AS n FROM audit_logs WHERE resource_id=?',[shareBoard]);assert.equal(Number(afterRollback.n),4);
  // Real Main (including authenticated collaboration gateway) and Execution processes.
  const apiPort=await freePort(), execPort=await freePort();
  await startService(t,'apps/api/src/server.js',{...childEnv('overdrive'),PORT:String(apiPort)},`http://127.0.0.1:${apiPort}/healthz`);
  await startService(t,'apps/api/src/executionServer.js',{...childEnv('overdrive'),API_PORT:String(execPort)},`http://127.0.0.1:${execPort}/health`);
  assert.equal((await fetch(`http://127.0.0.1:${apiPort}/api/boards`)).status,401);
  assert.equal((await fetch(`http://127.0.0.1:${execPort}/api/boards/fixture/runs`)).status,401);
  t.diagnostic('Synthetic rows retained in dedicated disposable instance; no tables dropped. Browser and external payments are not part of this test.');
});
