-- Offline S07 -> S08. Run via migrateS08.js only, with backup and explicit identity mapping.
CREATE TABLE board_invitations (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  board_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  invited_user_id CHAR(36) NOT NULL,
  email_snapshot VARCHAR(254) NOT NULL,
  invited_by_user_id CHAR(36) NULL,
  role VARCHAR(16) NOT NULL,
  status VARCHAR(16) NOT NULL,
  origin VARCHAR(16) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NULL,
  responded_at DATETIME(3) NULL,
  verification_deferred_at DATETIME(3) NULL,
  pending_slot TINYINT UNSIGNED NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_board_invite_source (id, board_id, invited_user_id),
  UNIQUE KEY uq_board_invite_pending (board_id, invited_user_id, pending_slot),
  KEY ix_board_invite_inbox (invited_user_id, status, expires_at),
  KEY ix_board_invite_board (board_id, created_at),
  CONSTRAINT fk_board_invitation_board FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
  CONSTRAINT fk_board_invitation_recipient FOREIGN KEY (invited_user_id) REFERENCES user_accounts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_board_invitation_sender FOREIGN KEY (invited_by_user_id) REFERENCES user_accounts(id) ON DELETE RESTRICT,
  CONSTRAINT ck_board_invite_pending_slot CHECK (pending_slot IS NULL OR pending_slot = 1)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE board_members (
  board_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id CHAR(36) NOT NULL,
  source_invitation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  role VARCHAR(16) NOT NULL,
  granted_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  revoked_at DATETIME(3) NULL,
  PRIMARY KEY (board_id, user_id),
  KEY ix_board_members_user (user_id, revoked_at),
  KEY ix_board_members_invite (source_invitation_id, board_id, user_id),
  CONSTRAINT fk_board_member_board FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
  CONSTRAINT fk_board_member_user FOREIGN KEY (user_id) REFERENCES user_accounts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_board_member_invite FOREIGN KEY (source_invitation_id, board_id, user_id) REFERENCES board_invitations(id, board_id, invited_user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE board_member_rules (
  board_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id CHAR(36) NOT NULL,
  is_allowed TINYINT UNSIGNED NOT NULL DEFAULT 0,
  role_override VARCHAR(16) NULL,
  PRIMARY KEY (board_id, user_id),
  KEY ix_board_rules_user (user_id),
  CONSTRAINT fk_board_rule_board FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
  CONSTRAINT fk_board_rule_user FOREIGN KEY (user_id) REFERENCES user_accounts(id) ON DELETE RESTRICT,
  CONSTRAINT ck_board_rule_nonempty CHECK ((is_allowed = 0 OR is_allowed = 1) AND (is_allowed = 1 OR role_override IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
