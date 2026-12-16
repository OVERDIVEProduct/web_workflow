// Explicit administrator migration only. Moved from S02 server.js; never imported by runtime.
export async function repairLegacyAccountSchema(pool) {
  const [columns] = await pool.query(
    `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_TYPE, COLLATION_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_accounts'`,
  );
  const byName = new Map(columns.map((column) => [column.COLUMN_NAME, column]));
  if (!byName.has("google_sub")) {
    await pool.query(
      "ALTER TABLE user_accounts ADD COLUMN google_sub VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL",
    );
  }
  const [indexes] = await pool.query(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_accounts' AND INDEX_NAME = 'uq_user_accounts_google_sub'`,
  );
  if (indexes.length === 0) {
    await pool.query(
      "ALTER TABLE user_accounts ADD UNIQUE KEY uq_user_accounts_google_sub (google_sub)",
    );
  }
  const password = byName.get("password_hash");
  if (!password || password.COLUMN_TYPE !== "varchar(255)" || password.COLLATION_NAME !== "ascii_bin") throw new Error("Unexpected legacy password_hash definition; review manually.");
  if (password.IS_NULLABLE === "NO") {
    await pool.query(
      "ALTER TABLE user_accounts MODIFY password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL",
    );
  }
  if (!byName.has("avatar_data"))
    await pool.query(
      "ALTER TABLE user_accounts ADD COLUMN avatar_data MEDIUMBLOB NULL",
    );
  if (!byName.has("avatar_mime_type")) {
    await pool.query(
      "ALTER TABLE user_accounts ADD COLUMN avatar_mime_type VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL",
    );
  }
  if (!byName.has('google_verified_at')) {
    await pool.query('ALTER TABLE user_accounts ADD COLUMN google_verified_at DATETIME NULL');
  }
  const [workflowColumns] = await pool.query(
    `SELECT COLUMN_NAME, COLUMN_TYPE, COLLATION_NAME, IS_NULLABLE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workflows' AND COLUMN_NAME = 'owner_account_id'`,
  );
  if (workflowColumns.length === 0) {
    await pool.query('ALTER TABLE workflows ADD COLUMN owner_account_id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL AFTER id');
  }
  if (workflowColumns.length) {
    const owner = workflowColumns[0];
    if (owner.COLUMN_TYPE !== 'char(36)' || owner.COLLATION_NAME !== 'utf8mb4_bin') throw new Error('Unexpected legacy workflows.owner_account_id definition; review manually.');
    if (owner.IS_NULLABLE === 'NO') await pool.query('ALTER TABLE workflows MODIFY owner_account_id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL');
  }
  const [workflowIndexes] = await pool.query(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workflows' AND INDEX_NAME = 'ix_workflows_owner'`,
  );
  if (workflowIndexes.length === 0) {
    await pool.query('ALTER TABLE workflows ADD KEY ix_workflows_owner (owner_account_id)');
  }
  const [workflowForeignKeys] = await pool.query(
    `SELECT CONSTRAINT_NAME FROM information_schema.REFERENTIAL_CONSTRAINTS
     WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'workflows' AND CONSTRAINT_NAME = 'fk_workflows_owner'`,
  );
  if (workflowForeignKeys.length === 0) {
    await pool.query('ALTER TABLE workflows ADD CONSTRAINT fk_workflows_owner FOREIGN KEY (owner_account_id) REFERENCES user_accounts (id) ON DELETE CASCADE');
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS account_sessions (
      token_hash BINARY(32) NOT NULL,
      user_account_id CHAR(36) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME NOT NULL,
      PRIMARY KEY (token_hash),
      KEY ix_account_sessions_user_expiry (user_account_id, expires_at),
      CONSTRAINT fk_account_sessions_user
        FOREIGN KEY (user_account_id) REFERENCES user_accounts (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS account_login_verifications (
      id CHAR(36) NOT NULL,
      user_account_id CHAR(36) NOT NULL,
      email VARCHAR(254) NOT NULL,
      code_hash BINARY(32) NOT NULL,
      attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
      expires_at DATETIME NOT NULL,
      consumed_at DATETIME NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY ix_login_verifications_user_expiry (user_account_id, expires_at),
      CONSTRAINT fk_login_verifications_user
        FOREIGN KEY (user_account_id) REFERENCES user_accounts (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin
  `);
}

export async function backfillLegacyVerification(pool) {
  await pool.query(`
    UPDATE user_accounts ua
    JOIN (
      SELECT user_account_id, MIN(consumed_at) AS verified_at
      FROM account_login_verifications
      WHERE consumed_at IS NOT NULL
      GROUP BY user_account_id
    ) verified ON verified.user_account_id = ua.id
    SET ua.google_verified_at = COALESCE(ua.google_verified_at, verified.verified_at)
    WHERE ua.google_verified_at IS NULL
  `);
}
