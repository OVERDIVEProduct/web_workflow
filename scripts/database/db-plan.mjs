import {
  schemaContract, s09SchemaContract, legacySchemaContract, s05SchemaContract, s06SchemaContract,
  s07SchemaContract, s08SchemaContract, schemaVersion, schemaChecksum, checksumFor, schemaIssuesSql, assertSchemaVersion,
} from '../../apps/api/src/schemaContract.js';
import {digest} from './migration-manifest.mjs';

export const priorContracts = [legacySchemaContract, s05SchemaContract, s06SchemaContract, s07SchemaContract, s08SchemaContract, s09SchemaContract];
const extension = schemaContract.tables.slice(s09SchemaContract.tables.length);
const allowedLedger = new Map([...priorContracts, schemaContract].map(contract => [contract.version, checksumFor(contract)]));
export const ident = name => '\x60' + name.replaceAll('\x60', '\x60\x60') + '\x60';
const subset = tables => ({version:schemaVersion, tables});
const ledgerTable = schemaContract.tables.find(t => t.name === 'schema_migrations');
const repairTable = schemaContract.tables.find(t => t.name === 'projects');
const repairColumn = repairTable.columns.find(c => c.name === 'description');
const repairDdl = 'ALTER TABLE projects ADD COLUMN description ' + repairColumn.definition + ' AFTER name';

async function rows(db, sql, params = []) { return (await db.query(sql, params))[0]; }

export async function describe(db, target) {
  const [server] = await rows(db, 'SELECT @@server_uuid AS uuid, @@port AS port, VERSION() AS mysql');
  if (!/^8\.4\./.test(server.mysql)) throw Error('MySQL 8.4 is required.');
  const [database] = await rows(db, 'SELECT DEFAULT_CHARACTER_SET_NAME AS charset, DEFAULT_COLLATION_NAME AS collation FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?', [target]);
  if (!database) return {server, target, exists:false, tables:[], ledger:[], metadata:[], routines:[]};
  await db.query('USE ' + ident(target));
  const tables = await rows(db, 'SELECT TABLE_NAME AS name, TABLE_TYPE AS type, ENGINE AS engine, TABLE_COLLATION AS collation FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME');
  const metadata = await rows(db, 'SELECT TABLE_NAME AS tableName, COLUMN_NAME AS name, COLUMN_TYPE AS type, COLLATION_NAME AS collation, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS defaultValue, EXTRA AS extra, GENERATION_EXPRESSION AS expression FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION');
  const routines = await rows(db, "SELECT ROUTINE_NAME AS name FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=DATABASE() ORDER BY ROUTINE_NAME");
  const triggers = await rows(db, "SELECT TRIGGER_NAME AS name, EVENT_OBJECT_TABLE AS tableName, ACTION_STATEMENT AS definition FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY TRIGGER_NAME");
  const definitions = [];
  for (const t of tables) {
    if (t.type === 'BASE TABLE') {
      const [r] = await rows(db, 'SHOW CREATE TABLE ' + ident(t.name));
      definitions.push(r['Create Table'].replace(/\bAUTO_INCREMENT=\d+\b/gi, 'AUTO_INCREMENT=N'));
    }
  }
  const ledger = tables.some(t => t.name === 'schema_migrations' && t.type === 'BASE TABLE')
    && ['version','checksum','applied_at'].every(name => metadata.some(c => c.tableName === 'schema_migrations' && c.name === name))
    ? await rows(db, 'SELECT version, LOWER(HEX(checksum)) AS checksum FROM schema_migrations ORDER BY version') : [];
  return {server, target, exists:true, database, tables, metadata, ledger, definitions, routines, triggers};
}

const issues = async (db, contract) => (await rows(db, schemaIssuesSql({contract}))).map(row => row.issue);
const targetIdentity = state => ({uuid:state.server.uuid, port:Number(state.server.port), database:state.target});
export {targetIdentity};

export async function planSchema(db, target, journal = null) {
  const state = await describe(db, target);
  const identity = targetIdentity(state);
  const result = (mode, details = {}) => {
    const plan = {mode, identity, schemaVersion, schemaChecksum, fingerprint:digest(JSON.stringify(state)), ...details};
    return {...plan, id:digest(JSON.stringify(plan))};
  };
  const blocked = (reason, differences = []) => result('blocked', {reason, differences});
  const resumable = journal?.kind === 'fresh-initialization' && journal.schemaChecksum === schemaChecksum
    && JSON.stringify(journal.identity) === JSON.stringify(identity);
  if (!state.exists || (!state.tables.length && !state.routines.length && !state.triggers.length)) {
    return result(resumable ? 'resume-init' : 'init');
  }
  if (state.routines.some(r => /^overdrive_s13_(?:initialize|upgrade)_schema_v1$/i.test(r.name))) {
    return blocked('A manual SQL installer routine remains. Inspect its failed execution and follow the recovery guide.');
  }
  const tableNames = new Set(state.tables.map(t => t.name));
  const ledgerEntries = state.ledger;
  if (ledgerEntries.some(r => allowedLedger.get(r.version) !== r.checksum) || new Set(ledgerEntries.map(r=>r.version)).size !== ledgerEntries.length) {
    return blocked('Unknown or invalid schema_migrations ledger.', ledgerEntries.map(r => r.version));
  }
  const ledgerVersion = ledgerEntries.at(-1)?.version;

  if (resumable && !ledgerEntries.length &&
      !state.routines.length && !state.triggers.length &&
      state.tables.every(t => t.type === 'BASE TABLE' && schemaContract.tables.some(c => c.name === t.name))) {
    const differences = await issues(db, subset(schemaContract.tables.filter(t => tableNames.has(t.name))));
    if (differences.length) return blocked('Interrupted initialization contains incompatible definitions.', differences);
    for (const table of state.tables) {
      if ((await rows(db, 'SELECT 1 AS present FROM ' + ident(table.name) + ' LIMIT 1')).length) {
        return blocked('Interrupted initialization contains data. Restore or review instead of resuming.');
      }
    }
    return result('resume-init');
  }

  if (ledgerVersion === schemaVersion) {
    const differences = await issues(db, schemaContract);
    if (!differences.length) return result('verify');
    // The only automated column repair restores a documented nullable project description.
    // Never invent an owner, member, comment body, or any required application data.
    if (differences.length === 1 && differences[0] === 'columns:' + repairTable.name
        && !state.metadata.some(c => c.tableName === repairTable.name && c.name === repairColumn.name)
        && state.metadata.filter(c => c.tableName === repairTable.name).length === repairTable.columns.length - 1
        && !state.triggers.some(t => t.tableName === repairTable.name)) {
      const partial = {...repairTable, columns:repairTable.columns.filter(c => c.name !== repairColumn.name)};
      if (!(await issues(db, subset([partial]))).length) return result('repair-optional-column', {differences});
    }
    return blocked('Recorded S13 structure differs. Missing recorded tables may mean lost data; investigate or restore.', differences);
  }

  const baseline = s09SchemaContract.tables.filter(t => t.name !== 'schema_migrations');
  const hasLedger = tableNames.has('schema_migrations');
  const s09Diff = await issues(db, subset(hasLedger ? s09SchemaContract.tables : baseline));
  const existingExtension = extension.filter(t => tableNames.has(t.name));
  const extensionDiff = existingExtension.length ? await issues(db, subset(existingExtension)) : [];
  if (ledgerVersion === s09SchemaContract.version && !s09Diff.length && !extensionDiff.length) {
    return result('update-s09', {create:extension.filter(t => !tableNames.has(t.name)).map(t => t.name)});
  }
  if (!hasLedger && !s09Diff.length && !extensionDiff.length && !state.routines.length && !state.triggers.length
      && state.tables.every(t => t.type === 'BASE TABLE' && [...baseline, ...extension].some(c => c.name === t.name
        && c.columns.length === state.metadata.filter(column => column.tableName === t.name).length))) {
    return result('adopt-s09', {warning:'Exact unversioned S09 structure; confirm its known provenance. No identity mapping is inferred.'});
  }
  for (const contract of priorContracts.slice(0,-1).reverse()) {
    if (ledgerVersion && ledgerVersion !== contract.version) continue;
    if (!ledgerVersion && hasLedger) continue;
    const business = contract.tables.filter(t => hasLedger || t.name !== 'schema_migrations');
    if (business.some(t => !tableNames.has(t.name))) continue;
    if (!(await issues(db, subset(business))).length) {
      return blocked('Recognized older schema: use its staged historical runner, with reviewed mappings where required.', [contract.version]);
    }
  }
  return blocked('Unknown or incompatible structure. Inspect these differences; no data was changed.', [...s09Diff, ...extensionDiff]);
}

export async function applySchema(db, plan) {
  if (plan.mode === 'init' || plan.mode === 'resume-init') {
    await db.query('CREATE DATABASE IF NOT EXISTS ' + ident(plan.identity.database) + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    await db.query('USE ' + ident(plan.identity.database));
    for (const t of schemaContract.tables) await db.query(t.ddl);
  } else if (plan.mode === 'repair-optional-column') {
    await db.query(repairDdl);
  } else if (plan.mode === 'update-s09' || plan.mode === 'adopt-s09') {
    if (plan.mode === 'adopt-s09') {
      await db.query(ledgerTable.ddl);
      await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES (?,UNHEX(?),CURRENT_TIMESTAMP(3))',
        [s09SchemaContract.version, checksumFor(s09SchemaContract)]);
    }
    for (const t of extension) await db.query(t.ddl);
  } else throw Error('Plan cannot be applied: ' + plan.mode);
  const differences = await issues(db,schemaContract);
  if (differences.length) throw Error('Postflight structure mismatch: ' + differences.join(', '));
  await db.execute('INSERT INTO schema_migrations(version,checksum,applied_at) SELECT ?,UNHEX(?),CURRENT_TIMESTAMP(3) WHERE NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version=?)',
    [schemaVersion, schemaChecksum, schemaVersion]);
  await assertSchemaVersion(db);
  await assertForeignKeyData(db);
}

export async function assertForeignKeyData(db) {
  const [tables] = await db.query("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'");
  const present = new Set(tables.map(t => t.name));
  const violations = [];
  for (const t of schemaContract.tables.filter(t => present.has(t.name))) {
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
