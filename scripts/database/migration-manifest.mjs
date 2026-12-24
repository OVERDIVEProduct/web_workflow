import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {checksumFor, schemaContract, schemaVersion} from '../../apps/api/src/schemaContract.js';

export const mysqlRoot = new URL('../../mysql/', import.meta.url);
export const initFile = new URL('S14_全新資料庫初始化.sql', mysqlRoot);
export const onboardingId = 'v42.s14.onboarding.v1';
export const digest = value => createHash('sha256').update(value).digest('hex');

export function verifyMigrationManifest() {
  const manifest = JSON.parse(readFileSync(new URL('internal/migrations.json', mysqlRoot), 'utf8'));
  const ids = new Set();
  const files = new Set();
  if (manifest.schemaVersion !== schemaVersion) throw Error('Migration manifest schema version is out of date.');
  for (const entry of manifest.migrations) {
    if (ids.has(entry.id) || files.has(entry.path) || !/^migrations\/\d+_[a-z_]+\.sql$/.test(entry.path)
        || entry.dependsOn.some(id => !ids.has(id))) throw Error('Invalid migration ordering or identity: ' + entry.id);
    const sql = readFileSync(new URL(entry.path, mysqlRoot), 'utf8').replace(/\r\n/g, '\n');
    if (digest(sql) !== entry.sha256) throw Error('Historical migration checksum mismatch: ' + entry.id);
    ids.add(entry.id);
    files.add(entry.path);
  }
  const actual = readdirSync(new URL('migrations/', mysqlRoot)).filter(name => name.endsWith('.sql'));
  if (actual.some(name => !files.has('migrations/' + name))) throw Error('Unregistered historical migration file.');
  localSteps(manifest);
  return manifest;
}

export function verifyErd() {
  const erd = readFileSync(new URL('../../docs/DATABASE_ARCHITECTURE.md', import.meta.url), 'utf8');
  const nodes = [...erd.matchAll(/^  (\w+)\r?$/gm)].map(m => m[1]).sort();
  const edges = [...erd.matchAll(/^  (\w+) [^ ]+ (\w+) : (\w+)\r?$/gm)].map(m => m.slice(1).join('|')).sort();
  const expectedNodes = schemaContract.tables.map(t => t.name).sort();
  const expectedEdges = schemaContract.tables.flatMap(t => t.foreignKeys.map(f => [f.table,t.name,f.name].join('|'))).sort();
  if (JSON.stringify(nodes) !== JSON.stringify(expectedNodes) || JSON.stringify(edges) !== JSON.stringify(expectedEdges)) {
    throw Error('ERD table or foreign-key inventory differs from the schema contract.');
  }
}

// Only explicitly enrolled S14 revisions can be selected. Never replay the historical manifest.
export function localSteps(manifest, current = schemaContract) {
  if (!manifest.localUpgrades?.length) throw Error('缺少本機升級路徑。');
  const steps = [];
  const seen = new Set([checksumFor(current)]);
  let after = current;
  for (const spec of [...manifest.localUpgrades].reverse()) {
    const file = manifest.migrations.find(entry => entry.id === spec.id);
    const invalid = () => { throw Error('本機升級定義與契約不符：' + spec.id); };
    if (!file || !file.id.startsWith('v42.s14.') || spec.to !== checksumFor(after)
        || seen.has(spec.from) || steps.some(step => step.id === spec.id)
        || (steps.length && !steps[0].dependsOn.includes(file.id))) invalid();
    const added = spec.addedTables ?? [];
    // Store only the previous definitions of altered/removed tables at their original positions.
    const previous = spec.previousTables ?? [];
    const replaced = previous.map(item => item.table.name);
    const omit = new Set([...added, ...replaced]);
    if (omit.size !== added.length + replaced.length ||
        added.some(name => !after.tables.some(t => t.name === name))) invalid();
    const tables = after.tables.filter(t => !omit.has(t.name));
    for (const {position, table} of [...previous].sort((a,b) => a.position - b.position)) {
      if (!Number.isInteger(position) || position < 0 || position > tables.length) invalid();
      tables.splice(position, 0, table);
    }
    const before = {version: current.version, tables};
    if (checksumFor(before) !== spec.from) invalid();
    const renames = spec.renames ?? [];
    const named = new Set();
    for (const {table, from, to} of renames) {
      const has = (contract, name) => contract.tables.find(t => t.name === table)?.columns.some(c => c.name === name);
      if (!has(before,from) || has(before,to) || has(after,from) || !has(after,to)
          || named.has(table+'.'+from) || named.has(table+'.'+to)) invalid();
      named.add(table+'.'+from);
      named.add(table+'.'+to);
    }
    const revision = file.path.match(/^migrations\/(\d+)_/)[1];
    if (steps.length && Number(revision) >= Number(steps[0].revision)) invalid();
    steps.unshift({...file, revision, from:spec.from, to:spec.to, before, after, renames});
    seen.add(spec.from);
    after = before;
  }
  // The unpublished S22 014 already contains both sharing tables but lacks
  // onboarding_stage. Reconstruct that exact source and reuse the released
  // onboarding ALTER only. Never rerun CREATE TABLE on this path.
  for (const spec of manifest.localUpgrades) {
    if (!Object.hasOwn(spec, 'legacySharingChecksum')) continue;
    const sharing = steps.find(s => s.id === spec.id);
    const onboarding = steps.find(s => s.id === onboardingId);
    if (!onboarding || sharing.revision !== '015' || sharing.from !== onboarding.to ||
        seen.has(spec.legacySharingChecksum)) throw Error('S22 相容路徑與契約不符。');
    const account = onboarding.before.tables.find(t => t.name === 'user_accounts');
    const before = {version:current.version, tables:sharing.after.tables.map(t => t.name === 'user_accounts' ? account : t)};
    if (checksumFor(before) !== spec.legacySharingChecksum) throw Error('舊 S22 校驗碼與契約不符。');
    sharing.alternative = {...onboarding, before, after:sharing.after, from:spec.legacySharingChecksum,
      to:sharing.to, legacySharing:true};
  }
  return steps;
}

export function verifiedSql(step) {
  const text = readFileSync(new URL(step.path, mysqlRoot), 'utf8').replace(/\r\n/g, '\n');
  if (digest(text) !== step.sha256) throw Error('Migration 校驗失敗，已停止。');
  return text;
}
