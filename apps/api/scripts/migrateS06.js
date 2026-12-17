// Offline additive upgrade. Never run as part of API startup.
import mysql from 'mysql2/promise';
import { readFileSync } from 'node:fs';
import { createMysqlPoolOptions } from '../src/mysqlConfig.js';
import { s05SchemaContract, s06SchemaContract, checksumFor, assertSchemaVersion, assertSchemaStructure } from '../src/schemaContract.js';
const schemaVersion=s06SchemaContract.version, schemaChecksum=checksumFor(s06SchemaContract);
const args=process.argv.slice(2), target=args.find(a=>a.startsWith('--database='))?.slice(11), apply=args.includes('--apply');
if(!target||target!==process.env.MYSQL_DATABASE||!/^[a-zA-Z0-9_]+$/.test(target)) throw Error('Explicit --database=<name> must match MYSQL_DATABASE.');
if(args.some(a=>!a.startsWith('--database=')&&!['--apply','--backup-confirmed','--privacy-reviewed'].includes(a)))throw Error('Unknown option');
if(apply&&(!args.includes('--backup-confirmed')||!args.includes('--privacy-reviewed')))throw Error('Restore-tested backup and review of legacy private default required: --backup-confirmed --privacy-reviewed.');
const db=await mysql.createConnection(createMysqlPoolOptions());let locked=false;
try {
 const [[actual]]=await db.query('SELECT DATABASE() AS name');if(actual.name!==target)throw Error('Unexpected database');
 if(apply){const [[l]]=await db.query("SELECT GET_LOCK('overdrive:schema',10) AS locked");if(l.locked!==1)throw Error('Schema lock unavailable');locked=true;}
 const [ledger]=await db.query('SELECT version FROM schema_migrations');
 if(ledger.some(r=>r.version===schemaVersion)){await assertSchemaVersion(db,{contract:s06SchemaContract});console.log(`${schemaVersion} already registered`);}
 else {
  await assertSchemaVersion(db,{contract:s05SchemaContract});
  const [[partial]]=await db.query("SELECT (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='projects' AND COLUMN_NAME IN ('owner_user_id','visibility'))+(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='project_members')+(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='team_invitations' AND COLUMN_NAME='verification_deferred_at') AS n");if(Number(partial.n))throw Error('Partial migration: restore backup before retry.');
  const [[projects]]=await db.query('SELECT COUNT(*) AS n FROM projects');
  const [[orphans]]=await db.query('SELECT COUNT(*) AS n FROM boards b LEFT JOIN projects p ON b.project_id=p.id WHERE b.project_id IS NOT NULL AND p.id IS NULL');
  console.log(JSON.stringify({database:target,mode:apply?'apply':'read-only',legacyProjects:projects.n,orphanBoards:orphans.n,legacyVisibility:'Private',legacyOwner:null},null,2));
  if(apply){
   const sql=readFileSync(new URL('../../../mysql/migrations/008_project_membership.sql',import.meta.url),'utf8').replace(/^--.*$/gm,'');
   for(const stmt of sql.split(';').map(x=>x.trim()).filter(Boolean))await db.query(stmt);
   await assertSchemaStructure(db,{contract:s06SchemaContract});await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',[schemaVersion,schemaChecksum]);await assertSchemaVersion(db,{contract:s06SchemaContract});
  }
 }
} catch(e){console.error('S06 migration stopped:',e.message);process.exitCode=1;}finally{if(locked)await db.query("DO RELEASE_LOCK('overdrive:schema')");await db.end();}
