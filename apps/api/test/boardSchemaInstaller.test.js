import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');

test('Board SQL installer preserves required migrations in order and excludes optional operations', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('scripts/database/build-board-schema-sql.mjs', root)), '--check']);
  const installer = read('mysql/internal/legacy/board_schema_install.sql');
  const names = [...installer.matchAll(/^-- ===== (.+\.sql) =====$/gm)].map((match) => match[1]);
  assert.deepEqual(names, [
    'migrations/001_board_persistence.sql',
    'migrations/002_anonymous_sessions.sql',
    'migrations/003_board_guest_access.sql',
    'migrations/004_team_project_access.sql',
    'migrations/005_board_team_permissions.sql',
    'migrations/006_board_team_guest_invitations.sql',
  'migrations/007_board_favorites.sql',
    'migrations/007_comments.sql',
    'migrations/008_board_comment_projection_state.sql',
  ]);
  for (const name of names) {
    assert.ok(installer.includes(read(`mysql/${name}`).trimEnd()));
  }
  assert.doesNotMatch(installer, /^\s*(?:DROP\s+(?:DATABASE|USER)|DROP\s+TABLE(?!\s+IF EXISTS comments_v004_stage;)|TRUNCATE|DELETE|INSERT(?!\s+INTO comments_v004_stage\s*\()|GRANT|CREATE\s+(?:USER|DATABASE))\b/im);
  assert.doesNotMatch(installer, /ALTER TABLE boards\s+MODIFY COLUMN created_by_user_id/i);
  const compose = read('infra/compose.yaml');
  assert.doesNotMatch(compose, /board_schema_install\.sql/);
  assert.match(compose, /source: \.\.\/mysql\/OVERDRIVE_V4\.2_S13_全新資料庫初始化\.sql/);
  for (const name of names) assert.ok(!compose.includes(`../mysql/${name}`), `legacy migration must not also run: ${name}`);
});
