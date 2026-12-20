import { readFileSync } from 'node:fs';
import { createPublicKey } from 'node:crypto';
import { parseEnv } from 'node:util';
import mysql from 'mysql2/promise';
import { assertSchemaVersion, schemaContract } from '../apps/api/src/schemaContract.js';

function readLocalCredentials() {
  try {
    const settings = parseEnv(readFileSync(new URL('../.env', import.meta.url), 'utf8'));
    if (settings.MYSQL_HOST === '127.0.0.1' && (settings.MYSQL_PORT ?? '3306') === '3306' &&
        settings.MYSQL_DATABASE === 'overdrive' && settings.MYSQL_USER && settings.MYSQL_PASSWORD) {
      process.stdout.write(JSON.stringify({ user: settings.MYSQL_USER, password: settings.MYSQL_PASSWORD }));
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw Error('Cannot read local .env settings.');
  }
}

async function verifyLocalDatabase() {
  const db = await mysql.createConnection({
    host: '127.0.0.1', port: 3306, database: 'overdrive',
    user: process.env.MYSQL_SEED_USER, password: process.env.MYSQL_SEED_PASSWORD,
    serverPublicKey: createPublicKey(readFileSync(process.env.MYSQL_SEED_SERVER_PUBLIC_KEY_PATH, 'utf8').trim()).export({ type: 'spki', format: 'pem' }),
  });
  try {
    const [[identity]] = await db.query('SELECT @@server_uuid AS uuid, @@port AS port, VERSION() AS version');
    if (identity.port !== 3306 || !/^8\.4\./.test(identity.version)) throw Error('Expected MySQL 8.4 on port 3306.');
    await assertSchemaVersion(db);
    const [rows] = await db.query('SELECT COUNT(*) AS count FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()');
    if (Number(rows[0].count) !== schemaContract.tables.length) throw Error('Unexpected S14 table count.');
    console.log(identity.uuid);
  } finally {
    await db.end();
  }
}

try {
  if (process.argv.includes('--credentials')) readLocalCredentials();
  else await verifyLocalDatabase();
} catch (error) {
  console.error(`Local MySQL preflight failed (${error.code || 'S14 verification'}).`);
  process.exitCode = 1;
}
