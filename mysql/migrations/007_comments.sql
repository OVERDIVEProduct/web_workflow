-- MySQL 8.4. Run with the mysql client (DELIMITER support), stop on errors.
-- Existing databases: back up first and stop all writers, including to workflows,
-- boards and user_accounts. Run one migration session at a time.
USE overdrive;

-- Plain CREATE deliberately refuses an existing, unverified routine.
SET @comments_v004_failure = NULL;
DELIMITER $$
CREATE PROCEDURE migrate_comments_v004()
SQL SECURITY INVOKER
migration: BEGIN
  DECLARE has_comments INT;
  DECLARE has_legacy_fk INT;
  DECLARE schema_diff INT;
  DECLARE mismatched_rows BIGINT;
  DECLARE bad_mapping BIGINT;
  DECLARE bad_ids BIGINT;
  DECLARE collisions BIGINT;
  DECLARE missing_roots BIGINT;
  DECLARE bad_rows BIGINT;
  DECLARE owns_stage BOOLEAN DEFAULT FALSE;
  DECLARE prepared_stage BOOLEAN DEFAULT FALSE;
  DECLARE diagnostic_count INT;
  DECLARE error_state CHAR(5);
  DECLARE error_number INT;
  DECLARE error_message TEXT;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION, SQLWARNING
  BEGIN
    GET STACKED DIAGNOSTICS diagnostic_count = NUMBER;
    GET STACKED DIAGNOSTICS CONDITION diagnostic_count
      error_state = RETURNED_SQLSTATE, error_number = MYSQL_ERRNO, error_message = MESSAGE_TEXT;
    SET @comments_v004_failure = CONCAT(error_state, '/', error_number, ': ', error_message);
    BEGIN
      DECLARE CONTINUE HANDLER FOR SQLEXCEPTION
        SET @comments_v004_failure = CONCAT(@comments_v004_failure, '; cleanup failed: inspect staging state');
      ROLLBACK;
      IF prepared_stage THEN
        DEALLOCATE PREPARE comments_v004_create;
      END IF;
      IF owns_stage THEN
        DROP TABLE IF EXISTS comments_v004_stage;
      END IF;
    END;
  END;

  IF @@SESSION.foreign_key_checks <> 1 OR @@SESSION.unique_checks <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '004: enable foreign key and unique enforcement';
  END IF;

  IF NOT (FIND_IN_SET('STRICT_ALL_TABLES', @@SESSION.sql_mode)
          OR FIND_IN_SET('STRICT_TRANS_TABLES', @@SESSION.sql_mode)) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '004: use strict SQL mode';
  END IF;

  SELECT COUNT(*) INTO has_comments FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'comments';

  IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
             AND TABLE_NAME = 'comments_v004_stage') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '004: unfinished staging table; inspect recovery instructions';
  END IF;

  SELECT COUNT(*) INTO has_legacy_fk FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'comments' AND COLUMN_NAME = 'board_id'
      AND CONSTRAINT_NAME = 'fk_comments_workflow'
      AND REFERENCED_TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = 'workflows'
      AND REFERENCED_COLUMN_NAME = 'id';

  IF (has_comments = 0 OR has_legacy_fk = 1)
    AND EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
                AND TABLE_NAME = 'comments_v003_backup') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '004: backup already exists; inspect recovery instructions';
  END IF;

  IF has_legacy_fk = 1 THEN
    IF (SELECT COUNT(*) FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'comments') <> 16
      OR (SELECT COUNT(*) FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'comments'
            AND COLUMN_NAME IN ('comment_id', 'thread_id')
            AND COLUMN_TYPE = 'char(36)' AND COLLATION_NAME = 'ascii_bin') <> 2
      OR EXISTS (SELECT 1 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
                 AND EVENT_OBJECT_TABLE = 'comments')
      OR EXISTS (SELECT 1 FROM information_schema.KEY_COLUMN_USAGE
                 WHERE REFERENCED_TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = 'comments'
                   AND (TABLE_SCHEMA <> DATABASE() OR TABLE_NAME <> 'comments')) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '004: unexpected comments schema, trigger or incoming foreign key';
    END IF;

    SELECT COUNT(*) INTO bad_mapping
      FROM comments c LEFT JOIN workflows w ON w.id = c.board_id
      LEFT JOIN boards b ON b.id = w.board_id WHERE b.id IS NULL;
    -- Search for a forbidden character anywhere, including a trailing newline.
    SELECT COUNT(*) INTO bad_ids
      FROM comments c LEFT JOIN workflows w ON w.id = c.board_id
      LEFT JOIN boards b ON b.id = w.board_id
      WHERE CHAR_LENGTH(c.comment_id) NOT BETWEEN 1 AND 128
         OR CHAR_LENGTH(c.thread_id) NOT BETWEEN 1 AND 128
         OR REGEXP_LIKE(c.comment_id, '[^A-Za-z0-9-]', 'c')
         OR REGEXP_LIKE(c.thread_id, '[^A-Za-z0-9-]', 'c')
         OR CHAR_LENGTH(b.id) NOT BETWEEN 1 AND 128
         OR REGEXP_LIKE(b.id, '[^A-Za-z0-9-]', 'c');
    SET collisions = 0;
    IF bad_ids = 0 THEN
      SELECT COUNT(*) INTO collisions FROM (
        SELECT b.id, CONVERT(c.comment_id USING ascii) COLLATE ascii_bin AS migrated_id
        FROM comments c JOIN workflows w ON w.id = c.board_id JOIN boards b ON b.id = w.board_id
        GROUP BY b.id, migrated_id HAVING COUNT(*) > 1
      ) AS duplicate_ids;
    END IF;
    SELECT COUNT(*) INTO missing_roots
      FROM comments c LEFT JOIN comments r
        ON r.board_id = c.board_id AND r.comment_id = c.thread_id AND r.comment_id = r.thread_id
      WHERE c.comment_id <> c.thread_id AND r.comment_id IS NULL;
    SELECT COUNT(*) INTO bad_rows
      FROM comments c LEFT JOIN user_accounts u ON u.id = c.user_account_id
      WHERE (c.user_account_id IS NOT NULL AND u.id IS NULL)
         OR c.is_deleted IS NULL OR c.is_deleted NOT IN (0, 1)
         OR c.body IS NULL OR (c.is_deleted = 1 AND OCTET_LENGTH(c.body) <> 0)
         OR (c.comment_id = c.thread_id AND
             (c.point_x IS NULL OR c.point_y IS NULL OR c.resolved IS NULL OR c.resolved NOT IN (0, 1)))
         OR (c.comment_id <> c.thread_id AND
             (c.point_x IS NOT NULL OR c.point_y IS NOT NULL OR c.resolved IS NOT NULL));

    IF bad_mapping + bad_ids + collisions + missing_roots + bad_rows > 0 THEN
      SELECT bad_mapping AS unmapped_boards, bad_ids AS invalid_ids, collisions AS conflicting_keys,
             missing_roots AS orphan_replies, bad_rows AS invalid_member_or_check;
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '004: legacy comments failed preflight; original data retained';
    END IF;
  END IF;

  -- A rerun builds the same declaration with different constraint symbols;
  -- MySQL requires CHECK and foreign-key symbols to be unique within the schema.
  SET @comments_v004_ddl = '
  CREATE TABLE comments_v004_stage (
    board_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    comment_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    thread_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_account_id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    author_id VARCHAR(128) NOT NULL,
    author_name TEXT NOT NULL,
    author_avatar MEDIUMTEXT NULL,
    body MEDIUMTEXT NOT NULL,
    point_x DOUBLE NULL,
    point_y DOUBLE NULL,
    resolved TINYINT UNSIGNED NULL,
    is_deleted TINYINT UNSIGNED NOT NULL DEFAULT 0,
    created_at_ms BIGINT UNSIGNED NOT NULL,
    edited_at_ms BIGINT UNSIGNED NULL,

    root_comment_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin
      GENERATED ALWAYS AS (
        CASE WHEN comment_id = thread_id THEN comment_id ELSE NULL END
      ) STORED,
    reply_root_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin
      GENERATED ALWAYS AS (
        CASE WHEN comment_id <> thread_id THEN thread_id ELSE NULL END
      ) STORED,

    PRIMARY KEY (board_id, comment_id),
    UNIQUE KEY uq_comments_board_root (board_id, root_comment_id),
    KEY idx_comments_reply_root (board_id, reply_root_id),
    KEY idx_comments_thread_order (board_id, thread_id, created_at_ms, comment_id),
    KEY idx_comments_user_account (user_account_id),

    CONSTRAINT chk_comments_v004_ids
      CHECK (
        CHAR_LENGTH(board_id) BETWEEN 1 AND 128 AND NOT REGEXP_LIKE(board_id, ''[^A-Za-z0-9-]'', ''c'')
        AND CHAR_LENGTH(comment_id) BETWEEN 1 AND 128 AND NOT REGEXP_LIKE(comment_id, ''[^A-Za-z0-9-]'', ''c'')
        AND CHAR_LENGTH(thread_id) BETWEEN 1 AND 128 AND NOT REGEXP_LIKE(thread_id, ''[^A-Za-z0-9-]'', ''c'')
      ),
    CONSTRAINT chk_comments_v004_deleted_flag
      CHECK (is_deleted IN (0, 1)),
    CONSTRAINT chk_comments_v004_deleted_body
      CHECK (is_deleted = 0 OR OCTET_LENGTH(body) = 0),
    CONSTRAINT chk_comments_v004_thread_fields
      CHECK (
        (
          comment_id = thread_id
          AND point_x IS NOT NULL
          AND point_y IS NOT NULL
          AND resolved IS NOT NULL
          AND resolved IN (0, 1)
        )
        OR
        (
          comment_id <> thread_id
          AND point_x IS NULL
          AND point_y IS NULL
          AND resolved IS NULL
        )
      ),

    CONSTRAINT fk_comments_board
      FOREIGN KEY (board_id) REFERENCES boards (id)
      ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_comments_v004_user_account
      FOREIGN KEY (user_account_id) REFERENCES user_accounts (id)
      ON DELETE SET NULL ON UPDATE RESTRICT,
    CONSTRAINT fk_comments_v004_thread_root
      FOREIGN KEY (board_id, reply_root_id)
      REFERENCES comments_v004_stage (board_id, root_comment_id)
  ) ENGINE = InnoDB
    DEFAULT CHARACTER SET = utf8mb4
    COLLATE = utf8mb4_0900_bin
    ROW_FORMAT = DYNAMIC';
  IF has_comments = 1 AND has_legacy_fk = 0 THEN
    SET @comments_v004_ddl = REPLACE(REPLACE(@comments_v004_ddl,
      'CONSTRAINT fk_comments_', 'CONSTRAINT fk_comments_probe_'),
      'CONSTRAINT chk_comments_', 'CONSTRAINT chk_comments_probe_');
  END IF;

  PREPARE comments_v004_create FROM @comments_v004_ddl;
  SET prepared_stage = TRUE;
  EXECUTE comments_v004_create;
  SET owns_stage = TRUE;
  DEALLOCATE PREPARE comments_v004_create;
  SET prepared_stage = FALSE;

  IF has_comments = 1 AND has_legacy_fk = 0 THEN
    -- Compare exact metadata as a multiset. Normalize only the names changed
    -- for the probe and the self-reference back to the corresponding table.
    WITH metadata AS (
      SELECT TABLE_NAME, JSON_ARRAY('table', TABLE_TYPE, ENGINE, TABLE_COLLATION, ROW_FORMAT, CREATE_OPTIONS) AS spec
      FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
      UNION ALL
      SELECT TABLE_NAME, JSON_ARRAY('column', ORDINAL_POSITION, COLUMN_NAME, COLUMN_TYPE,
        CHARACTER_MAXIMUM_LENGTH, IS_NULLABLE, COLUMN_DEFAULT, CHARACTER_SET_NAME,
        COLLATION_NAME, EXTRA, GENERATION_EXPRESSION, SRS_ID)
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
      UNION ALL
      SELECT TABLE_NAME, JSON_ARRAY('index', INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME,
        COLLATION, SUB_PART, INDEX_TYPE, IS_VISIBLE, EXPRESSION)
      FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()
      UNION ALL
      SELECT k.TABLE_NAME, JSON_ARRAY('fk',
        IF(k.TABLE_NAME = 'comments_v004_stage', REPLACE(k.CONSTRAINT_NAME,'fk_comments_probe_','fk_comments_'), k.CONSTRAINT_NAME),
        k.ORDINAL_POSITION, k.COLUMN_NAME, k.REFERENCED_TABLE_SCHEMA,
        IF(k.REFERENCED_TABLE_NAME = k.TABLE_NAME, '$self', k.REFERENCED_TABLE_NAME),
        k.REFERENCED_COLUMN_NAME, k.POSITION_IN_UNIQUE_CONSTRAINT,
        r.UNIQUE_CONSTRAINT_NAME, r.MATCH_OPTION, r.UPDATE_RULE, r.DELETE_RULE)
      FROM information_schema.KEY_COLUMN_USAGE k
      JOIN information_schema.REFERENTIAL_CONSTRAINTS r
        ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.TABLE_NAME = k.TABLE_NAME
        AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
      WHERE k.TABLE_SCHEMA = DATABASE()
      UNION ALL
      SELECT t.TABLE_NAME, JSON_ARRAY('check',
        IF(t.TABLE_NAME = 'comments_v004_stage', REPLACE(t.CONSTRAINT_NAME,'chk_comments_probe_','chk_comments_'), t.CONSTRAINT_NAME),
        t.ENFORCED, c.CHECK_CLAUSE)
      FROM information_schema.TABLE_CONSTRAINTS t
      JOIN information_schema.CHECK_CONSTRAINTS c
        ON c.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME = t.CONSTRAINT_NAME
      WHERE t.TABLE_SCHEMA = DATABASE() AND t.CONSTRAINT_TYPE = 'CHECK'
    )
    SELECT COUNT(*) INTO schema_diff FROM (
      SELECT CAST(spec AS BINARY) FROM metadata
      WHERE TABLE_NAME IN ('comments', 'comments_v004_stage')
      GROUP BY CAST(spec AS BINARY)
      HAVING SUM(TABLE_NAME = 'comments') <> SUM(TABLE_NAME = 'comments_v004_stage')
    ) AS differences;
    IF schema_diff <> 0 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '004: existing comments definition differs from the canonical schema';
    END IF;
    DROP TABLE IF EXISTS comments_v004_stage;
    SET owns_stage = FALSE;
    LEAVE migration;
  END IF;

  IF has_comments = 1 THEN
    START TRANSACTION;
    -- Load roots before replies. InnoDB checks foreign keys immediately.
    INSERT INTO comments_v004_stage (
      board_id, comment_id, thread_id, user_account_id, author_id, author_name, author_avatar,
      body, point_x, point_y, resolved, is_deleted, created_at_ms, edited_at_ms
    )
    SELECT b.id, c.comment_id, c.thread_id, c.user_account_id, c.author_id, c.author_name,
      c.author_avatar, c.body, c.point_x, c.point_y, c.resolved, c.is_deleted, c.created_at_ms, c.edited_at_ms
    FROM comments c JOIN workflows w ON w.id = c.board_id JOIN boards b ON b.id = w.board_id
    WHERE c.comment_id = c.thread_id;

    INSERT INTO comments_v004_stage (
      board_id, comment_id, thread_id, user_account_id, author_id, author_name, author_avatar,
      body, point_x, point_y, resolved, is_deleted, created_at_ms, edited_at_ms
    )
    SELECT b.id, c.comment_id, c.thread_id, c.user_account_id, c.author_id, c.author_name,
      c.author_avatar, c.body, c.point_x, c.point_y, c.resolved, c.is_deleted, c.created_at_ms, c.edited_at_ms
    FROM comments c JOIN workflows w ON w.id = c.board_id JOIN boards b ON b.id = w.board_id
    WHERE c.comment_id <> c.thread_id;

    IF (SELECT COUNT(*) FROM comments_v004_stage) <> (SELECT COUNT(*) FROM comments) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '004: migrated row count does not match original';
    END IF;
    -- With unique target keys and equal counts, every mapped source row
    -- matching once also proves there are no extra rows. Compare text as bytes
    -- (including spaces and case), and use NULL-safe equality for every field.
    SELECT COUNT(*) INTO mismatched_rows
    FROM comments c
    JOIN workflows w ON w.id = c.board_id JOIN boards b ON b.id = w.board_id
    LEFT JOIN comments_v004_stage m ON m.board_id = b.id AND m.comment_id = c.comment_id
    WHERE m.comment_id IS NULL OR NOT (
      CAST(m.board_id AS BINARY) <=> CAST(b.id AS BINARY)
      AND CAST(m.comment_id AS BINARY) <=> CAST(c.comment_id AS BINARY)
      AND CAST(m.thread_id AS BINARY) <=> CAST(c.thread_id AS BINARY)
      AND CAST(m.user_account_id AS BINARY) <=> CAST(c.user_account_id AS BINARY)
      AND CAST(m.author_id AS BINARY) <=> CAST(c.author_id AS BINARY)
      AND CAST(m.author_name AS BINARY) <=> CAST(c.author_name AS BINARY)
      AND CAST(m.author_avatar AS BINARY) <=> CAST(c.author_avatar AS BINARY)
      AND CAST(m.body AS BINARY) <=> CAST(c.body AS BINARY)
      AND m.point_x <=> c.point_x AND m.point_y <=> c.point_y
      AND m.resolved <=> c.resolved AND m.is_deleted <=> c.is_deleted
      AND m.created_at_ms <=> c.created_at_ms AND m.edited_at_ms <=> c.edited_at_ms
      AND CAST(m.root_comment_id AS BINARY) <=> CAST(c.root_comment_id AS BINARY)
      AND CAST(m.reply_root_id AS BINARY) <=> CAST(c.reply_root_id AS BINARY)
    );
    IF mismatched_rows <> 0 THEN
      SELECT mismatched_rows AS mismatched_comment_rows;
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '004: migrated row content or thread relation differs from original';
    END IF;
    COMMIT;
    RENAME TABLE comments TO comments_v003_backup, comments_v004_stage TO comments;
  ELSE
    RENAME TABLE comments_v004_stage TO comments;
  END IF;
  SET owns_stage = FALSE;
END$$
DELIMITER ;

-- Stored routines capture sql_mode at CREATE time. Use a strict mysql session.
CALL migrate_comments_v004();
DROP PROCEDURE migrate_comments_v004;
SET @comments_v004_ddl = NULL;

-- SIGNAL cannot be prepared in MySQL 8.4. Surface the original diagnostic,
-- then raise an ordinary SQL error after the routine has been dropped.
SELECT @comments_v004_failure AS comments_v004_error WHERE @comments_v004_failure IS NOT NULL;
SELECT CASE WHEN @comments_v004_failure IS NULL THEN '004 comments verified'
            ELSE (SELECT '004 comments failed' UNION ALL SELECT 'See comments_v004_error')
       END AS migration_status;
