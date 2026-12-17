// Offline, additive migration only. Stop all writers; never call during API startup.
import mysql from 'mysql2/promise';
import {readFileSync} from 'node:fs';
import {createMysqlPoolOptions} from '../src/mysqlConfig.js';
import {s07SchemaContract,s08SchemaContract,checksumFor,assertSchemaVersion,assertSchemaStructure} from '../src/schemaContract.js';
import {planLegacyBoardSharing,copyLegacyBoardSharing} from './s08LegacySharing.js';
const schemaVersion=s08SchemaContract.version,schemaChecksum=checksumFor(s08SchemaContract);
const args=process.argv.slice(2),target=args.find(a=>a.startsWith('--database='))?.slice(11),apply=args.includes('--apply');
const mapPath=args.find(a=>a.startsWith('--identity-map='))?.slice(15);
if(!target||target!==process.env.MYSQL_DATABASE||!/^[a-zA-Z0-9_]+$/.test(target))throw Error('Explicit --database=<name> must match MYSQL_DATABASE.');
if(args.some(a=>!a.startsWith('--database=')&&!a.startsWith('--identity-map=')&&!['--apply','--backup-confirmed','--identity-confirmed','--writers-stopped'].includes(a)))throw Error('Unknown option');
if(apply&&!['--backup-confirmed','--identity-confirmed','--writers-stopped'].every(f=>args.includes(f)))throw Error('Restore-tested backup, reviewed identity and stopped writers required: --backup-confirmed --identity-confirmed --writers-stopped.');
const mapping=mapPath?JSON.parse(readFileSync(mapPath,'utf8')):[];
const db=await mysql.createConnection({...createMysqlPoolOptions(),dateStrings:true});let locked=false,transaction=false;
try{
  const [[actual]]=await db.query('SELECT DATABASE() AS name');if(actual.name!==target)throw Error('Unexpected database');
  if(apply){const [[l]]=await db.query("SELECT GET_LOCK('overdrive:schema',10) AS locked");if(l.locked!==1)throw Error('Schema lock unavailable');locked=true;}
  const [ledger]=await db.query('SELECT version FROM schema_migrations');
  if(ledger.some(r=>r.version===schemaVersion)){await assertSchemaVersion(db,{contract:s08SchemaContract});console.log(`${schemaVersion} already registered`);}
  else{
    await assertSchemaVersion(db,{contract:s07SchemaContract});
    const [[partial]]=await db.query("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('board_members','board_invitations','board_member_rules')");
    if(Number(partial.n))throw Error('Partial migration: restore verified backup before retry; no automatic destructive repair.');
    const plan=await planLegacyBoardSharing(db,mapping);
    console.log(JSON.stringify({database:target,mode:apply?'apply':'read-only',rules:plan.rules.length,invitations:plan.invitations.length,accepted:plan.invitations.filter(i=>i.status==='已接受').length,issues:plan.issues},null,2));
    if(plan.issues.length)throw Error('Unresolved legacy identities or unsafe scope; no DDL applied. Review each record and rerun dry-run.');
    if(apply){
      const ddl=readFileSync(new URL('../../../mysql/migrations/010_board_member_sharing.sql',import.meta.url),'utf8').replace(/^--.*$/gm,'');
      for(const sql of ddl.split(';').map(s=>s.trim()).filter(Boolean))await db.query(sql);
      await assertSchemaStructure(db,{contract:s08SchemaContract});
      await db.beginTransaction();transaction=true;
      const again=await planLegacyBoardSharing(db,mapping);
      if(again.issues.length||JSON.stringify(plan.rules)!==JSON.stringify(again.rules)||JSON.stringify(plan.invitations)!==JSON.stringify(again.invitations))throw Error('Legacy data changed during migration; restore backup before retry.');
      await copyLegacyBoardSharing(db,again);
      await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',[schemaVersion,schemaChecksum]);
      await assertSchemaVersion(db,{contract:s08SchemaContract});await db.commit();transaction=false;
    }
  }
}catch(e){if(transaction)await db.rollback().catch(()=>{});console.error('S08 migration stopped:',e.message);process.exitCode=1;}
finally{if(locked)await db.query("DO RELEASE_LOCK('overdrive:schema')");await db.end();}
