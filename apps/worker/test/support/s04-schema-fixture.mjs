// Test-only preload. Production denial tests use a synthetic, compatible schema, never a real DB.
import mysql from 'mysql2/promise';
import { schemaVersion, schemaChecksum } from '../../../api/src/schemaContract.js';
mysql.createPool = () => ({
  async query(sql) {
    if (sql === 'SELECT CAST(COALESCE(MAX(audit_id),0) AS CHAR) AS cursor FROM event_outbox') return [[{cursor:'0'}]];
    if (sql === 'SELECT 1') return [[{ 1: 1 }]];
    if (sql.startsWith("SELECT 'table:")) return [process.env.S04_FIXTURE_SCHEMA_MISSING === "1" ? [{ issue: "table:projects" }] : []];
    if (sql === 'SELECT version, LOWER(HEX(checksum)) AS checksum FROM schema_migrations') return [[{ version: schemaVersion, checksum: schemaChecksum }]];
    throw new Error('Unexpected database query in offline formal execution test');
  },
  async execute(sql) {if(sql.includes("FROM event_outbox o JOIN audit_logs"))return [[]];throw Error("Unexpected execute in offline fixture");},
  async end() {},
});
