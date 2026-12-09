-- 在已建立 user_accounts 的資料庫執行。程式不會自動對既有資料庫執行 DDL。
CREATE TABLE IF NOT EXISTS orders (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_account_id CHAR(36) NOT NULL,
  idempotency_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  total_amount INT UNSIGNED NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'TWD',
  environment VARCHAR(10) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending_payment',
  paid_attempt_id CHAR(36) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at TIMESTAMP NULL,
  UNIQUE KEY uq_orders_request (user_account_id, idempotency_key),
  CONSTRAINT fk_orders_account FOREIGN KEY (user_account_id) REFERENCES user_accounts(id),
  CONSTRAINT ck_orders_amount CHECK (total_amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS order_items (
  order_id CHAR(36) NOT NULL PRIMARY KEY,
  product_id VARCHAR(80) NOT NULL,
  product_name VARCHAR(200) NOT NULL,
  unit_price INT UNSIGNED NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  CONSTRAINT fk_items_order FOREIGN KEY (order_id) REFERENCES orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS payment_attempts (
  sequence BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,
  id CHAR(36) NOT NULL PRIMARY KEY,
  order_id CHAR(36) NOT NULL,
  environment VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  merchant_id VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  merchant_trade_no VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  trade_no VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL,
  amount INT UNSIGNED NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending',
  checkout_fields JSON NOT NULL,
  rtn_code VARCHAR(20) NULL,
  payment_type VARCHAR(50) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_attempt_trade (environment, merchant_id, merchant_trade_no),
  UNIQUE KEY uq_ecpay_trade (environment, merchant_id, trade_no),
  KEY ix_attempt_order (order_id, created_at),
  CONSTRAINT fk_attempt_order FOREIGN KEY (order_id) REFERENCES orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS payment_notifications (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  attempt_id CHAR(36) NOT NULL,
  outcome VARCHAR(32) NOT NULL,
  payload JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_notification_attempt FOREIGN KEY (attempt_id) REFERENCES payment_attempts(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS payment_jobs (
  attempt_id CHAR(36) NOT NULL PRIMARY KEY,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  available_at DATETIME NOT NULL,
  lease_token CHAR(36) NULL,
  last_error VARCHAR(200) NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY ix_payment_jobs_due (status, available_at),
  CONSTRAINT fk_job_attempt FOREIGN KEY (attempt_id) REFERENCES payment_attempts(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
