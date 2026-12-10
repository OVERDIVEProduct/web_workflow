-- Apply manually after S2, to the selected development database only.
-- Invitation tokens are stored as SHA-256 hashes; no changes to existing rows.
CREATE TABLE IF NOT EXISTS board_guest_invites (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  board_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  token_hash BINARY(32) NOT NULL UNIQUE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at DATETIME(3) NOT NULL,
  revoked_at DATETIME(3) NULL,
  KEY ix_guest_invites_board (board_id, expires_at),
  UNIQUE KEY uq_guest_invite_board (id, board_id),
  CONSTRAINT fk_guest_invite_board FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS board_guest_grants (
  board_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  invite_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  anonymous_session_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (board_id, invite_id, anonymous_session_id),
  KEY ix_guest_grant_session (anonymous_session_id, board_id),
  CONSTRAINT fk_guest_grant_invite FOREIGN KEY (invite_id, board_id) REFERENCES board_guest_invites(id, board_id) ON DELETE CASCADE,
  CONSTRAINT fk_guest_grant_session FOREIGN KEY (anonymous_session_id) REFERENCES anonymous_sessions(id) ON DELETE CASCADE
) ENGINE=InnoDB;
