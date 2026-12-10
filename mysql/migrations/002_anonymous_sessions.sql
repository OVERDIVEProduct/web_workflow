-- S2: additive migration. Select the intended development database first.
-- The optional anonymous-dev owner-column adjustment is not required for guest sessions.
-- No fake user accounts, no changes to existing boards or account sessions.
CREATE TABLE IF NOT EXISTS anonymous_sessions (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  token_hash BINARY(32) NOT NULL,
  display_name VARCHAR(40) NOT NULL,
  color CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL,
  last_seen_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  absolute_expires_at DATETIME(3) NOT NULL,
  revoked_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_anonymous_sessions_token (token_hash),
  KEY ix_anonymous_sessions_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
