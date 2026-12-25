import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { tools84, withTemporaryMysql } from '../../../scripts/database/local-backup.mjs';
import { schemaContract } from '../src/schemaContract.js';
import { MysqlBoardRepository } from '../src/boardModules/mysqlBoardRepository.js';
import { loadNotificationInbox } from '../src/sharingNotifications.js';

// S24_INBOX_MYSQL_TEST=1 uses only a disposable MySQL 8.4 instance on a random loopback port.
test('parallel first reads materialize one expiry per invitation without deadlocks', {
  skip: process.env.S24_INBOX_MYSQL_TEST !== '1', timeout: 90000,
}, async () => {
  await withTemporaryMysql(tools84(), async ({ db, options }) => {
    assert.notEqual(options.port, 3306);
    // Match the API pool when comparing an invitation DATETIME to a notification TIMESTAMP.
    await db.query("SET time_zone='SYSTEM'");
    for (const table of schemaContract.tables) await db.query(table.ddl);
    const owner = randomUUID(), board = randomUUID(), team = randomUUID();
    const recipients = [randomUUID(), randomUUID()].map(id => ({ id, email: id + '@example.test' }));
    for (const id of [owner, ...recipients.map(r => r.id)]) {
      await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)', [id,id+'@example.test',id]);
    }
    await db.execute('INSERT INTO boards(id,created_by_user_id,owner_user_id,metadata_json) VALUES (?,?,?,JSON_OBJECT())', [board,owner,owner]);
    await db.execute('INSERT INTO teams(id,name,owner_email,owner_user_id) VALUES (?,?,?,?)', [team,'Demo',owner+'@example.test',owner]);

    const pool = mysql.createPool({ ...options, connectionLimit: 6 });
    const repository = new MysqlBoardRepository(pool);
    const open = (user, args = {}) => loadNotificationInbox(repository, user, { filter: 'all', ...args });
    const deadlocks = async () => {
      const [[{ n }]] = await db.query("SELECT COUNT AS n FROM information_schema.innodb_metrics WHERE NAME='lock_deadlocks'");
      return n;
    };
    async function readTabs(user, expected) {
      const [count, inbox, invitations] = await Promise.all([
        open(user, { countOnly: true }), open(user), open(user, { filter: 'invitations' }),
      ]);
      for (const page of [count, inbox, invitations]) assert.equal(page.unread, expected);
      assert.equal(inbox.items.length, expected);
      assert.deepEqual(invitations.items, inbox.items);
    }

    try {
      const start = await deadlocks();
      await Promise.all(recipients.map(user => readTabs(user, 0)));
      for (let round = 1; round <= 3; round++) {
        for (const { id, email } of recipients) {
          await db.execute(`INSERT INTO board_invitations(id,board_id,invited_user_id,email_snapshot,role,status,origin,created_at,expires_at)
            VALUES(?,?,?,?,'檢視者','待接受','test',NOW()-INTERVAL 2 DAY,NOW()-INTERVAL 1 DAY)`, [randomUUID(),board,id,email]);
          await db.execute(`INSERT INTO team_invitations(id,team_id,invited_by_user_id,invited_user_id,invitee_email,role,created_at,expires_at)
            VALUES(?,?,?,?,?,'檢視者',NOW()-INTERVAL 2 DAY,NOW()-INTERVAL 1 DAY)`, [randomUUID(),team,owner,id,email]);
        }
        await Promise.all(recipients.map(user => readTabs(user, round * 2)));
      }
      assert.equal(await deadlocks(), start);
      const [reader, other] = recipients;
      const page = await open(reader, { read: 'all' });
      assert.equal(page.unread, 0);
      assert.deepEqual(page.items.map(i => i.kind).sort(), [...Array(3).fill('board.expired'), ...Array(3).fill('team.expired')]);
      assert.equal((await open(reader)).unread, 0);
      assert.equal((await open(other)).unread, 6);
      // Cross the batch boundary, keeping the original expiry timestamps and existing read markers.
      await db.execute(`INSERT INTO team_invitations(id,team_id,invited_by_user_id,invited_user_id,invitee_email,role,status,expires_at)
        WITH RECURSIVE tally(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM tally WHERE n<101)
        SELECT UUID(),?,?,?,?,'檢視者','expired','2024-01-01 00:00:00.123' FROM tally`,
        [team, owner, reader.id, reader.email]);
      assert.equal((await open(reader, { countOnly: true })).unread, 101);
      assert.equal((await open(reader, { countOnly: true })).unread, 101);
      const [[{ n }]] = await db.execute(`SELECT COUNT(*) AS n FROM notifications
        WHERE recipient_id=? AND created_at='2024-01-01 00:00:00.123' AND event_kind='team.expired'`, [reader.id]);
      assert.equal(n, 101);
    } finally {
      await pool.end();
    }
  });
});
