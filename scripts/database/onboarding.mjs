// Offline, local S14 only. MySQL DDL commits implicitly, so allow recovery after ALTER.
import mysql from 'mysql2/promise';
import { readFileSync } from 'node:fs';
import { mysqlRoot, verifyMigrationManifest } from './migration-manifest.mjs';
import { assertSchemaStructure, assertSchemaVersion, checksumFor, schemaChecksum, schemaContract, schemaVersion } from '../../apps/api/src/schemaContract.js';

const entry = verifyMigrationManifest().migrations.find(m => m.id === 'v42.s14.onboarding.v1');
const previous = structuredClone(schemaContract);
const accounts = previous.tables.find(t => t.name === 'user_accounts');
accounts.columns = accounts.columns.filter(c => c.name !== 'onboarding_stage');
accounts.ddl = accounts.ddl.replace(/^  onboarding_stage .*\n/m, '');
const baseline = checksumFor(previous);
if (baseline !== '688fdc7525b386b6b77694c560288f4287c37aaf91594b172882fc0ab0387965') throw Error('Unexpected baseline');
const [database, action] = process.argv.slice(2);
if (!/^[a-z][a-z0-9_]{0,63}$/.test(database ?? '') || !['plan','apply'].includes(action)) throw Error('Expected database and plan/apply');
const db = await mysql.createConnection({host:'127.0.0.1', port:Number(process.env.MYSQL_TCP_PORT || 3306),
  user:process.env.MYSQL_USER, password:process.env.MYSQL_PASSWORD, database});
try {
  const [[server]] = await db.query("SELECT VERSION() AS version");
  if (!server.version.startsWith("8.4.")) throw Error("Expected MySQL 8.4");
  const [[lock]] = await db.query("SELECT GET_LOCK('overdrive:schema',10) AS acquired");
  if (lock.acquired !== 1) throw Error('Schema lock unavailable');
  const [rows] = await db.query('SELECT version, LOWER(HEX(checksum)) AS digest FROM schema_migrations');
  if (rows.length !== 1 || rows[0].version !== schemaVersion || ![baseline,schemaChecksum].includes(rows[0].digest)) throw Error('Unknown ledger');
  const [columns] = await db.query("SHOW COLUMNS FROM user_accounts WHERE Field='onboarding_stage'");
  if (rows[0].digest === schemaChecksum) {
    await assertSchemaVersion(db);
    console.log('Already current');
  } else {
    await assertSchemaStructure(db, { contract: columns.length ? schemaContract : previous });
    console.log(database, columns.length ? 'Resume ledger update' : 'Add nullable onboarding_stage and update ledger');
    if (action === 'apply') {
      if (!columns.length) await db.query(readFileSync(new URL(entry.path, mysqlRoot), 'utf8'));
      await assertSchemaStructure(db);
      await db.execute('UPDATE schema_migrations SET checksum=UNHEX(?), applied_at=CURRENT_TIMESTAMP WHERE version=? AND checksum=UNHEX(?)',
        [schemaChecksum, schemaVersion, baseline]);
      await assertSchemaVersion(db);
      console.log('Verified');
    }
  }
} finally {
  await db.end();
}
