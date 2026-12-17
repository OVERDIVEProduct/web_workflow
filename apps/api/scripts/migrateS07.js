// Offline additive upgrade. Never run as part of API startup.
import mysql from 'mysql2/promise';
import { readFileSync } from 'node:fs';
import { createMysqlPoolOptions } from '../src/mysqlConfig.js';
import { s06SchemaContract, s07SchemaContract, checksumFor, assertSchemaVersion, assertSchemaStructure } from '../src/schemaContract.js';
const schemaVersion=s07SchemaContract.version, schemaChecksum=checksumFor(s07SchemaContract);
const args=process.argv.slice(2), target=args.find(a=>a.startsWith('--database='))?.slice(11), apply=args.includes('--apply');
if(!target||target!==process.env.MYSQL_DATABASE||!/^[a-zA-Z0-9_]+$/.test(target)) throw Error('Explicit --database=<name> must match MYSQL_DATABASE.');
if(args.some(a=>!a.startsWith('--database=')&&!['--apply','--backup-confirmed','--ownership-reviewed'].includes(a)))throw Error('Unknown option');
if(apply&&(!args.includes('--backup-confirmed')||!args.includes('--ownership-reviewed')))throw Error('Restore-tested backup and review of legacy ownership required: --backup-confirmed --ownership-reviewed.');
const db=await mysql.createConnection(createMysqlPoolOptions());let locked=false;
try {
 const [[actual]]=await db.query('SELECT DATABASE() AS name');if(actual.name!==target)throw Error('Unexpected database');
 if(apply){const [[l]]=await db.query("SELECT GET_LOCK('overdrive:schema',10) AS locked");if(l.locked!==1)throw Error('Schema lock unavailable');locked=true;}
 const [ledger]=await db.query('SELECT version FROM schema_migrations');
 if(ledger.some(r=>r.version===schemaVersion)){await assertSchemaVersion(db,{contract:s07SchemaContract});console.log(`${schemaVersion} already registered`);}
 else {
  await assertSchemaVersion(db,{contract:s06SchemaContract});
  const [[partial]]=await db.query("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='boards' AND COLUMN_NAME IN ('owner_user_id','direct_team_id')");
  if(Number(partial.n))throw Error('Partial migration: restore backup before retry.');
  const [orphans]=await db.query('SELECT b.id FROM boards b LEFT JOIN projects p ON b.project_id=p.id WHERE b.project_id IS NOT NULL AND (p.id IS NULL OR BINARY b.project_id<>BINARY p.id)');
  const [[personal]]=await db.query('SELECT COUNT(*) AS n FROM boards WHERE project_id IS NULL');
  console.log(JSON.stringify({database:target,mode:apply?'apply':'read-only',personalBoards:personal.n,orphanBoardIds:orphans.map(r=>r.id)},null,2));
  if(orphans.length)throw Error('Unresolved project associations; no DDL applied. Review with original owner, including soft-deleted boards.');
  if(apply){
   const sql=readFileSync(new URL('../../../mysql/migrations/009_board_ownership.sql',import.meta.url),'utf8').replace(/^--.*$/gm,'');
   for(const stmt of sql.split(';').map(x=>x.trim()).filter(Boolean))await db.query(stmt);
   await assertSchemaStructure(db,{contract:s07SchemaContract});await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',[schemaVersion,schemaChecksum]);await assertSchemaVersion(db,{contract:s07SchemaContract});
  }
 }
} catch(e){console.error('S07 migration stopped:',e.message);process.exitCode=1;}finally{if(locked)await db.query("DO RELEASE_LOCK('overdrive:schema')");await db.end();}
