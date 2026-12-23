import {schemaContract, schemaVersion, schemaChecksum, schemaIssuesSql, assertSchemaVersion} from '../../apps/api/src/schemaContract.js';
import {digest} from './migration-manifest.mjs';

export const ident = name => '\x60' + name.replaceAll('\x60', '\x60\x60') + '\x60';
async function rows(db, sql, params = []) { return (await db.query(sql, params))[0]; }

export async function describe(db, target) {
  const [server] = await rows(db, 'SELECT @@server_uuid AS uuid, @@port AS port, VERSION() AS mysql');
  if (!/^8\.4\./.test(server.mysql)) throw Error('MySQL 8.4 is required.');
  const [database] = await rows(db, 'SELECT DEFAULT_CHARACTER_SET_NAME AS charset, DEFAULT_COLLATION_NAME AS collation FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?', [target]);
  if (!database) return {server, target, exists:false, tables:[], metadata:[], definitions:[], ledger:[], routines:[], triggers:[]};
  await db.query('USE ' + ident(target));
  const tables = await rows(db, 'SELECT TABLE_NAME AS name, TABLE_TYPE AS type FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME');
  const metadata = await rows(db, 'SELECT TABLE_NAME AS tableName,COLUMN_NAME AS name,COLUMN_TYPE AS type,COLLATION_NAME AS collation,IS_NULLABLE AS nullable,COLUMN_DEFAULT AS defaultValue,EXTRA AS extra,GENERATION_EXPRESSION AS expression FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME,ORDINAL_POSITION');
  const definitions = [];
  for (const table of tables) if (table.type === 'BASE TABLE') {
    const [row] = await rows(db, 'SHOW CREATE TABLE ' + ident(table.name));
    definitions.push(row['Create Table'].replace(/\bAUTO_INCREMENT=\d+\b/gi, 'AUTO_INCREMENT=N'));
  }
  const routines = await rows(db, 'SELECT ROUTINE_NAME AS name FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=DATABASE()');
  const triggers = await rows(db, 'SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()');
  const ledger = tables.some(t => t.name === 'schema_migrations' && t.type === 'BASE TABLE')
    && ['version','checksum','applied_at'].every(name => metadata.some(c => c.tableName === 'schema_migrations' && c.name === name))
    ? await rows(db, 'SELECT version, LOWER(HEX(checksum)) AS checksum FROM schema_migrations ORDER BY version') : [];
  return {server, target, exists:true, database, tables, metadata, definitions, routines, triggers, ledger};
}

export const targetIdentity = state => ({uuid:state.server.uuid, port:Number(state.server.port), database:state.target});

export async function planSchema(db, target, journal = null) {
  const state = await describe(db, target);
  const identity = targetIdentity(state);
  const result = (mode, details = {}) => {
    const plan = {mode, identity, schemaVersion, schemaChecksum, fingerprint:digest(JSON.stringify(state)), ...details};
    return {...plan, id:digest(JSON.stringify(plan))};
  };
  const blocked = (reason, differences = []) => result('blocked', {reason, differences});
  if (!state.exists || (!state.tables.length && !state.routines.length && !state.triggers.length)) return result('init');
  if (journal?.kind === 'fresh-initialization' && journal.schemaChecksum === schemaChecksum
      && JSON.stringify(journal.identity) === JSON.stringify(identity)
      && !state.ledger.length && !state.routines.length && !state.triggers.length
      && state.tables.every(t => t.type === 'BASE TABLE' && schemaContract.tables.some(c => c.name === t.name))) {
    const partial = {version:schemaVersion, tables:schemaContract.tables.filter(t => state.tables.some(s => s.name === t.name))};
    const differences = (await rows(db, schemaIssuesSql({contract:partial}))).map(r => r.issue);
    if (differences.length) return blocked('Interrupted initialization differs from S14.', differences);
    for (const table of state.tables) {
      if ((await rows(db, 'SELECT 1 FROM ' + ident(table.name) + ' LIMIT 1')).length) return blocked('Interrupted initialization contains data.');
    }
    return result('resume-init');
  }
  if (state.tables.length === schemaContract.tables.length && !state.routines.length && !state.triggers.length
      && state.ledger.length === 1 && state.ledger[0].version === schemaVersion && state.ledger[0].checksum === schemaChecksum) {
    const differences = (await rows(db, schemaIssuesSql())).map(r => r.issue);
    return differences.length ? blocked('Recorded S14 structure differs.', differences) : result('verify');
  }
  return blocked('S14 is fresh-only. Existing databases require independent review; no schema or data was changed.');
}

export async function applySchema(db, plan) {
  if (plan.mode !== 'init' && plan.mode !== 'resume-init') throw Error('S14 can only initialize an empty database.');
  await db.query('CREATE DATABASE IF NOT EXISTS ' + ident(plan.identity.database) + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
  await db.query('USE ' + ident(plan.identity.database));
  for (const table of schemaContract.tables) {
    if (plan.mode === 'resume-init' && (await rows(db, 'SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?', [table.name])).length) continue;
    await db.query(table.ddl);
  }
  const differences = (await rows(db, schemaIssuesSql())).map(r => r.issue);
  if (differences.length) throw Error('Postflight structure mismatch: ' + differences.join(', '));
  await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))', [schemaVersion, schemaChecksum]);
  await assertSchemaVersion(db);
  await assertForeignKeyData(db);
}

export async function assertForeignKeyData(db, contract = schemaContract) {
  const [tables] = await db.query("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'");
  const present = new Set(tables.map(t => t.name));
  const violations = [];
  for (const t of contract.tables.filter(t => present.has(t.name))) {
    for (const fk of t.foreignKeys.filter(f => present.has(f.table))) {
      const assigned = fk.columns.map(column => 'child.' + ident(column) + ' IS NOT NULL').join(' AND ');
      const joined = fk.columns.map((column,i) => 'parent.' + ident(fk.refColumns[i]) + '=child.' + ident(column)).join(' AND ');
      const sql = 'SELECT 1 FROM ' + ident(t.name) + ' child WHERE ' + assigned
        + ' AND NOT EXISTS (SELECT 1 FROM ' + ident(fk.table) + ' parent WHERE ' + joined + ') LIMIT 1';
      if ((await rows(db,sql)).length) violations.push(t.name + '.' + fk.name);
    }
  }
  if (violations.length) throw Error('Existing foreign-key data is incompatible: ' + violations.join(', '));
}
