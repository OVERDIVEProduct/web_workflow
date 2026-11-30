USE overdrive;

CREATE TABLE IF NOT EXISTS user_accounts (
  id CHAR(36) NOT NULL,
  email VARCHAR(254) NOT NULL,
  display_name VARCHAR(40) NOT NULL,
  password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_user_accounts_email (email)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
