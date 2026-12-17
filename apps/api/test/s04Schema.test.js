import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { schemaContract, schemaVersion, schemaChecksum, legacySchemaContract, legacySchemaChecksum, s05SchemaContract, s06SchemaContract, checksumFor, schemaIssuesSql, assertSchemaStructure, assertSchemaVersion, isOfflineExecutionDev } from '../src/schemaContract.js';
const root = new URL('../../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g,'\n');
const sql = read('mysql/OVERDRIVE_V4.2_S13_全新資料庫初始化.sql');

test('S06 single generated installer includes S05 tables plus project members; no destructive SQL', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('scripts/database/build-overdrive-schema-sql.mjs', root)), '--check']);
  assert.equal(schemaContract.tables.length, 35);
  assert.equal(schemaContract.tables.reduce((n,t)=>n+t.columns.length,0), 243);
  assert.equal(new Set(schemaContract.tables.map(t=>t.name)).size, 35);
  assert.deepEqual([...sql.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map(m=>m[1]), schemaContract.tables.map(t=>t.name));
  assert.doesNotMatch(sql, /\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE|DELETE\s+FROM|CREATE\s+USER|GRANT\s+ALL)\b/i);
  assert.doesNotMatch(sql, /FOREIGN_KEY_CHECKS\s*=\s*0/i);
  assert.equal([...sql.matchAll(/INSERT INTO (\w+)/g)].length, 1);
  assert.match(sql, /INSERT INTO schema_migrations/);
  assert.match(sql, /existing unversioned schema/);
  assert.ok(sql.indexOf('schema structure mismatch') < sql.indexOf('INSERT INTO schema_migrations'));
  assert.ok(sql.includes(schemaChecksum));
});
test('S04 foreign keys reference already-created parent unique keys with matching SQL types and collations', () => {
  const seen = new Map();
  for (const table of schemaContract.tables) {
    for (const fk of table.foreignKeys) {
      const parent = fk.table === table.name ? table : seen.get(fk.table);
      assert.ok(parent, `${table.name}.${fk.name}: parent order`);
      assert.ok(parent.indexes.some(i=>i.unique && i.columns.join(',')===fk.refColumns.join(',')));
      for (let i=0;i<fk.columns.length;i++) {
        const a=table.columns.find(c=>c.name===fk.columns[i]), b=parent.columns.find(c=>c.name===fk.refColumns[i]);
        assert.deepEqual([a.type,a.collation],[b.type,b.collation]);
      }
    }
    seen.set(table.name,table);
  }
  assert.equal(seen.get('boards').columns.find(c=>c.name==='created_by_user_id').nullable,false);
  assert.equal(seen.get('boards').foreignKeys.some(f=>f.table==='projects'),true, 'S07 project FK');
  assert.equal(seen.get('workflows').columns.find(c=>c.name==='board_id').nullable,true, 'Preserve legacy workflow');
});
function fakeDb({issues=[], versions=[{version:schemaVersion,checksum:schemaChecksum}]}={}) {
  const queries=[];
  return {queries,async query(s){queries.push(s);if(s.startsWith("SELECT 'table:")) return [issues]; if(s==='SELECT version, LOWER(HEX(checksum)) AS checksum FROM schema_migrations')return [versions];throw Error('unexpected SQL');}};
}
test('S04 compatible schema starts with read-only validation and exact version/checksum',async()=>{
  const db=fakeDb();await assertSchemaVersion(db);assert.equal(db.queries.length,2);assert.ok(db.queries.every(s=>s.startsWith('SELECT')));
});
test('S04 missing table or column/index/FK/check fails before accepting version',async()=>{
  for(const issue of ['table:projects','columns:boards','index:user_accounts.uq_user_accounts_email','fk:workflows.fk_workflows_owner','check:orders.ck_orders_amount']) {
    const db=fakeDb({issues:[{issue}]});await assert.rejects(assertSchemaVersion(db),e=>e.message.includes(issue));assert.equal(db.queries.length,1);
  }
});
test('S04 rejects missing, future, altered or multiple ledger rows',async()=>{
  for(const versions of [[],[{version:'V4.2-S10',checksum:schemaChecksum}],[{version:schemaVersion,checksum:'bad'}],[{version:schemaVersion,checksum:schemaChecksum},{version:'future',checksum:'bad'}]]) await assert.rejects(assertSchemaVersion(fakeDb({versions})),/version\/checksum mismatch/);
});
test('S04 adoption omits only ledger and anonymous dev relaxes only explicit creator nullability',async()=>{
  const formal=schemaIssuesSql(), dev=schemaIssuesSql({anonymousDev:true});
  assert.ok(formal.includes("COLUMN_NAME='created_by_user_id' AND LOWER(COLUMN_TYPE)='char(36)' AND IS_NULLABLE='NO'"));
  assert.equal(dev,formal.replace("COLUMN_NAME='created_by_user_id' AND LOWER(COLUMN_TYPE)='char(36)' AND IS_NULLABLE='NO'","COLUMN_NAME='created_by_user_id' AND LOWER(COLUMN_TYPE)='char(36)' AND IS_NULLABLE='YES'"));
  const db=fakeDb();await assertSchemaStructure(db,{includeLedger:false});assert.doesNotMatch(db.queries[0],/schema_migrations/);
});
test('S04 only explicit loopback development may start offline execution; production cannot bypass',()=>{
  const env={NODE_ENV:'development',OVERDRIVE_LOCAL_EXECUTION_DEV:'1'};
  assert.ok(isOfflineExecutionDev(env,'127.0.0.1'));assert.equal(isOfflineExecutionDev(env,'0.0.0.0'),false);
  assert.equal(isOfflineExecutionDev({...env,NODE_ENV:'production'},'127.0.0.1'),false);
  assert.equal(isOfflineExecutionDev({...env,OVERDRIVE_ANONYMOUS_DEV:'1'},'127.0.0.1'),false);
  assert.equal(isOfflineExecutionDev({},'127.0.0.1'),false);
});
test('S04 runtime has no account schema DDL or verification backfill; administrator migration owns them',()=>{
  const server=read('apps/api/src/server.js'), execution=read('apps/api/src/executionServer.js'), migration=read('apps/api/scripts/legacyAccountSchemaS04.js');
  assert.doesNotMatch(server,/ALTER TABLE|CREATE TABLE IF NOT EXISTS|MIN\(consumed_at\)/i);
  assert.match(server,/await assertSchemaVersion\(pool/);assert.match(execution,/await assertSchemaVersion\(mysqlPool/);
  assert.match(migration,/MIN\(consumed_at\)/);assert.match(migration,/fk_workflows_owner/);
});

test('S04 existing tables retain all legacy declared columns and constraints',()=>{
  const legacy = ['mysql/建立資料庫.sql','mysql/建立註冊帳號資料表.sql','mysql/建立金流訂單資料表.sql',...['001_board_persistence','002_anonymous_sessions','003_board_guest_access','004_team_project_access','005_board_team_permissions','006_board_team_guest_invitations'].map(n=>`mysql/migrations/${n}.sql`),'apps/api/scripts/legacyAccountSchemaS04.js'].map(read).join('\n');
  const norm=s=>s.replace(/\s+/g,'').toLowerCase();
  for(const table of legacySchemaContract.tables.filter(t=>t.name!=='schema_migrations')) {
    const raw=new RegExp(`CREATE TABLE IF NOT EXISTS ${table.name}\\s*\\(([\\s\\S]*?)\\n\\s*\\)\\s*([^;\u0060]*?)(?:;|\u0060)`,'i').exec(legacy);
    assert.ok(raw,table.name);
    const body=table.name==='workflows'?legacy:raw[1];
    for(const col of table.columns) assert.ok(norm(body).includes(norm(`${col.name} ${col.definition}`)),`${table.name}.${col.name}`);
    const lines=table.ddl.split('\n').map(l=>l.trim().replace(/,$/,''));
    for(const l of lines.filter(l=>/^(?:PRIMARY KEY|UNIQUE KEY|KEY|CONSTRAINT)\b/.test(l))) assert.ok(norm(body).includes(norm(l)),`${table.name}: ${l}`);
  }
});

test('S04 migration refuses mutation without explicit target and backup confirmation before connecting',()=>{
  const script=fileURLToPath(new URL('apps/api/scripts/migrateS04.js',root));
  const env={...process.env,MYSQL_DATABASE:'overdrive_s04_upgrade_test'};
  assert.throws(()=>execFileSync(process.execPath,[script,'--database=wrong','--apply'],{env,stdio:'pipe'}),e=>String(e.stderr).includes('must match MYSQL_DATABASE'));
  assert.throws(()=>execFileSync(process.execPath,[script,'--database=overdrive_s04_upgrade_test','--apply'],{env,stdio:'pipe'}),e=>String(e.stderr).includes('--backup-confirmed'));
});
test('S04 real process startup rejects incompatible mock DB metadata for Main and Execution',()=>{
  const preload=new URL('apps/worker/test/support/s04-schema-fixture.mjs',root).href;
  const env={...process.env,NODE_ENV:'production',ECPAY_ENABLED:'false',OVERDRIVE_ANONYMOUS_DEV:'0',OVERDRIVE_LOCAL_EXECUTION_DEV:'0',S04_FIXTURE_SCHEMA_MISSING:'1',PORT:'0',API_PORT:'0',API_BIND_HOST:'127.0.0.1',EXECUTION_BIND_HOST:'127.0.0.1'};
  for(const name of ['server.js','executionServer.js']) {
    const file=fileURLToPath(new URL(`apps/api/src/${name}`,root));
    assert.throws(()=>execFileSync(process.execPath,['--import',preload,file],{env,stdio:'pipe',timeout:5000}),e=>String(e.stderr).includes('V4.2-S13 schema mismatch: table:projects'),name);
  }
});

test('S05 retains the S04 ledger when upgrading, but rejects old-only or tampered history',async()=>{
 const current={version:schemaVersion,checksum:schemaChecksum}, old={version:legacySchemaContract.version,checksum:legacySchemaChecksum};
 await assertSchemaVersion(fakeDb({versions:[old,current]}));
 await assert.rejects(assertSchemaVersion(fakeDb({versions:[old]})),/version\/checksum mismatch/);
 await assert.rejects(assertSchemaVersion(fakeDb({versions:[{...old,checksum:'bad'},current]})),/version\/checksum mismatch/);
});

test('S06 accepts historical S04/S05 ledger with exact checksums, rejects S05-only or altered checksum',async()=>{const current={version:schemaVersion,checksum:schemaChecksum}, prior={version:s05SchemaContract.version,checksum:checksumFor(s05SchemaContract)}, old={version:legacySchemaContract.version,checksum:legacySchemaChecksum};await assertSchemaVersion(fakeDb({versions:[old,prior,current]}));await assert.rejects(assertSchemaVersion(fakeDb({versions:[old,prior]})),/version\/checksum mismatch/);await assert.rejects(assertSchemaVersion(fakeDb({versions:[{...prior,checksum:'bad'},current]})),/version\/checksum mismatch/);});

test("S07 ledger preserves historical S06 checksum",async()=>{const prior={version:s06SchemaContract.version,checksum:checksumFor(s06SchemaContract)},current={version:schemaVersion,checksum:schemaChecksum};await assertSchemaVersion(fakeDb({versions:[prior,current]}));await assert.rejects(assertSchemaVersion(fakeDb({versions:[prior]})),/version\/checksum mismatch/);});
