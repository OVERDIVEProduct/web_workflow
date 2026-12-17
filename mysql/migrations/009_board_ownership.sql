-- Offline S06 -> S07 only, through migrateS07.js after verified backup and review.
ALTER TABLE boards ADD COLUMN owner_user_id CHAR(36) NULL, ADD COLUMN direct_team_id CHAR(36) NULL;
UPDATE boards SET owner_user_id=created_by_user_id WHERE project_id IS NULL AND direct_team_id IS NULL;
ALTER TABLE boards MODIFY COLUMN project_id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  ADD KEY ix_boards_owner_updated (owner_user_id,updated_at), ADD KEY ix_boards_team_updated (direct_team_id,updated_at),
  ADD CONSTRAINT fk_boards_owner FOREIGN KEY (owner_user_id) REFERENCES user_accounts(id),
  ADD CONSTRAINT fk_boards_direct_team FOREIGN KEY (direct_team_id) REFERENCES teams(id),
  ADD CONSTRAINT fk_boards_project FOREIGN KEY (project_id) REFERENCES projects(id),
  ADD CONSTRAINT ck_boards_ownership CHECK ((project_id IS NULL AND direct_team_id IS NULL AND (owner_user_id IS NOT NULL OR created_by_user_id IS NULL)) OR (owner_user_id IS NULL AND ((project_id IS NULL AND direct_team_id IS NOT NULL) OR (project_id IS NOT NULL AND direct_team_id IS NULL))));
