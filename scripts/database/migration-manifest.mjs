import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {schemaContract, schemaVersion} from '../../apps/api/src/schemaContract.js';

export const mysqlRoot = new URL('../../mysql/', import.meta.url);
const sqlPrefix = 'OVERDRIVE_' + schemaVersion.replace('-', '_');
export const initFile = new URL(sqlPrefix + '_全新資料庫初始化.sql', mysqlRoot);
export const upgradeFile = new URL(sqlPrefix + '_既有資料庫版本升級.sql', mysqlRoot);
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
