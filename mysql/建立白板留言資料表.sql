USE overdrive;

CREATE TABLE IF NOT EXISTS comments (
  board_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  comment_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  thread_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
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

  root_comment_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin
    GENERATED ALWAYS AS (
      CASE WHEN comment_id = thread_id THEN comment_id ELSE NULL END
    ) STORED,
  reply_root_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin
    GENERATED ALWAYS AS (
      CASE WHEN comment_id <> thread_id THEN thread_id ELSE NULL END
    ) STORED,

  PRIMARY KEY (board_id, comment_id),
  UNIQUE KEY uq_comments_board_root (board_id, root_comment_id),
  KEY idx_comments_reply_root (board_id, reply_root_id),
  KEY idx_comments_thread_order (board_id, thread_id, created_at_ms, comment_id),
  KEY idx_comments_user_account (user_account_id),

  CONSTRAINT chk_comments_deleted_flag
    CHECK (is_deleted IN (0, 1)),
  CONSTRAINT chk_comments_deleted_body
    CHECK (is_deleted = 0 OR OCTET_LENGTH(body) = 0),
  CONSTRAINT chk_comments_thread_fields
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

  CONSTRAINT fk_comments_workflow
    FOREIGN KEY (board_id) REFERENCES workflows (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_comments_user_account
    FOREIGN KEY (user_account_id) REFERENCES user_accounts (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT fk_comments_thread_root
    FOREIGN KEY (board_id, reply_root_id)
    REFERENCES comments (board_id, root_comment_id)
) ENGINE = InnoDB
  DEFAULT CHARACTER SET = utf8mb4
  COLLATE = utf8mb4_0900_bin;
