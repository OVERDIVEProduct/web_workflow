"""Run with python3 and a local mysql:8.4 image. Creates its own disposable MySQL server."""

from pathlib import Path
import subprocess
import time
from uuid import uuid4
base = Path(__file__).resolve().parents[1]
# Original deployed shape, used only as a fixture inside the disposable container.
legacy = r'''
USE overdrive;

CREATE TABLE IF NOT EXISTS comments (
  board_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  comment_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  thread_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_account_id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  author_id VARCHAR(128) NOT NULL,
  author_name TEXT NOT NULL,
  author_avatar MEDIUMTEXT NULL,
  body MEDIUMTEXT NOT NULL,
  point_x DOUBLE NULL,
  point_y DOUBLE NULL,
  resolved TINYINT UNSIGNED NULL,
  is_deleted TINYINT UNSIGNED NOT NULL DEFAULT 0,
  created_at_ms BIGINT UNSIGNED NOT NULL,
  edited_at_ms BIGINT UNSIGNED NULL,

  root_comment_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin
    GENERATED ALWAYS AS (
      CASE WHEN comment_id = thread_id THEN comment_id ELSE NULL END
    ) STORED,
  reply_root_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin
    GENERATED ALWAYS AS (
      CASE WHEN comment_id <> thread_id THEN thread_id ELSE NULL END
    ) STORED,

  PRIMARY KEY (board_id, comment_id),
  UNIQUE KEY uq_comments_board_root (board_id, root_comment_id),
  KEY idx_comments_reply_root (board_id, reply_root_id),
  KEY idx_comments_thread_order (board_id, thread_id, created_at_ms, comment_id),
  KEY idx_comments_user_account (user_account_id),

  CONSTRAINT chk_comments_deleted_flag
    CHECK (is_deleted IN (0, 1)),
  CONSTRAINT chk_comments_deleted_body
    CHECK (is_deleted = 0 OR OCTET_LENGTH(body) = 0),
  CONSTRAINT chk_comments_thread_fields
    CHECK (
      (
        comment_id = thread_id
        AND point_x IS NOT NULL
        AND point_y IS NOT NULL
        AND resolved IS NOT NULL
        AND resolved IN (0, 1)
      )
      OR
      (
        comment_id <> thread_id
        AND point_x IS NULL
        AND point_y IS NULL
        AND resolved IS NULL
      )
    ),

  CONSTRAINT fk_comments_workflow
    FOREIGN KEY (board_id) REFERENCES workflows (id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_comments_user_account
    FOREIGN KEY (user_account_id) REFERENCES user_accounts (id)
    ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT fk_comments_thread_root
    FOREIGN KEY (board_id, reply_root_id)
    REFERENCES comments (board_id, root_comment_id)
) ENGINE = InnoDB
  DEFAULT CHARACTER SET = utf8mb4
  COLLATE = utf8mb4_0900_bin;
'''
fresh = (base/'建立資料庫.sql').read_text() + (base/'建立註冊帳號資料表.sql').read_text()
installer = (base/'internal/legacy/board_schema_install.sql').read_text()
migration = (base/'migrations/007_comments.sql').read_text()
container = 'comments-v004-test-' + uuid4().hex


def run(sql, error=None):
    p = subprocess.run(['docker','exec','-i',container,'mysql','--batch','--skip-column-names','--default-character-set=utf8mb4'], input=sql, text=True, capture_output=True)
    if error:
        assert p.returncode and error in (p.stdout + p.stderr), (p.stdout, p.stderr)
    else:
        assert p.returncode == 0, (p.stdout, p.stderr)
    return p.stdout.strip()
def db(sql, error=None): return run('USE overdrive;\n'+sql,error)
def check(label, condition):
    assert condition, label
    print('PASS', label, flush=True)
def reset(schema):
    run('DROP DATABASE IF EXISTS overdrive;\n'+fresh+schema)
def query(sql): return db(sql)
def inserts(board, id, thread=None, user=None, deleted=0, body='test'):
    thread = thread or id
    coords = '0,1,1' if id == thread else 'NULL,NULL,NULL'
    member = f"'{user}'" if user else 'NULL'
    return f"""INSERT INTO comments (board_id, comment_id, thread_id, user_account_id, author_id, author_name, author_avatar, body, point_x, point_y, resolved, is_deleted, created_at_ms, edited_at_ms)
       VALUES ('{board}','{id}','{thread}',{member},'guest:origin','留言者','avatar','{body}',{coords},{deleted},12345,67890);"""
def seed():
    db("""INSERT INTO user_accounts (id,email,display_name) VALUES ('owner','owner@example.invalid','owner'),('member','member@example.invalid','member');
    INSERT INTO boards (id,created_by_user_id,metadata_json) VALUES ('new-Board','owner','{}'),('second','owner','{}');
    INSERT INTO workflows (id,board_id,graph_json) VALUES ('legacy-ID','new-Board','{}'),('unmapped',NULL,'{}');""")
def count(): return query('SELECT COUNT(*) FROM comments;')
def reject(label, sql, err):
    db(sql,err)
    check(label,True)


def test_migration():
    version = run('SELECT VERSION()')
    assert version.startswith('8.4.'), version
    print('MySQL', version)
    reset(installer)
    check('fresh sequential installer',query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE table_schema='overdrive' AND table_name='comments'")=='16')
    reset(installer.split('-- ===== migrations/007_comments.sql =====')[0])
    run(migration)
    check('existing boards without comments', count()=='0')
    reset(installer.split('-- ===== migrations/007_comments.sql =====')[0]+legacy)
    run(migration)
    check('empty legacy upgrade',count()=='0')
    reset(installer.split('-- ===== migrations/007_comments.sql =====')[0]+legacy)
    seed()
    uuid='01234567-89ab-cdef-0123-456789abcdef'
    longid='x'*128
    db(inserts('legacy-ID',uuid,user='member',body='原文 📝')+inserts('legacy-ID','reply',uuid,deleted=1,body=''))
    run(migration)
    check('populated legacy preserves metadata, generated links and real mapping',query("SELECT COUNT(*) FROM comments WHERE board_id='new-Board' AND author_id='guest:origin' AND author_name='留言者' AND author_avatar='avatar' AND created_at_ms=12345 AND edited_at_ms=67890 AND ((root_comment_id=thread_id AND body='原文 📝' AND resolved=1 AND user_account_id='member') OR (reply_root_id=thread_id AND is_deleted=1 AND body='' AND resolved IS NULL))")=='2' and query('SELECT COUNT(*) FROM comments_v003_backup')=='2')
    run(installer)
    check('re-run with live data and backup',count()=='2')
    db(inserts('new-Board',longid)+inserts('new-Board','long-reply',longid))
    check('36 and 128 character IDs',query("SELECT GROUP_CONCAT(DISTINCT CHAR_LENGTH(comment_id) ORDER BY CHAR_LENGTH(comment_id)) FROM comments")=='5,10,36,128')
    reject('same board duplicate',inserts('new-Board',uuid),'1062')
    db(inserts('second',uuid))
    check('same ID across boards',query(f"SELECT COUNT(*) FROM comments WHERE comment_id='{uuid}'")=='2')
    reject('nonexistent board FK',inserts('unknown','new'),'1452')
    reject('nonexistent member FK',inserts('second','new',user='unknown'),'1452')
    reject('cross-board reply',inserts('second','cross',longid),'1452')
    reject('deleted body CHECK',inserts('second','deleted',deleted=1),'3819')
    reject('invalid deleted flag CHECK',inserts('second','deleted',deleted=2,body=''),'3819')
    reject('missing root geometry CHECK',inserts('second','badroot').replace(',0,1,1,', ',NULL,1,1,'),'3819')
    db("UPDATE boards SET deleted_at=CURRENT_TIMESTAMP WHERE id='second'")
    check('soft-deleted board retains comments',query("SELECT COUNT(*) FROM comments WHERE board_id='second'")=='1')
    reject('hard delete with comments RESTRICT',"DELETE FROM boards WHERE id='second'",'1451')
    db("DELETE FROM user_accounts WHERE id='member'")
    check('member deletion retains authorship and clears FK', query(f"SELECT COUNT(*) FROM comments WHERE comment_id='{uuid}' AND board_id='new-Board' AND user_account_id IS NULL AND author_id='guest:origin'")=='1')
    reset(installer.split('-- ===== migrations/007_comments.sql =====')[0]+legacy)
    seed()
    db(inserts('unmapped','root'))
    reject('unmapped legacy board',migration,'legacy comments failed preflight')
    check('failed migration retains original and creates no staging table',count()=='1' and query("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='overdrive' AND TABLE_NAME IN ('comments_v003_backup','comments_v004_stage')")=='0')
    db("UPDATE workflows SET board_id='second' WHERE id='unmapped';")
    run(migration)
    check('rerun after correcting legacy mapping',query('SELECT board_id FROM comments')=='second')
    reset(installer.split('-- ===== migrations/007_comments.sql =====')[0]+legacy)
    seed()
    db('SET FOREIGN_KEY_CHECKS=0;'+inserts('legacy-ID','orphan','missing')+inserts('legacy-ID','bad-user',user='nonexistent')+inserts('legacy-ID',''))
    reject('orphan reply, invalid ID and dangling member',migration,'legacy comments failed preflight')
    check('anomalous rows retained',count()=='3')
    reset(installer.split('-- ===== migrations/007_comments.sql =====')[0]+legacy)
    seed()
    db("""ALTER TABLE workflows ADD KEY test_board_index (board_id);
    ALTER TABLE workflows DROP INDEX uq_workflows_board_id;
    INSERT INTO workflows (id,board_id,graph_json) VALUES ('duplicate-map','new-Board','{}');"""+inserts('legacy-ID','same')+inserts('duplicate-map','same'))
    reject('conversion collision',migration,'legacy comments failed preflight')
    check('conversion collision retains both original rows',count()=='2')
    reset(installer.split('-- ===== migrations/007_comments.sql =====')[0]+legacy)
    seed()
    db(inserts('legacy-ID','original'))
    run(migration)
    db("RENAME TABLE comments TO comments_v004_failed, comments_v003_backup TO comments;")
    check('atomic manual rollback restores original table',query('SELECT board_id FROM comments')=='legacy-ID' and query('SELECT board_id FROM comments_v004_failed')=='new-Board')
    reset(installer)
    seed()
    longboard='B'*128
    db(f"INSERT INTO boards (id,created_by_user_id,metadata_json) VALUES ('{longboard}','owner','{{}}');"+inserts(longboard,longid)+inserts(longboard,'reply',longid))
    check('128 character board, root, thread and reply reference',query(f"SELECT COUNT(*) FROM comments WHERE board_id='{longboard}' AND CHAR_LENGTH(thread_id)=128 AND (CHAR_LENGTH(root_comment_id)=128 OR CHAR_LENGTH(reply_root_id)=128)")=='2')

    def no_artifacts():
        return query("""SELECT
          (SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA='overdrive' AND ROUTINE_NAME='migrate_comments_v004'),
          (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='overdrive' AND TABLE_NAME IN ('comments_v004_stage','comments_v003_backup'));""") == '0\t0'

    legacy_schema = installer.split('-- ===== migrations/007_comments.sql =====')[0] + legacy
    reset(legacy_schema)
    seed()
    db(inserts('legacy-ID','root',user='member') + inserts('legacy-ID','other') + inserts('legacy-ID','reply','root'))
    snapshot = query('SELECT * FROM comments ORDER BY board_id,comment_id')
    for column, changed in {
        'body': "body=CONCAT(body,' ')",
        'author id': "author_id='changed'",
        'author name': "author_name='changed'",
        'author avatar NULL': "author_avatar=NULL",
        'member NULL': "user_account_id=NULL",
        'created timestamp': "created_at_ms=created_at_ms+1",
        'edited timestamp NULL': "edited_at_ms=NULL",
        'coordinate': "point_x=point_x+0.5",
        'resolved': "resolved=0",
        'deletion flag': "is_deleted=1,body=''",
        'changed case of ID': "comment_id='Root',thread_id='Root'",
        'different valid root': "thread_id='other'",
    }.items():
        target = 'reply' if column in ('different valid root', 'changed case of ID') else 'root'
        if column == 'changed case of ID':
            changed = "comment_id='Reply'"
        fault_sql = f"UPDATE comments_v004_stage SET {changed} WHERE comment_id='{target}';"
        broken_copy = migration.replace('    IF (SELECT COUNT(*) FROM comments_v004_stage)', '    '+fault_sql+'\n    IF (SELECT COUNT(*) FROM comments_v004_stage)')
        reject('copy comparison rejects ' + column, broken_copy, 'row content or thread relation differs')
        check('preserves original and cleans up after ' + column,
              no_artifacts() and query('SELECT * FROM comments ORDER BY board_id,comment_id') == snapshot)

    for label, fault_sql in {
        'missing row': "DELETE FROM comments_v004_stage WHERE comment_id='reply';",
        'extra row': inserts('new-Board','extra').replace('INSERT INTO comments', 'INSERT INTO comments_v004_stage'),
    }.items():
        reject(label, migration.replace('    IF (SELECT COUNT(*) FROM comments_v004_stage)', '    '+fault_sql+'\n    IF (SELECT COUNT(*) FROM comments_v004_stage)'), 'row count does not match')
        check('preserves original and cleans up after ' + label, no_artifacts() and query('SELECT * FROM comments ORDER BY board_id,comment_id') == snapshot)

    reject('copy constraint failure', migration.replace('c.resolved, c.is_deleted, c.created_at_ms', 'c.resolved, 2, c.created_at_ms', 1), '3819')
    check('copy constraint failure cleans up', no_artifacts() and query('SELECT * FROM comments ORDER BY board_id,comment_id') == snapshot)
    run(migration)
    check('complete retry succeeds with original data', count() == '3')

    for label, fragment, replacement in [
        ('field type', 'edited_at_ms BIGINT UNSIGNED NULL', 'edited_at_ms INT UNSIGNED NULL'),
        ('generated expression', 'THEN comment_id ELSE NULL END', 'THEN thread_id ELSE NULL END'),
        ('index order', '(board_id, thread_id, created_at_ms, comment_id)', '(board_id, thread_id, comment_id, created_at_ms)'),
        ('foreign key action', 'ON DELETE SET NULL ON UPDATE RESTRICT', 'ON DELETE RESTRICT ON UPDATE RESTRICT'),
        ('CHECK expression', 'CHECK (is_deleted IN (0, 1))', 'CHECK (is_deleted IN (0, 1, 2))'),
        ('CHECK enforcement', 'CHECK (is_deleted IN (0, 1))', 'CHECK (is_deleted IN (0, 1)) NOT ENFORCED'),
    ]:
        reset(installer.replace(fragment, replacement))
        seed()
        db(inserts('new-Board','root'))
        original_ddl = query('SHOW CREATE TABLE comments')
        reject('schema guard rejects ' + label, migration, 'definition differs')
        check('schema and data retained for ' + label, no_artifacts() and count() == '1' and query('SHOW CREATE TABLE comments') == original_ddl)

    reset(legacy_schema)
    seed()
    db(inserts('unmapped','root'))
    reject('preflight nonzero', migration, 'legacy comments failed preflight')
    check('preflight cleaned procedure and scratch table', no_artifacts() and count() == '1')
    db('CREATE PROCEDURE migrate_comments_v004() SELECT 12345 AS sentinel;')
    reject('unknown routine collision', migration, 'already exists')
    check('unknown procedure retained', query('CALL migrate_comments_v004()') == '12345')
    db('DROP PROCEDURE migrate_comments_v004; CREATE TABLE comments_v004_stage (sentinel INT); INSERT INTO comments_v004_stage VALUES (42);')
    reject('unknown staging collision', migration, 'unfinished staging table')
    check('unknown staging retained and owned routine removed',
          query('SELECT sentinel FROM comments_v004_stage') == '42' and
          query("SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA='overdrive' AND ROUTINE_NAME='migrate_comments_v004'") == '0')

    for bad_id in ('', 'a b', 'a\n', 'a\t', 'a_', 'a!'):
        reset(legacy_schema)
        seed()
        db(inserts('legacy-ID',bad_id))
        reject('invalid legacy ID ' + repr(bad_id), migration, 'legacy comments failed preflight')
        check('invalid legacy data retained', no_artifacts() and count() == '1')
    reset(legacy_schema)
    seed()
    db("INSERT INTO boards (id,created_by_user_id,metadata_json) VALUES ('bad-board ','owner','{}'); UPDATE workflows SET board_id='bad-board ' WHERE id='legacy-ID';")
    db(inserts('legacy-ID','root'))
    reject('invalid mapped board ID trailing space', migration, 'legacy comments failed preflight')
    check('legacy invalid board retains source', no_artifacts() and count() == '1')

    reset(installer)
    seed()
    board = 'new-Board'
    db(inserts(board,'Case') + inserts(board,'case'))
    check('ASCII case-sensitive keys and PAD SPACE comparison', query("SELECT COUNT(*), _ascii'a' COLLATE ascii_bin = _ascii'a ' COLLATE ascii_bin FROM comments") == '2\t1')
    for bad_id in ('', 'a ', 'a b', 'a\t', 'a\n', 'a_', 'a!', 'x'*129, 'é'):
        reject('invalid new ID ' + repr(bad_id), inserts(board,bad_id), '1406' if len(bad_id)>128 else '1366' if bad_id=='é' else '3819')
    reject('invalid new board ID trailing space', inserts(board+' ','id'), '3819')
    before = query('SELECT * FROM comments ORDER BY BINARY comment_id')
    run(installer)
    check('rerun preserved case-sensitive data, no artifacts', no_artifacts() and query('SELECT * FROM comments ORDER BY BINARY comment_id') == before)


def test_integrated_upgrade():
    base_schema, rest = installer.split('-- ===== migrations/004_team_project_access.sql =====', 1)
    team_schema = rest.split('-- ===== migrations/007_comments.sql =====', 1)[0]
    projection = (base / 'migrations/008_board_comment_projection_state.sql').read_text()
    for label, initial in [('001–003 only', base_schema), ('existing team schema', base_schema + team_schema)]:
        reset(initial)
        seed()
        run(installer)
        check(label + ' upgrades with board rows retained',
              count() == '0' and query('SELECT COUNT(*) FROM boards') == '2'
              and query('SELECT COUNT(*) FROM board_team_guest_invitations') == '0')
    reset(base_schema + legacy)
    seed()
    db(inserts('legacy-ID', 'Prior'))
    run(migration)
    run(projection)
    db("INSERT INTO board_comment_projection_state (board_id,board_revision,through_update_seq) VALUES ('new-Board',1,91)")
    before = [query('SELECT * FROM ' + name) for name in ('comments','comments_v003_backup','board_comment_projection_state')]
    for label in ['old #74 only', 'both schemas installed']:
        run(installer)
        check(label + ' preserves comments, backup and activation watermark',
              before == [query('SELECT * FROM ' + name) for name in ('comments','comments_v003_backup','board_comment_projection_state')])

def test_projection_state_migration():
    migration_005 = (base / 'migrations/008_board_comment_projection_state.sql').read_text()
    before_005 = installer.split('-- ===== migrations/008_board_comment_projection_state.sql =====')[0]
    reset(before_005)
    seed()
    db(inserts("new-Board", "Existing"))
    run(migration_005)
    check('005 upgrade retains existing comments', count() == "1")
    check('005 upgrade keeps existing boards unactivated',
          query('SELECT COUNT(*) FROM board_comment_projection_state') == '0')
    db("INSERT INTO board_comment_projection_state (board_id,board_revision,through_update_seq) VALUES ('second',1,0);")
    before = query("SELECT * FROM board_comment_projection_state")
    run(migration_005)
    check('005 safe rerun retains exact activation state', before == query("SELECT * FROM board_comment_projection_state"))
    db("UPDATE boards SET deleted_at = CURRENT_TIMESTAMP WHERE id = 'second'")
    check('005 soft delete preserves state', before == query("SELECT * FROM board_comment_projection_state"))
    db("DELETE FROM boards WHERE id = 'second'")
    check('005 physical delete cascades state', query('SELECT COUNT(*) FROM board_comment_projection_state') == '0')
    reset(installer)
    check('005 fresh installer creates empty state table', query("SELECT COUNT(*) FROM board_comment_projection_state") == '0')
    for label, sql in [
        ('default', 'ALTER TABLE board_comment_projection_state ALTER COLUMN through_update_seq SET DEFAULT 0'),
        ('index', 'ALTER TABLE board_comment_projection_state ADD INDEX unexpected_index (activated_at)'),
        ('check', 'ALTER TABLE board_comment_projection_state ALTER CHECK chk_comment_projection_board_revision NOT ENFORCED'),
        ('timestamp', 'ALTER TABLE board_comment_projection_state MODIFY activated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP'),
        ('foreign key', 'ALTER TABLE board_comment_projection_state DROP FOREIGN KEY fk_comment_projection_state_board; '
         'ALTER TABLE board_comment_projection_state ADD CONSTRAINT fk_comment_projection_state_board '
         'FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE RESTRICT ON UPDATE RESTRICT'),

    ]:
        reset(installer)
        db(sql)
        definition = query('SHOW CREATE TABLE board_comment_projection_state')
        run(migration_005, '005 board_comment_projection_state definition mismatch')
        check('005 rejects altered ' + label + ' and preserves definition',
              definition == query('SHOW CREATE TABLE board_comment_projection_state'))


if __name__ == '__main__':
    try:
        subprocess.run([
            'docker', 'run', '--detach', '--pull=never', '--name', container,
            '--network', 'none', '--tmpfs', '/var/lib/mysql', '--no-healthcheck',
            '-e', 'MYSQL_ALLOW_EMPTY_PASSWORD=yes', 'mysql:8.4',
        ], check=True, stdout=subprocess.DEVNULL)
        for attempt in range(60):
            logs = subprocess.run(['docker', 'logs', container], text=True, capture_output=True, check=True)
            if 'MySQL init process done' in logs.stdout + logs.stderr:
                probe = subprocess.run(['docker', 'exec', container, 'mysqladmin', 'ping'], capture_output=True)
                if probe.returncode == 0:
                    break
            time.sleep(1)
        else:
            raise RuntimeError('Disposable MySQL server did not become ready')
        test_migration()
        test_projection_state_migration()
        test_integrated_upgrade()
    finally:
        subprocess.run(['docker', 'rm', '-f', container], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
