import mysql from 'mysql2/promise';
import { createMysqlPoolOptions } from '../src/mysqlConfig.js';
import { assertSchemaVersion } from '../src/schemaContract.js';

// No DDL, DML, initialization, grants or migration. Reuse the runtime contract.
let connection;
try {
  const options = createMysqlPoolOptions();
  if (options.user.toLowerCase() === 'root') throw new Error('Use a dedicated application account, not root.');
  connection = await mysql.createConnection({
    ...options,
    connectTimeout: 10000,
  });
  await connection.query('SET SESSION TRANSACTION READ ONLY');
  const [[row]] = await connection.query('SELECT VERSION() AS version');
  if (!/^8\.4\./.test(row.version)) throw new Error('Named Tunnel requires MySQL 8.4.');
  await assertSchemaVersion(connection);
  console.log('Existing MySQL 8.4 and current S14 contract verified (read-only).');
} catch (error) {
  console.error('Database preflight failed: ' + error.message);
  process.exitCode = 1;
} finally {
  if (connection) await connection.end();
}
