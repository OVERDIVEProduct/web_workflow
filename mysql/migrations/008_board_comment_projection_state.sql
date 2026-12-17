-- Server-owned activation baseline. No board is enrolled by this migration.
USE overdrive;

CREATE TABLE IF NOT EXISTS board_comment_projection_state (
  board_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  board_revision BIGINT UNSIGNED NOT NULL,
  through_update_seq BIGINT UNSIGNED NOT NULL,
  activated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (board_id),
  CONSTRAINT chk_comment_projection_board_revision CHECK (board_revision >= 1),
  CONSTRAINT fk_comment_projection_state_board
    FOREIGN KEY (board_id) REFERENCES boards (id) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE = InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Verify existing definitions too. A mismatch is fatal and preserves the table.
SET @projection_state_ok = (
  EXISTS (
    SELECT 1 FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'board_comment_projection_state'
      AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB'
      AND TABLE_COLLATION = 'utf8mb4_unicode_ci' AND CREATE_OPTIONS = ''
  )
  AND (
    SELECT COUNT(*) = 4 AND SUM(
      IS_NULLABLE = 'NO' AND EXTRA IN ('', 'DEFAULT_GENERATED') AND GENERATION_EXPRESSION = ''
      AND CASE ORDINAL_POSITION
        WHEN 1 THEN COLUMN_NAME = 'board_id' AND COLUMN_TYPE = 'varchar(128)'
          AND CHARACTER_SET_NAME = 'ascii' AND COLLATION_NAME = 'ascii_bin'
          AND COLUMN_DEFAULT IS NULL AND EXTRA = ''
        WHEN 2 THEN COLUMN_NAME = 'board_revision' AND COLUMN_TYPE = 'bigint unsigned'
          AND COLUMN_DEFAULT IS NULL AND EXTRA = ''
        WHEN 3 THEN COLUMN_NAME = 'through_update_seq' AND COLUMN_TYPE = 'bigint unsigned'
          AND COLUMN_DEFAULT IS NULL AND EXTRA = ''
        WHEN 4 THEN COLUMN_NAME = 'activated_at' AND COLUMN_TYPE = 'timestamp(6)'
          AND LOWER(COLUMN_DEFAULT) = 'current_timestamp(6)' AND EXTRA = 'DEFAULT_GENERATED'
        ELSE FALSE
      END
    ) = 4
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'board_comment_projection_state'
  )
  AND (
    SELECT COUNT(*) = 1 AND SUM(INDEX_NAME = 'PRIMARY' AND COLUMN_NAME = 'board_id'
      AND SEQ_IN_INDEX = 1 AND NON_UNIQUE = 0 AND INDEX_TYPE = 'BTREE'
      AND COLLATION = 'A' AND IS_VISIBLE = 'YES' AND SUB_PART IS NULL) = 1
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'board_comment_projection_state'
  )
  AND (
    SELECT COUNT(*) = 3 FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'board_comment_projection_state'
  )
  AND EXISTS (
    SELECT 1 FROM information_schema.KEY_COLUMN_USAGE AS k
    JOIN information_schema.REFERENTIAL_CONSTRAINTS AS r
      ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
      AND r.TABLE_NAME = k.TABLE_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'board_comment_projection_state'
      AND k.CONSTRAINT_NAME = 'fk_comment_projection_state_board' AND k.COLUMN_NAME = 'board_id'
      AND k.ORDINAL_POSITION = 1 AND k.POSITION_IN_UNIQUE_CONSTRAINT = 1
      AND k.REFERENCED_TABLE_SCHEMA = DATABASE()
      AND k.REFERENCED_TABLE_NAME = 'boards' AND k.REFERENCED_COLUMN_NAME = 'id'
      AND r.DELETE_RULE = 'CASCADE' AND r.UPDATE_RULE = 'RESTRICT'
  )
  AND EXISTS (
    SELECT 1 FROM information_schema.TABLE_CONSTRAINTS AS t
    JOIN information_schema.CHECK_CONSTRAINTS AS c
      ON c.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME = t.CONSTRAINT_NAME
    WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME = 'board_comment_projection_state'
      AND t.CONSTRAINT_NAME = 'chk_comment_projection_board_revision'
      AND t.CONSTRAINT_TYPE = 'CHECK' AND t.ENFORCED = 'YES'
      AND REPLACE(REPLACE(REPLACE(REPLACE(c.CHECK_CLAUSE, '`', ''), ' ', ''), '(', ''), ')', '')
        = 'board_revision>=1'
  )
  AND NOT EXISTS (
    SELECT 1 FROM information_schema.TRIGGERS
    WHERE TRIGGER_SCHEMA = DATABASE() AND EVENT_OBJECT_TABLE = 'board_comment_projection_state'
  )
);

SELECT CASE WHEN COALESCE(@projection_state_ok, 0) = 1 THEN '005 projection state verified'
  ELSE '005 board_comment_projection_state definition mismatch; table preserved' END AS migration_status;
SELECT CASE WHEN COALESCE(@projection_state_ok, 0) = 1 THEN 1
  ELSE (SELECT 1 UNION ALL SELECT 2) END AS migration_success;
