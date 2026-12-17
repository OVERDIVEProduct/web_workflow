-- Isolated S10.15 candidate only. Stop writers and restore a verified S09 backup
-- into a disposable schema before applying. Existing access settings remain.
ALTER TABLE boards
  ADD COLUMN access_mode VARCHAR(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  ADD CONSTRAINT ck_boards_access_mode
    CHECK (access_mode IS NULL OR access_mode IN ('團隊成員皆可存取','僅限指定成員'));

UPDATE boards b JOIN board_access_settings s ON s.board_id=b.id
SET b.access_mode=s.access_mode,b.updated_at=b.updated_at;
