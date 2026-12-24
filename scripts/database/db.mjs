import {readFileSync, writeFileSync, realpathSync, existsSync} from 'node:fs';
import {resolve, relative, sep, dirname, basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import mysql from 'mysql2/promise';
import {createMysqlPoolOptions} from '../../apps/api/src/mysqlConfig.js';
import {assertSchemaVersion, schemaChecksum} from '../../apps/api/src/schemaContract.js';
import {verifyMigrationManifest, verifyErd, digest} from './migration-manifest.mjs';
import {planSchema, describe, targetIdentity, applySchema, assertForeignKeyData, ident} from './db-plan.mjs';
import {localCommand, safeError} from './local-migration.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const [operation,...args] = process.argv.slice(2);
// Only the unparameterized update enters the interactive local workflow.
// Keep --target and all explicit legacy flags on the isolated database CLI.
const localUpdate = operation === 'update' && (args.length === 0 || (args.length === 1 && args[0] === '--help'));
const flags = new Map();
const values = new Set(['target','confirm','apply','output','backup','restore','journal']);
for (const arg of localUpdate ? [] : args) {
  const match = /^--([a-z-]+)(?:=(.+))?$/.exec(arg);
  if (!match || flags.has(match[1]) || (values.has(match[1]) ? !match[2] : match[1] !== 'writers-stopped' || match[2])) {
    throw Error('Invalid or duplicate argument: ' + arg);
  }
  flags.set(match[1],match[2] ?? true);
}
const take = flag => flags.get(flag);
const localName = name => typeof name === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(name);
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const readJson = file => JSON.parse(readFileSync(file,'utf8'));
const writeJson = (file,data) => writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});
const backupHash = path => digest(readFileSync(path));
const rowDigest = bytes => digest(bytes.toString('utf8').split(/\r?\n/).filter(line => line.startsWith('INSERT INTO ')).join('\n'));

function externalFile(name) {
  if (!name) throw Error('An explicit file path outside the checkout is required.');
  const target = resolve(name);
  const path = existsSync(target) ? realpathSync(target) : resolve(realpathSync(dirname(target)), basename(target));
  const check = relative(realpathSync(repo), path);
  if (!check || (check !== '..' && !check.startsWith('..'+sep) && !/^[A-Za-z]:/.test(check))) {
    throw Error('Backup, proof and journal files must be outside the checkout.');
  }
  return path;
}
function checkArtifacts() {
  verifyMigrationManifest();
  verifyErd();
  const child = spawnSync(process.execPath,[fileURLToPath(new URL('./generate.mjs',import.meta.url)),'--check'],{stdio:'inherit'});
  if (child.status !== 0) throw Error('Database artifact consistency check failed.');
}
function dump(options, database, dataOnly = false) {
  const executable = process.env.OVERDRIVE_MYSQLDUMP ?? 'mysqldump';
  const args = ['--no-defaults','--protocol=TCP','--host='+options.host,'--port='+options.port,'--user='+options.user,
    '--default-character-set=utf8mb4','--single-transaction','--hex-blob','--order-by-primary','--skip-comments',
    '--skip-dump-date','--no-tablespaces','--set-gtid-purged=OFF'];
  if (options.ssl) args.push('--ssl-mode=VERIFY_CA','--ssl-ca='+process.env.MYSQL_SSL_CA_FILE);
  else args.push('--ssl-mode=REQUIRED');
  args.push(...(dataOnly ? ['--no-create-info','--skip-triggers','--skip-extended-insert'] : ['--routines','--triggers','--events','--skip-extended-insert']),database);
  const result = spawnSync(executable,args,{env:{...process.env,MYSQL_PWD:options.password},maxBuffer:256*1024*1024,timeout:120000,windowsHide:true});
  if (result.status !== 0 || !result.stdout?.length) {
    const reason = result.error?.code ?? ('exit '+result.status);
    throw Error('MySQL backup/readback failed ('+reason+'). No verified backup was recorded.');
  }
  return result.stdout;
}
function schemaFingerprint(state) {
  return digest(JSON.stringify({
    tables:state.tables, metadata:state.metadata, ledger:state.ledger, routines:state.routines, triggers:state.triggers,
    definitions:state.definitions.map(definition => definition.split('\n').map(line =>
      line.startsWith('  ') && line.charCodeAt(2) === 96
        ? line.replace(/ CHARACTER SET [a-z0-9_]+(?= COLLATE [a-z0-9_]+)/i,'') : line).join('\n')),
  }));
}

async function main() {
  if (localUpdate) return localCommand(['migrate',...args]);
  if (!['setup','init','update','check','verify','backup'].includes(operation)) throw Error('Unknown database operation.');
  if (operation === 'check' && !take('target')) return checkArtifacts();
  verifyMigrationManifest();
  const target = take('target');
  if (!localName(target) || target !== process.env.MYSQL_DATABASE) throw Error('--target must explicitly match MYSQL_DATABASE.');
  if (['mysql','sys','information_schema','performance_schema'].includes(target)) throw Error('System database is forbidden.');
  const options = createMysqlPoolOptions();
  if (options.host !== '127.0.0.1' || options.port === 3306 || options.port < 1024 || options.port > 65535 || !Number.isInteger(options.port)) {
    throw Error('Use a dedicated loopback MySQL 8.4 port other than 3306.');
  }
  const db = await mysql.createConnection({...options,database:undefined,multipleStatements:false});
  let locked = false;
  try {
    const writeAction = Boolean(take('apply'));
    if (operation === 'backup' || (operation === 'verify' && take('backup')) || writeAction) {
      const [[l]] = await db.query("SELECT GET_LOCK('overdrive:schema', 0) AS locked");
      if (l.locked !== 1) throw Error('Database maintenance lock is held by another session.');
      locked = true;
    }
    await db.query('SET SESSION FOREIGN_KEY_CHECKS=1');
    const journalPath = take('journal') ? externalFile(take('journal')) : null;
    const journal = journalPath && existsSync(journalPath) ? readJson(journalPath) : null;
    const plan = await planSchema(db,target,journal);
    if (operation === 'check') {
      if (writeAction) throw Error('db:check does not accept --apply.');
      console.log(JSON.stringify(plan,null,2));
      if (plan.mode === 'blocked') process.exitCode = 2;
      return;
    }
    if (operation === 'backup') {
      if (take('confirm') !== target || !take('writers-stopped')) throw Error('Backup requires --confirm=<database> and --writers-stopped.');
      const path = externalFile(take('output'));
      if ([path,path+'.receipt.json',path+'.verified.json'].some(existsSync)) throw Error('Choose an unused backup path.');
      const state = await describe(db,target);
      if (!state.exists) throw Error('Target database does not exist.');
      const bytes = dump(options,target);
      const rows = rowDigest(dump(options,target,true));
      const receipt = {identity:targetIdentity(state), schema:schemaFingerprint(state), rows, backupSha256:digest(bytes)};
      writeFileSync(path,bytes,{flag:'wx',mode:0o600});
      writeJson(path+'.receipt.json',receipt);
      console.log(JSON.stringify(receipt,null,2));
      return;
    }
    if (operation === 'verify') {
      if (!take('backup')) {
        await db.query('USE '+ident(target));
        await assertSchemaVersion(db);
        await assertForeignKeyData(db);
        console.log('Verified ' + plan.schemaVersion + ' at ' + target);
        return;
      }
      const path = externalFile(take('backup'));
      const restore = take('restore');
      if (!localName(restore) || restore === target || !restore.startsWith('overdrive_restore_')) {
        throw Error('Use a different existing overdrive_restore_* schema for the restored copy.');
      }
      const receipt = readJson(path+'.receipt.json');
      if (!same(receipt.identity,plan.identity) || receipt.backupSha256 !== backupHash(path)) throw Error('Backup target or checksum mismatch.');
      const restored = await describe(db,restore);
      if (!restored.exists || schemaFingerprint(restored) !== receipt.schema || rowDigest(dump(options,restore,true)) !== receipt.rows) {
        throw Error('Restored schema or data does not match the backup receipt.');
      }
      writeJson(path+'.verified.json',{...receipt,restore});
      console.log('Verified restore: '+restore);
      return;
    }
    console.log(JSON.stringify(plan,null,2));
    if (plan.mode === 'verify') {
      await assertSchemaVersion(db);
      await assertForeignKeyData(db);
      return;
    }
    if (plan.mode === 'blocked') {
      process.exitCode = 2;
      return;
    }
    if (operation === 'init' && !['init','resume-init'].includes(plan.mode)
        || operation === 'update' && ['init','resume-init'].includes(plan.mode)) {
      throw Error('Plan belongs to a different database operation; use db:setup or the corresponding command.');
    }
    if (!writeAction) return;
    if (take('apply') !== plan.id || take('confirm') !== target || !take('writers-stopped')) {
      throw Error('Stale/unconfirmed plan; require --apply=<plan ID>, --confirm=<database>, and --writers-stopped.');
    }
    checkArtifacts();
    if (['init','resume-init'].includes(plan.mode)) {
      if (!journalPath) throw Error('Initialization requires a local external --journal file path for recovery.');
      if (plan.mode === 'init') {
        writeJson(journalPath,{kind:'fresh-initialization',identity:plan.identity,schemaChecksum});
      }
    } else {
      await assertForeignKeyData(db);
      const path = externalFile(take('backup'));
      const proof = readJson(path+'.verified.json');
      const state = await describe(db,target);
      if (!same(proof.identity,plan.identity) || !proof.restore || proof.restore === target ||
          proof.backupSha256 !== backupHash(path) || proof.schema !== schemaFingerprint(state) ||
          proof.rows !== rowDigest(dump(options,target,true))) {
        throw Error('A current backup with independently verified restore is required.');
      }
    }
    const freshPlan = await planSchema(db,target,journal);
    if (freshPlan.id !== plan.id) throw Error('Target changed since plan approval.');
    await applySchema(db,plan);
    console.log('Applied and verified '+plan.schemaVersion);
  } finally {
    if (locked) await db.query("DO RELEASE_LOCK('overdrive:schema')");
    await db.end();
  }
}
main().catch(error => { console.error(localUpdate ? safeError(error) : error.message); process.exitCode=1; });
