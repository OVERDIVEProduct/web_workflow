-- Run only through migrateS06.js after backup and review. Legacy projects default Private until reviewed.
ALTER TABLE projects ADD COLUMN owner_user_id CHAR(36) NULL, ADD COLUMN visibility VARCHAR(16) NOT NULL DEFAULT 'Private', ADD KEY ix_projects_owner(owner_user_id), ADD CONSTRAINT fk_projects_owner FOREIGN KEY(owner_user_id) REFERENCES user_accounts(id) ON DELETE RESTRICT;
CREATE TABLE IF NOT EXISTS project_members (
  project_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  role VARCHAR(24) NOT NULL,
  source VARCHAR(16) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (project_id,user_id),
  KEY ix_project_members_user (user_id),
  CONSTRAINT fk_project_members_project FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT fk_project_members_user FOREIGN KEY (user_id) REFERENCES user_accounts(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
ALTER TABLE team_invitations ADD COLUMN verification_deferred_at DATETIME(3) NULL;
