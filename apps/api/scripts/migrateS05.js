// Explicit offline administrator migration from S04. No runtime DDL or deletion of business data.
import mysql from 'mysql2/promise';
import { readFileSync } from 'node:fs';
import { createMysqlPoolOptions } from '../src/mysqlConfig.js';
import { legacySchemaContract, s05SchemaContract, checksumFor, assertSchemaVersion, assertSchemaStructure } from '../src/schemaContract.js';
const schemaVersion=s05SchemaContract.version, schemaChecksum=checksumFor(s05SchemaContract);
const args=process.argv.slice(2);
const target=args.find(a=>a.startsWith('--database='))?.slice(11), apply=args.includes('--apply');
if(!target||target!==process.env.MYSQL_DATABASE||!/^[a-zA-Z0-9_]+$/.test(target)) throw Error('Explicit --database=<name> must match MYSQL_DATABASE.');
if(args.some(a=>!a.startsWith('--database=')&&!['--apply','--backup-confirmed','--identity-confirmed'].includes(a))) throw Error('Unknown migration option.');
if(apply&&(!args.includes('--backup-confirmed')||!args.includes('--identity-confirmed'))) throw Error('Maintenance window, restore-tested backup and independently reviewed email-to-account mapping required: --backup-confirmed --identity-confirmed.');
const db=await mysql.createConnection(createMysqlPoolOptions()); let locked=false;
try {
  const [[actual]]=await db.query('SELECT DATABASE() AS name');if(actual.name!==target)throw Error('Unexpected database.');
  if(apply){const [[l]]=await db.query("SELECT GET_LOCK('overdrive:schema',10) AS locked");if(l.locked!==1)throw Error('Schema lock unavailable.');locked=true;}
  const [ledger]=await db.query('SELECT version FROM schema_migrations');
  if(ledger.some(r=>r.version===schemaVersion)){await assertSchemaVersion(db,{contract:s05SchemaContract});console.log(`${schemaVersion}: already registered; no changes.`);}
  else {
    await assertSchemaVersion(db,{contract:legacySchemaContract});
    // S04 contract checks required fields but permits extras. Refuse partial migration explicitly.
    const [[partial]]=await db.query(`SELECT (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='teams' AND COLUMN_NAME='owner_user_id') OR (TABLE_NAME='team_members' AND COLUMN_NAME='user_id'))) + (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='team_invitations') AS n`);
    if(Number(partial.n))throw Error('Partial migration detected; restore verified backup before retrying.');
    const [issues]=await db.query(`SELECT 'owner mapping' AS issue,t.id AS teamId,COUNT(u.id) AS matches FROM teams t LEFT JOIN user_accounts u ON LOWER(TRIM(u.email))=LOWER(TRIM(t.owner_email)) GROUP BY t.id HAVING COUNT(u.id)<>1
    UNION ALL SELECT 'member mapping',m.team_id,COUNT(u.id) FROM team_members m LEFT JOIN user_accounts u ON LOWER(TRIM(u.email))=LOWER(TRIM(m.email)) GROUP BY m.team_id,m.email HAVING COUNT(u.id)<>1
    UNION ALL SELECT 'duplicate member mapping',m.team_id,COUNT(*) FROM team_members m JOIN user_accounts u ON LOWER(TRIM(u.email))=LOWER(TRIM(m.email)) GROUP BY m.team_id,u.id HAVING COUNT(*)>1`);
    console.log(JSON.stringify({database:target,mode:apply?'apply':'read-only',issues,identityReviewRequired:true},null,2));
    if(issues.length)throw Error('Unmapped or ambiguous legacy identities. No DDL applied. Resolve with original owner; never guess.');
    if(apply){
      const sql=readFileSync(new URL('../../../mysql/migrations/007_team_member_identity.sql',import.meta.url),'utf8').replace(/^--.*$/gm,'');
      const legacyProjectForeignKey = 'ALTER TABLE projects DROP FOREIGN KEY fk_projects_team, ADD CONSTRAINT fk_projects_team FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE RESTRICT';
      for(const stmt of sql.split(';').map(x=>x.trim()).filter(Boolean)){
        if(stmt===legacyProjectForeignKey){
          // MySQL COPY cannot drop and add a foreign key in the same ALTER.
          // Keep a checked RESTRICT constraint in place throughout the replacement.
          await db.query('ALTER TABLE projects ADD CONSTRAINT fk_projects_team_s05_guard FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE RESTRICT');
          await db.query('ALTER TABLE projects DROP FOREIGN KEY fk_projects_team');
          await db.query('ALTER TABLE projects ADD CONSTRAINT fk_projects_team FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE RESTRICT');
          await db.query('ALTER TABLE projects DROP FOREIGN KEY fk_projects_team_s05_guard');
        }else{
          await db.query(stmt);
        }
      }
      await assertSchemaStructure(db,{contract:s05SchemaContract});
      await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',[schemaVersion,schemaChecksum]);
      await assertSchemaVersion(db,{contract:s05SchemaContract});console.log(`${schemaVersion}: migration applied; S04 ledger retained.`);
    }
  }
} catch(error){console.error('S05 migration stopped:',error.message);process.exitCode=1;}
finally{if(locked)await db.query("DO RELEASE_LOCK('overdrive:schema')");await db.end();}
