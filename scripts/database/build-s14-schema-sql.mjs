import { readFileSync, writeFileSync } from 'node:fs';
import { schemaContract, schemaVersion, schemaChecksum, schemaIssuesSql } from '../../apps/api/src/schemaContract.js';
import { initFile, upgradeFile } from './migration-manifest.mjs';

if (schemaVersion !== 'V4.2-S14' || schemaContract.tables.length !== 29) throw Error('S14 fresh schema contract is not active.');
const ddl = schemaContract.tables.map(table => `    ${table.ddl.replaceAll('\n', '\n    ')};`).join('\n\n');
const issues = schemaIssuesSql();
const init = `-- OVERDRIVE V4.2 S14 | MySQL 8.4 | Generated; do not edit by hand.
-- Fresh empty schema only. This entry never drops or empties existing tables.
-- Contract SHA-256: ${schemaChecksum}
CREATE DATABASE IF NOT EXISTS overdrive CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE overdrive;
SET NAMES utf8mb4;
SET SESSION FOREIGN_KEY_CHECKS = 1;
DELIMITER $$
CREATE PROCEDURE overdrive_s14_initialize_schema_v1() SQL SECURITY INVOKER
BEGIN
  DECLARE v_locked INT DEFAULT 0;
  DECLARE v_fresh INT DEFAULT 0;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    IF v_locked = 1 THEN DO RELEASE_LOCK('overdrive:schema'); END IF;
    RESIGNAL;
  END;
  SELECT GET_LOCK('overdrive:schema', 10) INTO v_locked;
  IF COALESCE(v_locked, 0) <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S14: schema lock unavailable';
  END IF;
  SELECT COUNT(*)=0 INTO v_fresh FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE();
  IF v_fresh = 1 THEN
${ddl}
  END IF;
  IF (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()) <> 29
     OR EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE <> 'BASE TABLE') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S14: target is not the exact 29-table schema';
  END IF;
  IF EXISTS (${issues}) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S14: schema structure mismatch';
  END IF;
  IF v_fresh = 1 THEN
    INSERT INTO schema_migrations (version, checksum, applied_at)
      VALUES ('${schemaVersion}', UNHEX('${schemaChecksum}'), CURRENT_TIMESTAMP(3));
  ELSE
    IF (SELECT COUNT(*) FROM schema_migrations) <> 1 OR NOT EXISTS
      (SELECT 1 FROM schema_migrations WHERE version='${schemaVersion}' AND checksum=UNHEX('${schemaChecksum}')) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S14: existing schema has another version';
    END IF;
  END IF;
  DO RELEASE_LOCK('overdrive:schema');
END$$
DELIMITER ;
CALL overdrive_s14_initialize_schema_v1();
DROP PROCEDURE overdrive_s14_initialize_schema_v1;
`;
const upgrade = `-- OVERDRIVE V4.2 S14 accepts fresh empty databases only.
-- Historical databases must be reviewed independently; this file changes no data.
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S14 fresh initialization only; existing database upgrade is not available';
`;
for (const [file, value] of [[initFile, init], [upgradeFile, upgrade]]) {
  if (process.argv.includes('--check')) {
    if (readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== value) throw Error(decodeURIComponent(file.pathname) + ' is out of date');
  } else writeFileSync(file, value, 'utf8');
}
