-- S05 managed migration. DO NOT SOURCE directly: run apps/api/scripts/migrateS05.js.
-- The administrator tool validates S04 ledger, identity matches and backup before DDL.
ALTER TABLE teams ADD COLUMN owner_user_id CHAR(36) NULL;
ALTER TABLE team_members ADD COLUMN user_id CHAR(36) NULL;
UPDATE teams t JOIN user_accounts u ON LOWER(TRIM(u.email))=LOWER(TRIM(t.owner_email)) SET t.owner_user_id=u.id;
UPDATE team_members m JOIN user_accounts u ON LOWER(TRIM(u.email))=LOWER(TRIM(m.email)) SET m.user_id=u.id;
INSERT INTO team_members(team_id,email,role,user_id) SELECT t.id,LOWER(u.email),'擁有者',u.id FROM teams t JOIN user_accounts u ON u.id=t.owner_user_id LEFT JOIN team_members m ON m.team_id=t.id AND m.user_id=t.owner_user_id WHERE m.user_id IS NULL;
ALTER TABLE teams MODIFY COLUMN owner_user_id CHAR(36) NOT NULL, ADD KEY ix_teams_owner_user(owner_user_id), ADD CONSTRAINT fk_teams_owner_user FOREIGN KEY(owner_user_id) REFERENCES user_accounts(id) ON DELETE RESTRICT;
ALTER TABLE team_members MODIFY COLUMN user_id CHAR(36) NOT NULL, ADD UNIQUE KEY uq_team_members_user(team_id,user_id), ADD KEY ix_team_members_user(user_id), ADD CONSTRAINT fk_team_members_user FOREIGN KEY(user_id) REFERENCES user_accounts(id) ON DELETE RESTRICT;
ALTER TABLE projects DROP FOREIGN KEY fk_projects_team, ADD CONSTRAINT fk_projects_team FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE RESTRICT;
CREATE TABLE IF NOT EXISTS team_invitations (
  id CHAR(36) NOT NULL,
  team_id CHAR(36) NOT NULL,
  invited_by_user_id CHAR(36) NOT NULL,
  invited_user_id CHAR(36) NULL,
  invitee_email VARCHAR(254) NOT NULL,
  role VARCHAR(24) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME(3) NULL,
  responded_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY ix_team_invite_team_email (team_id,invitee_email,status),
  KEY ix_team_invite_recipient (invited_user_id,status),
  KEY ix_team_invite_email (invitee_email,status),
  KEY ix_team_invite_sender (invited_by_user_id),
  CONSTRAINT fk_team_invite_team FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  CONSTRAINT fk_team_invite_sender FOREIGN KEY (invited_by_user_id) REFERENCES user_accounts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_team_invite_recipient FOREIGN KEY (invited_user_id) REFERENCES user_accounts(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
