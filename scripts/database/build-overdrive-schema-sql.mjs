import { readFileSync, writeFileSync } from 'node:fs';
import { initFile, upgradeFile } from './migration-manifest.mjs';
import { schemaContract, schemaVersion, schemaChecksum, schemaIssuesSql, legacySchemaContract, legacySchemaChecksum, s05SchemaContract, s06SchemaContract, s07SchemaContract, s08SchemaContract, s09SchemaContract, checksumFor } from '../../apps/api/src/schemaContract.js';
const ddl = schemaContract.tables.map(t => `    ${t.ddl.replaceAll('\n', '\n    ')};`).join('\n\n');
const issues = schemaIssuesSql();
const sql = `-- OVERDRIVE V4.2 S13 | MySQL 8.4 | Generated, do not edit by hand.
-- Fresh/empty schema or already installed same version only. Existing unversioned DB: use migration guide.
-- Run as deployment administrator; stop on first error (never use mysql --force).
-- The reserved installer routine is temporary; on failure see recovery guide.
-- Contract SHA-256: ${schemaChecksum}
CREATE DATABASE IF NOT EXISTS overdrive CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE overdrive;
SET NAMES utf8mb4;
SET SESSION FOREIGN_KEY_CHECKS = 1;

DELIMITER $$
CREATE PROCEDURE overdrive_s13_initialize_schema_v1() SQL SECURITY INVOKER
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
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S13: schema installation lock unavailable';
  END IF;
  SELECT COUNT(*)=0 INTO v_fresh FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE();
  IF v_fresh = 1 THEN
${ddl}
  ELSE
    IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='schema_migrations' AND TABLE_TYPE='BASE TABLE') THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S13: existing unversioned schema; backup and use migration guide';
    END IF;
  END IF;
  -- Validate structural contract before accepting or recording a version.
  IF EXISTS (
${issues}
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S13: schema structure mismatch; no version recorded';
  END IF;
  IF v_fresh = 1 THEN
    INSERT INTO schema_migrations (version, checksum, applied_at) VALUES ('${schemaVersion}', UNHEX('${schemaChecksum}'), CURRENT_TIMESTAMP(3));
  ELSE
    IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version='${schemaVersion}' AND checksum=UNHEX('${schemaChecksum}')) OR EXISTS (SELECT 1 FROM schema_migrations WHERE NOT ((version='${schemaVersion}' AND checksum=UNHEX('${schemaChecksum}')) OR (version='${legacySchemaContract.version}' AND checksum=UNHEX('${legacySchemaChecksum}')) OR (version='${s05SchemaContract.version}' AND checksum=UNHEX('${checksumFor(s05SchemaContract)}')) OR (version='${s06SchemaContract.version}' AND checksum=UNHEX('${checksumFor(s06SchemaContract)}')) OR (version='${s07SchemaContract.version}' AND checksum=UNHEX('${checksumFor(s07SchemaContract)}')) OR (version='${s08SchemaContract.version}' AND checksum=UNHEX('${checksumFor(s08SchemaContract)}')) OR (version='${s09SchemaContract.version}' AND checksum=UNHEX('${checksumFor(s09SchemaContract)}')))) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S13: schema version/checksum mismatch; use migration guide';
    END IF;
  END IF;
  DO RELEASE_LOCK('overdrive:schema');
  SET v_locked = 0;
END$$
DELIMITER ;
CALL overdrive_s13_initialize_schema_v1();
DROP PROCEDURE overdrive_s13_initialize_schema_v1;
-- Only the temporary installer routine is removed. No existing table/row is removed.
`;
export function upgradeSql() {
  const extension = {...schemaContract, tables: schemaContract.tables.slice(s09SchemaContract.tables.length)};
  const allowed = [legacySchemaContract, s05SchemaContract, s06SchemaContract, s07SchemaContract, s08SchemaContract, s09SchemaContract, schemaContract];
  const ledger = allowed.map(c => `(version='${c.version}' AND checksum=UNHEX('${checksumFor(c)}'))`).join(' OR ');
  return `-- OVERDRIVE 既有資料庫升級（MySQL 8.4，S09 → S13）
-- 執行前停寫、備份，並驗證還原。遇錯停止；DDL 不保證回滾。
-- 無版本或舊版須先使用歷史遷移。舊留言格式先依 007_comments.sql 操作指南處理。
USE overdrive;
SET NAMES utf8mb4;
SET SESSION FOREIGN_KEY_CHECKS = 1;
DELIMITER $$
CREATE PROCEDURE overdrive_s13_upgrade_schema_v1() SQL SECURITY INVOKER
BEGIN
  DECLARE locked INT DEFAULT 0;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    IF locked = 1 THEN DO RELEASE_LOCK('overdrive:schema'); END IF;
    RESIGNAL;
  END;
  SELECT GET_LOCK('overdrive:schema', 10) INTO locked;
  IF COALESCE(locked, 0) <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S13: schema lock unavailable';
  END IF;
  IF EXISTS (${schemaIssuesSql({contract:s09SchemaContract})}) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S13: incompatible baseline schema';
  END IF;
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE NOT (${ledger}))
    OR NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version IN ('${s09SchemaContract.version}','${schemaVersion}')) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S13: incompatible migration ledger';
  END IF;
  IF EXISTS (SELECT 1 FROM (${schemaIssuesSql({contract:extension})}) AS issues
    INNER JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA=DATABASE()
    AND t.TABLE_NAME=SUBSTRING_INDEX(SUBSTRING_INDEX(issues.issue, ':', -1), '.', 1)) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S13: incompatible existing board table';
  END IF;
${extension.tables.map(t => '  ' + t.ddl + ';').join('\n')}
  IF EXISTS (${issues}) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S13: schema structure mismatch; no version recorded';
  END IF;
  INSERT INTO schema_migrations(version,checksum,applied_at)
    SELECT '${schemaVersion}',UNHEX('${schemaChecksum}'),CURRENT_TIMESTAMP(3)
    WHERE NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version='${schemaVersion}');
  DO RELEASE_LOCK('overdrive:schema');
END$$
DELIMITER ;
CALL overdrive_s13_upgrade_schema_v1();
DROP PROCEDURE overdrive_s13_upgrade_schema_v1;
`;
}
const zhInit = '-- OVERDRIVE 全新資料庫初始化（MySQL 8.4）\n-- 使用 mysql 一次執行，遇錯停止。既有資料庫須走升級入口。\n' + sql;
for (const [file, contents] of [[initFile, zhInit], [upgradeFile, upgradeSql()]]) {
  if (process.argv.includes('--check')) {
    if (readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== contents) throw new Error(decodeURIComponent(file.pathname) + ' is out of date');
  } else writeFileSync(file, contents, 'utf8');
}
