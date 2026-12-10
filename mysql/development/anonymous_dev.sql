-- V4.1 anonymous development attribution adjustment.
-- Enables Board rows without inventing a user_accounts identity. Apply only
-- after reviewing/backing up the existing overdrive development database.
-- All existing values and foreign keys remain unchanged.
USE overdrive;

ALTER TABLE boards
  MODIFY COLUMN created_by_user_id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL;
