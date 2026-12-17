// Additive, offline administrator migration. Never executed at service startup.
import mysql from 'mysql2/promise';
import {readFileSync} from 'node:fs';
import {createMysqlPoolOptions} from '../src/mysqlConfig.js';
import {s08SchemaContract,s09SchemaContract,checksumFor,assertSchemaVersion,assertSchemaStructure} from '../src/schemaContract.js';
const {version:schemaVersion}=s09SchemaContract, schemaChecksum=checksumFor(s09SchemaContract);
const options={contract:s09SchemaContract};
const args=process.argv.slice(2), target=args.find(a=>a.startsWith('--database='))?.slice(11), apply=args.includes('--apply');
if(!target||target!==process.env.MYSQL_DATABASE||!/^[a-zA-Z0-9_]+$/.test(target))throw Error('Explicit --database=<name> must match MYSQL_DATABASE.');
if(args.some(a=>!a.startsWith('--database=')&&!['--apply','--backup-confirmed','--writers-stopped'].includes(a)))throw Error('Unknown option');
if(apply&&(!args.includes('--backup-confirmed')||!args.includes('--writers-stopped')))throw Error('Restore-tested backup and stopped writers required.');
const db=await mysql.createConnection(createMysqlPoolOptions());let locked=false,tx=false;
try{
  const [[actual]]=await db.query('SELECT DATABASE() AS name');if(actual.name!==target)throw Error('Unexpected database');
  if(apply){const [[l]]=await db.query("SELECT GET_LOCK('overdrive:schema',10) AS locked");if(l.locked!==1)throw Error('Schema lock unavailable');locked=true;}
  const [ledger]=await db.query('SELECT version FROM schema_migrations');
  if(ledger.some(r=>r.version===schemaVersion)){await assertSchemaVersion(db,options);console.log(`${schemaVersion} already registered`);}
  else{
    await assertSchemaVersion(db,{contract:s08SchemaContract});
    const [[partial]]=await db.query("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('audit_logs','event_outbox')");
    if(Number(partial.n))throw Error('Partial migration; restore verified backup before retry.');
    console.log(JSON.stringify({database:target,mode:apply?'apply':'read-only',add:['audit_logs','event_outbox'],historicalEvents:'not fabricated'}));
    if(apply){const ddl=readFileSync(new URL('../../../mysql/migrations/011_metadata_events.sql',import.meta.url),'utf8').replace(/^--.*$/gm,'');for(const sql of ddl.split(';').map(s=>s.trim()).filter(Boolean))await db.query(sql);await assertSchemaStructure(db,options);await db.beginTransaction();tx=true;await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',[schemaVersion,schemaChecksum]);await assertSchemaVersion(db,options);await db.commit();tx=false;}
  }
}catch(e){if(tx)await db.rollback().catch(()=>{});console.error('S09 migration stopped:',e.message);process.exitCode=1;}
finally{if(locked)await db.query("DO RELEASE_LOCK('overdrive:schema')");await db.end();}
