import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Shared installer/runtime contract. All names/DDL are trusted, checked-in constants.
export const legacySchemaContract = JSON.parse(readFileSync(new URL('../../../mysql/internal/schema/s04-contract.json', import.meta.url), 'utf8'));
export const s05SchemaContract = JSON.parse(readFileSync(new URL('../../../mysql/internal/schema/s05-contract.json', import.meta.url), 'utf8'));
export const s06SchemaContract = JSON.parse(readFileSync(new URL('../../../mysql/internal/schema/s06-contract.json', import.meta.url), 'utf8'));
export const s07SchemaContract = JSON.parse(readFileSync(new URL('../../../mysql/internal/schema/s07-contract.json', import.meta.url), 'utf8'));
export const s08SchemaContract = JSON.parse(readFileSync(new URL('../../../mysql/internal/schema/s08-contract.json', import.meta.url), 'utf8'));
export const s09SchemaContract = JSON.parse(readFileSync(new URL('../../../mysql/internal/schema/s09-contract.json', import.meta.url), 'utf8'));
const boardTables = JSON.parse(readFileSync(new URL('../../../mysql/internal/schema/s13-board-contract.json', import.meta.url), 'utf8'));
export const schemaContract = {version: 'V4.2-S13', tables: [...s09SchemaContract.tables, ...boardTables]};
export const checksumFor = contract => createHash('sha256').update(JSON.stringify({ version: contract.version, tables: contract.tables.map(({ source, ...table }) => table) }), 'utf8').digest('hex');
export const legacySchemaChecksum = checksumFor(legacySchemaContract);
export const schemaVersion = schemaContract.version;
export const schemaChecksum = checksumFor(schemaContract);
const q = value => `'${String(value).replaceAll("'", "''")}'`;
const utf8Literal = value => "CONVERT(UNHEX('" + Buffer.from(value, 'utf8').toString('hex') + "') USING utf8mb4)";
const normTime = expr => `LOWER(REPLACE(${expr}, '()', ''))`;
const normCheck = expr => `LOWER(REPLACE(REPLACE(REPLACE(REPLACE(${expr}, '\x60', ''), ' ', ''), '(', ''), ')', ''))`;
const action = expr => `CASE WHEN ${expr} = 'NO ACTION' THEN 'RESTRICT' ELSE ${expr} END`;

/** Read-only metadata queries shared by installer, upgrade and both APIs. */
export function schemaIssuesSql({ includeLedger = true, anonymousDev = false, contract = schemaContract } = {}) {
  const checks = [];
  const add = (label, predicate) => checks.push(`SELECT ${q(label)} AS issue WHERE ${predicate}`);
  for (const t of contract.tables.filter(t => includeLedger || t.name !== 'schema_migrations')) {
    const table = q(t.name);
    add(`table:${t.name}`, `NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=${table} AND TABLE_TYPE='BASE TABLE' AND ENGINE='InnoDB' AND TABLE_COLLATION=${q(t.collation)})`);
    const fields = t.columns.map(c => {
      const nullable = anonymousDev && t.name === 'boards' && c.name === 'created_by_user_id' ? 'YES' : c.nullable ? 'YES' : 'NO';
      const defaultCheck = c.default === null ? 'COLUMN_DEFAULT IS NULL' : /^CURRENT_TIMESTAMP/i.test(c.default) ? `${normTime('COLUMN_DEFAULT')}=${q(c.default.toLowerCase())}` : `BINARY COLUMN_DEFAULT=BINARY ${q(c.default)}`;
      // MySQL 8.4 reports DEFAULT_GENERATED on temporal defaults; it is not a schema difference.
      const extra = `TRIM(REPLACE(${normTime('EXTRA')}, 'default_generated', ''))`;
      return `(COLUMN_NAME=${q(c.name)} AND LOWER(COLUMN_TYPE)=${q(c.type)} AND IS_NULLABLE=${q(nullable)} AND ${c.collation ? `COLLATION_NAME=${q(c.collation)}` : 'COLLATION_NAME IS NULL'} AND ${defaultCheck} AND ${extra}=${q(c.extra)})`;
    });
    add(`columns:${t.name}`, `(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=${table} AND (${fields.join(' OR ')}))<>${t.columns.length}`);
    for (const i of t.indexes) {
      add(`index:${t.name}.${i.name}`, `NOT EXISTS (SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=${table} AND INDEX_NAME=${q(i.name)} GROUP BY INDEX_NAME HAVING COUNT(*)=${i.columns.length} AND MIN(NON_UNIQUE)=${i.unique ? 0 : 1} AND MAX(NON_UNIQUE)=${i.unique ? 0 : 1} AND SUM(SUB_PART IS NOT NULL)=0 AND MIN(INDEX_TYPE)='BTREE' AND MIN(IS_VISIBLE)='YES' AND GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX SEPARATOR ',')=${q(i.columns.join(','))})`);
    }
    for (const f of t.foreignKeys) {
      add(`fk:${t.name}.${f.name}`, `NOT EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS r JOIN information_schema.KEY_COLUMN_USAGE k ON k.CONSTRAINT_SCHEMA=r.CONSTRAINT_SCHEMA AND k.TABLE_NAME=r.TABLE_NAME AND k.CONSTRAINT_NAME=r.CONSTRAINT_NAME WHERE r.CONSTRAINT_SCHEMA=DATABASE() AND r.TABLE_NAME=${table} AND r.CONSTRAINT_NAME=${q(f.name)} AND r.REFERENCED_TABLE_NAME=${q(f.table)} AND k.REFERENCED_TABLE_SCHEMA=DATABASE() AND ${action('r.DELETE_RULE')}=${q(f.delete)} AND ${action('r.UPDATE_RULE')}='RESTRICT' GROUP BY r.CONSTRAINT_NAME HAVING COUNT(*)=${f.columns.length} AND GROUP_CONCAT(k.COLUMN_NAME ORDER BY k.ORDINAL_POSITION SEPARATOR ',')=${q(f.columns.join(','))} AND GROUP_CONCAT(k.REFERENCED_COLUMN_NAME ORDER BY k.ORDINAL_POSITION SEPARATOR ',')=${q(f.refColumns.join(','))})`);
    }
    for (const c of t.checks) {
      add(`check:${t.name}.${c.name}`, `NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME WHERE t.CONSTRAINT_SCHEMA=DATABASE() AND t.TABLE_NAME=${table} AND t.CONSTRAINT_NAME=${q(c.name)} AND t.CONSTRAINT_TYPE='CHECK' AND t.ENFORCED='YES' AND ${normCheck('c.CHECK_CLAUSE')}=${utf8Literal(c.expression.toLowerCase().replace(/[()\s`]/g, ''))})`);
    }
  }
  return checks.join('\nUNION ALL\n');
}

export async function assertSchemaStructure(db, options = {}) {
  const [issues] = await db.query(schemaIssuesSql(options));
  if (issues.length) throw new Error(`${(options.contract ?? schemaContract).version} schema mismatch: ${issues.map(x => x.issue).join(', ')}. Use the documented migration; startup never changes the schema.`);
}

export async function assertSchemaVersion(db, options = {}) {
  await assertSchemaStructure(db, options);
  const [rows] = await db.query('SELECT version, LOWER(HEX(checksum)) AS checksum FROM schema_migrations');
  const contract = options.contract ?? schemaContract;
  const allowed = new Map([[contract.version, checksumFor(contract)]]);
  for (const prior of [legacySchemaContract, s05SchemaContract, s06SchemaContract, s07SchemaContract, s08SchemaContract, s09SchemaContract]) {
    if (prior.version < contract.version) allowed.set(prior.version, checksumFor(prior));
  }
  if (!rows.some(r => r.version === contract.version && r.checksum === checksumFor(contract)) || rows.some(r => allowed.get(r.version) !== r.checksum) || new Set(rows.map(r=>r.version)).size !== rows.length) {
    throw new Error(`${contract.version} schema version/checksum mismatch. Use the documented migration.`);
  }
}

// Only offline loopback execution tooling may start without MySQL. Formal Board routes still check the schema.
export function isOfflineExecutionDev(env, host) {
  return env.NODE_ENV === 'development' && env.OVERDRIVE_LOCAL_EXECUTION_DEV === '1' && env.OVERDRIVE_ANONYMOUS_DEV !== '1' && ['127.0.0.1', '::1', 'localhost'].includes(host);
}
