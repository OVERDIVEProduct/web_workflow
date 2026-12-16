import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import mysql from 'mysql2/promise';
import {schemaContract, s09SchemaContract, schemaVersion, schemaChecksum, checksumFor, assertSchemaVersion} from '../src/schemaContract.js';
import {describe, targetIdentity} from '../../../scripts/database/db-plan.mjs';
import {initFile, upgradeFile} from '../../../scripts/database/migration-manifest.mjs';

const enabled = process.env.OVERDRIVE_DB_TEST === '1';
test('S13 database commands preserve data and stop on stale, incompatible or unbacked plans', {skip:!enabled, timeout:120000}, async () => {
  const port = Number(process.env.MYSQL_PORT);
  assert.ok(port >= 33306 && process.env.MYSQL_HOST === '127.0.0.1');
  const env = {...process.env, MYSQL_SSL:'false', MYSQL_PASSWORD_FILE:''};
  const user = env.MYSQL_USER, password = env.MYSQL_PASSWORD ?? '';
  const db = await mysql.createConnection({host:'127.0.0.1',port,user,password,allowPublicKeyRetrieval:true});
  try {
    const [[server]] = await db.query('SELECT @@datadir AS dir, @@port AS port');
    assert.equal(server.port,port);
    assert.match(server.dir,/od-history-[a-f0-9]{32}/i);
    const suffix=randomUUID().replaceAll('-','').slice(0,10);
    const name=tag=>'overdrive_dbops_'+tag+'_'+suffix;
    const fresh=name('fresh'), legacy=name('legacy'), unversioned=name('unversioned'), resumed=name('resume'), repaired=name('fix'), blocked=name('blocked');
    const dir=mkdtempSync(join(tmpdir(),'overdrive-dbops-evidence-'));
    const exec=(command,args,target,expected=0,extra={})=>{
      const result=spawnSync(process.execPath,['scripts/database/db.mjs',command,'--target='+target,...args],
        {env:{...env,MYSQL_DATABASE:target,...extra},encoding:'utf8',timeout:20000,maxBuffer:8e6});
      assert.equal(result.status,expected,result.stdout+'\n'+result.stderr+String(result.error??''));
      return result.stdout;
    };
    const plan=(target,...args)=>JSON.parse(exec('setup',args,target));
    const mysqlClient=(sql,database)=>{
      const args=['--no-defaults','--protocol=TCP','--host=127.0.0.1','--port='+port,'--user='+user,'--ssl-mode=REQUIRED','--default-character-set=utf8mb4'];
      if(database)args.push(database);
      const run=spawnSync(env.OVERDRIVE_MYSQL_CLIENT??'mysql',args,{input:sql,env:{...env,MYSQL_PWD:password},encoding:'utf8',timeout:20000});
      assert.equal(run.status,0,run.stderr+String(run.error??''));
    };
    const apply=(command,target,p,extras=[])=>exec(command,['--apply='+p.id,'--confirm='+target,'--writers-stopped',...extras],target);
    const create=async (target,contract,options={})=>{
      await db.query('CREATE DATABASE '+target+' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
      await db.query('USE '+target);
      for(const t of contract.tables){
        if(options.omitLedger&&t.name==='schema_migrations')continue;
        const ddl=options.omitDescription&&t.name==='projects' ? t.ddl.replace(/^.*description.*\n/m,'') : t.ddl;
        await db.query(ddl);
      }
      if(!options.omitLedger)await db.query('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',[contract.version,checksumFor(contract)]);
    };
    const verifiedBackup=async target=>{
      const file=join(dir,target+'.sql');
      exec('backup',['--output='+file,'--confirm='+target,'--writers-stopped'],target);
      const restore='overdrive_restore_'+target.slice('overdrive_dbops_'.length);
      await db.query('CREATE DATABASE '+restore+' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
      mysqlClient(readFileSync(file),restore);
      exec('verify',['--backup='+file,'--restore='+restore],target);
      return file;
    };

    const init=plan(fresh);
    assert.equal(init.mode,'init');
    const journal='--journal='+join(dir,'fresh.json');
    exec('init',['--apply='+'0'.repeat(64),'--confirm='+fresh,'--writers-stopped',journal],fresh,1);
    assert.equal(plan(fresh).mode,'init');
    const lock = await mysql.createConnection({host:'127.0.0.1',port,user,password,allowPublicKeyRetrieval:true});
    try {
      await lock.query("SELECT GET_LOCK('overdrive:schema',0)");
      assert.match(exec('setup',['--apply='+init.id,'--confirm='+fresh,'--writers-stopped',journal],fresh,1),/^$/);
    } finally { await lock.end(); }
    apply('init',fresh,init,[journal]);
    assert.equal(plan(fresh).mode,'verify');
    exec('verify',[],fresh);

    await db.query('CREATE DATABASE '+resumed+' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    await db.query('USE '+resumed);
    await db.query(schemaContract.tables[0].ddl);
    const resume=join(dir,'expected-interruption.json');
    const state=await describe(db,resumed);
    writeFileSync(resume,JSON.stringify({kind:'fresh-initialization',identity:targetIdentity(state),schemaChecksum}));
    const interrupted=plan(resumed,'--journal='+resume);
    assert.equal(interrupted.mode,'resume-init');
    apply('setup',resumed,interrupted,['--journal='+resume]);
    exec('verify',[],resumed);

    await create(legacy,s09SchemaContract);
    const member=randomUUID(), order=randomUUID(), team=randomUUID(), project=randomUUID(), board=randomUUID();
    await db.query('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)',[member,'dbops@example.invalid','Synthetic']);
    await db.query('INSERT INTO teams(id,name,owner_email,owner_user_id) VALUES (?,?,?,?)',[team,'Team','dbops@example.invalid',member]);
    await db.query("INSERT INTO team_members(team_id,email,user_id,role) VALUES (?,?,?,'擁有者')",[team,'dbops@example.invalid',member]);
    await db.query('INSERT INTO projects(id,team_id,name) VALUES (?,?,?)',[project,team,'Project']);
    await db.query("INSERT INTO boards(id,project_id,created_by_user_id,name,metadata_json) VALUES (?,?,?,'Board',JSON_OBJECT())",[board,project,member]);
    await db.query("INSERT INTO orders(id,user_account_id,idempotency_key,total_amount,environment) VALUES (?,?,?,?, 'stage')",[order,member,order,99]);
    for(const t of schemaContract.tables.filter(t=>['board_favorites','comments'].includes(t.name)))await db.query(t.ddl);
    await db.query('INSERT INTO board_favorites(user_account_id,board_id) VALUES (?,?)',[member,board]);
    await db.query("INSERT INTO comments(board_id,comment_id,thread_id,user_account_id,author_id,author_name,body,point_x,point_y,resolved,created_at_ms) VALUES (?,'c1','c1',?,?, 'Synthetic','Body',0,0,0,1)",[board,member,member]);
    const fixtures=['user_accounts','teams','team_members','projects','boards','orders','board_favorites','comments'];
    const snapshot=async()=>Object.fromEntries(await Promise.all(fixtures.map(async table=>[table,(await db.query('SELECT * FROM '+table))[0]])));
    const before=await snapshot();
    const old=plan(legacy);
    assert.deepEqual(old.create,['board_comment_projection_state']);
    exec('update',['--apply='+old.id,'--confirm='+legacy,'--writers-stopped'],legacy,1);
    exec('backup',['--output='+join(dir,'broken-backup.sql'),'--confirm='+legacy,'--writers-stopped'],legacy,1,{OVERDRIVE_MYSQLDUMP:join(dir,'not-a-client')});
    const file=await verifiedBackup(legacy);
    apply('update',legacy,old,['--backup='+file]);
    assert.deepEqual(await snapshot(),before);
    assert.equal(plan(legacy).mode,'verify');
    const [[ledger]]=await db.query("SELECT COUNT(*) AS n FROM schema_migrations WHERE version IN ('V4.2-S09','V4.2-S13')");
    assert.equal(Number(ledger.n),2);

    await create(unversioned,s09SchemaContract,{omitLedger:true});
    const adopt=plan(unversioned);
    assert.equal(adopt.mode,'adopt-s09');
    apply('setup',unversioned,adopt,['--backup='+await verifiedBackup(unversioned)]);
    exec('verify',[],unversioned);

    await create(repaired,schemaContract,{omitDescription:true});
    const repair=plan(repaired);
    assert.equal(repair.mode,'repair-optional-column');
    apply('setup',repaired,repair,['--backup='+await verifiedBackup(repaired)]);
    exec('verify',[],repaired);

    const orphan=name('orphan');
    await create(orphan,schemaContract);
    await db.query('SET SESSION FOREIGN_KEY_CHECKS=0');
    try {
      await db.query('INSERT INTO board_favorites(user_account_id,board_id) VALUES (?,?)',[randomUUID(),randomUUID()]);
    } finally {await db.query('SET SESSION FOREIGN_KEY_CHECKS=1');}
    exec('verify',[],orphan,1);
    await db.query('CREATE DATABASE '+blocked+' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    await db.query('CREATE TABLE '+blocked+'.unknown_business_record (id INT PRIMARY KEY)');
    assert.equal(JSON.parse(exec('setup',[],blocked,2)).mode,'blocked');

    const sqlFresh=name('sqlfresh'), sqlUpdate=name('sqlupdate');
    const sqlFor=(file,target)=>readFileSync(file,'utf8').replace(/\boverdrive(?= CHARACTER SET|;)/g,target);
    mysqlClient(sqlFor(initFile,sqlFresh));
    await create(sqlUpdate,s09SchemaContract);
    mysqlClient(sqlFor(upgradeFile,sqlUpdate));
    for(const target of [fresh,legacy,unversioned,resumed,repaired,sqlFresh,sqlUpdate]){
      await db.query('USE '+target);await assertSchemaVersion(db);
      const [[counts]]=await db.query("SELECT (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE') AS tables,(SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()) AS foreignKeys");
      assert.deepEqual([Number(counts.tables),Number(counts.foreignKeys)],[35,51]);
    }
  } finally {await db.end();}
});
