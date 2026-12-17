// Explicit admin operation; normal API never imports this script.
import mysql from 'mysql2/promise';
import { createMysqlPoolOptions } from '../src/mysqlConfig.js';
import { legacySchemaContract as schemaContract, legacySchemaChecksum as schemaChecksum, schemaIssuesSql, assertSchemaStructure, assertSchemaVersion } from '../src/schemaContract.js';
import { repairLegacyAccountSchema, backfillLegacyVerification } from './legacyAccountSchemaS04.js';

const schemaVersion = schemaContract.version;
const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
const repair = args.has('--repair-legacy-accounts');
const target = process.argv.slice(2).find(x => x.startsWith('--database='))?.slice(11);
if (!target || target !== process.env.MYSQL_DATABASE || !/^[a-zA-Z0-9_]+$/.test(target)) throw new Error('Explicit --database=<name> must match MYSQL_DATABASE.');
if ([...args].some(x => !['--apply', '--backup-confirmed', '--repair-legacy-accounts'].includes(x) && !x.startsWith('--database='))) throw new Error('Unknown migration option.');
if (apply && !args.has('--backup-confirmed')) throw new Error('Restore-tested backup and maintenance window required: --backup-confirmed.');
if (repair && !apply) throw new Error('--repair-legacy-accounts requires explicit --apply and --backup-confirmed.');
const db = await mysql.createConnection(createMysqlPoolOptions());
let locked = false;
try {
  const [[actual]] = await db.query('SELECT DATABASE() AS name');
  if (actual.name !== target) throw new Error('Unexpected selected database.');
  if (apply) {
    const [[result]] = await db.query("SELECT GET_LOCK('overdrive:s04:schema', 10) AS locked");
    if (result.locked !== 1) throw new Error('S04 installation lock unavailable.');
    locked = true;
  }
  const [[ledger]] = await db.query("SELECT COUNT(*) AS count FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='schema_migrations' AND TABLE_TYPE='BASE TABLE'");
  if (Number(ledger.count)) {
    const [rows] = await db.query('SELECT version, LOWER(HEX(checksum)) AS checksum FROM schema_migrations');
    if (rows.length) {
      await assertSchemaVersion(db, { contract: schemaContract });
      console.log(`${schemaVersion}: already registered; no changes.`);
      process.exitCode = 0;
    } else if (apply) await adopt();
    else await plan();
  } else if (apply) await adopt();
  else await plan();
} finally {
  if (locked) await db.query("DO RELEASE_LOCK('overdrive:s04:schema')");
  await db.end();
}
async function plan() {
  const [issues] = await db.query(schemaIssuesSql({ includeLedger: false, contract: schemaContract }));
  console.log(JSON.stringify({ database: target, version: schemaVersion, compatible: issues.length === 0, issues: issues.map(x => x.issue), mode: 'read-only' }, null, 2));
  if (issues.length) process.exitCode = 2;
}
async function adopt() {
  if (repair) await repairLegacyAccountSchema(db);
  await assertSchemaStructure(db, { includeLedger: false, contract: schemaContract });
  // Existing compatible data only; CREATE IF NOT EXISTS is not a schema upgrade.
  await db.query(schemaContract.tables.find(t => t.name === 'schema_migrations').ddl);
  await assertSchemaStructure(db, { contract: schemaContract });
  // InnoDB DML transaction: the original legacy backfill and version marker commit together.
  await db.beginTransaction();
  try {
    await backfillLegacyVerification(db);
    await db.execute('INSERT INTO schema_migrations (version, checksum, applied_at) VALUES (?, UNHEX(?), CURRENT_TIMESTAMP(3))', [schemaVersion, schemaChecksum]);
    await db.commit();
  } catch (error) {
    await db.rollback();
    throw error;
  }
  await assertSchemaVersion(db, { contract: schemaContract });
  console.log(`${schemaVersion}: compatible schema registered. No business rows deleted.`);
}
