-- Per-account board favorites. Apply after the board and account tables exist.
USE overdrive;

CREATE TABLE IF NOT EXISTS board_favorites (
  user_account_id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  board_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_account_id, board_id),
  KEY ix_board_favorites_board (board_id),
  CONSTRAINT fk_board_favorites_user FOREIGN KEY (user_account_id)
    REFERENCES user_accounts (id) ON DELETE CASCADE,
  CONSTRAINT fk_board_favorites_board FOREIGN KEY (board_id)
    REFERENCES boards (id) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
