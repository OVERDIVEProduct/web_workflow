USE overdrive;

CREATE TABLE IF NOT EXISTS user_accounts (
  id CHAR(36) NOT NULL,
  email VARCHAR(254) NOT NULL,
  display_name VARCHAR(40) NOT NULL,
  password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
  google_sub VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
  google_verified_at DATETIME NULL,
  avatar_data MEDIUMBLOB NULL,
  avatar_mime_type VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_user_accounts_email (email),
  UNIQUE KEY uq_user_accounts_google_sub (google_sub)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS account_sessions (
  token_hash BINARY(32) NOT NULL,
  user_account_id CHAR(36) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  PRIMARY KEY (token_hash),
  KEY ix_account_sessions_user_expiry (user_account_id, expires_at),
  CONSTRAINT fk_account_sessions_user
    FOREIGN KEY (user_account_id) REFERENCES user_accounts (id) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
