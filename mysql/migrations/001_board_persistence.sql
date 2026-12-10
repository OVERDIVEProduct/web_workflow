-- V4.1-S2 additive schema. Review and back up the target database before applying.
-- No existing rows or tables are deleted. This migration intentionally does not
-- create teams/projects or ACL tables owned by the separate #42/#65 work.
USE overdrive;

CREATE TABLE IF NOT EXISTS boards (
  id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  project_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  created_by_user_id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  name VARCHAR(255) NOT NULL DEFAULT '未命名白板',
  metadata_json JSON NOT NULL,
  revision BIGINT UNSIGNED NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (id),
  KEY ix_boards_project_updated (project_id, updated_at),
  KEY ix_boards_creator_updated (created_by_user_id, updated_at),
  CONSTRAINT fk_boards_creator FOREIGN KEY (created_by_user_id)
    REFERENCES user_accounts (id) ON DELETE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS board_modules (
  board_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  module_type VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  schema_version INT UNSIGNED NOT NULL,
  revision BIGINT UNSIGNED NOT NULL DEFAULT 1,
  data_json JSON NOT NULL,
  updated_by_user_id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (board_id, module_type),
  KEY ix_board_modules_updated_by (updated_by_user_id, updated_at),
  CONSTRAINT fk_board_modules_board FOREIGN KEY (board_id)
    REFERENCES boards (id) ON DELETE CASCADE,
  CONSTRAINT fk_board_modules_updated_by FOREIGN KEY (updated_by_user_id)
    REFERENCES user_accounts (id) ON DELETE SET NULL
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- Legacy workflows remain valid with board_id NULL. Legacy IDs are not rewritten.
SET @has_board_id = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workflows' AND COLUMN_NAME = 'board_id');
SET @ddl = IF(@has_board_id = 0, 'ALTER TABLE workflows ADD COLUMN board_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER id', 'SELECT 1');
PREPARE v41_stmt FROM @ddl; EXECUTE v41_stmt; DEALLOCATE PREPARE v41_stmt;

SET @has_schema_version = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workflows' AND COLUMN_NAME = 'schema_version');
SET @ddl = IF(@has_schema_version = 0, 'ALTER TABLE workflows ADD COLUMN schema_version INT UNSIGNED NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE v41_stmt FROM @ddl; EXECUTE v41_stmt; DEALLOCATE PREPARE v41_stmt;

SET @has_revision = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workflows' AND COLUMN_NAME = 'revision');
SET @ddl = IF(@has_revision = 0, 'ALTER TABLE workflows ADD COLUMN revision BIGINT UNSIGNED NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE v41_stmt FROM @ddl; EXECUTE v41_stmt; DEALLOCATE PREPARE v41_stmt;

SET @has_updated_by = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workflows' AND COLUMN_NAME = 'updated_by_user_id');
SET @ddl = IF(@has_updated_by = 0, 'ALTER TABLE workflows ADD COLUMN updated_by_user_id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL', 'SELECT 1');
PREPARE v41_stmt FROM @ddl; EXECUTE v41_stmt; DEALLOCATE PREPARE v41_stmt;

SET @has_board_unique = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workflows' AND INDEX_NAME = 'uq_workflows_board_id');
SET @ddl = IF(@has_board_unique = 0, 'ALTER TABLE workflows ADD UNIQUE KEY uq_workflows_board_id (board_id)', 'SELECT 1');
PREPARE v41_stmt FROM @ddl; EXECUTE v41_stmt; DEALLOCATE PREPARE v41_stmt;

SET @has_board_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'workflows' AND CONSTRAINT_NAME = 'fk_workflows_board');
SET @ddl = IF(@has_board_fk = 0, 'ALTER TABLE workflows ADD CONSTRAINT fk_workflows_board FOREIGN KEY (board_id) REFERENCES boards (id) ON DELETE RESTRICT', 'SELECT 1');
PREPARE v41_stmt FROM @ddl; EXECUTE v41_stmt; DEALLOCATE PREPARE v41_stmt;

-- Preserve and associate legacy Workflow rows whose IDs already equal a Board ID.
-- No graph JSON or primary key is rewritten.
UPDATE workflows w
JOIN boards b ON BINARY b.id = BINARY w.id
SET w.board_id = b.id
WHERE w.board_id IS NULL;

SET @has_updated_by_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'workflows' AND CONSTRAINT_NAME = 'fk_workflows_updated_by');
SET @ddl = IF(@has_updated_by_fk = 0, 'ALTER TABLE workflows ADD CONSTRAINT fk_workflows_updated_by FOREIGN KEY (updated_by_user_id) REFERENCES user_accounts (id) ON DELETE SET NULL', 'SELECT 1');
PREPARE v41_stmt FROM @ddl; EXECUTE v41_stmt; DEALLOCATE PREPARE v41_stmt;

-- Durable Yjs update journal and materialized snapshot. The room server must
-- enforce Board ACL before using these tables; this migration opens no room.
CREATE TABLE IF NOT EXISTS board_yjs_snapshots (
  board_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  revision BIGINT UNSIGNED NOT NULL DEFAULT 1,
  through_update_seq BIGINT UNSIGNED NOT NULL DEFAULT 0,
  state_update LONGBLOB NOT NULL,
  state_vector MEDIUMBLOB NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (board_id),
  CONSTRAINT fk_board_yjs_snapshots_board FOREIGN KEY (board_id) REFERENCES boards (id) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS board_yjs_updates (
  update_seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  board_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  update_hash BINARY(32) NOT NULL,
  update_data MEDIUMBLOB NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (update_seq),
  UNIQUE KEY uq_board_yjs_update_hash (board_id, update_hash),
  KEY ix_board_yjs_updates_order (board_id, update_seq),
  CONSTRAINT fk_board_yjs_updates_board FOREIGN KEY (board_id) REFERENCES boards (id) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
