import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAccountSession, getAccountSession } from '../src/accountSessions.js';
import mysql from 'mysql2/promise';
import { commentEvents, inbox, notifyComments } from '../src/commentNotifications.js';
import { loadNotificationInbox, notificationInbox } from '../src/sharingNotifications.js';
import { MysqlCommentRepository } from '../src/boardModules/mysqlCommentRepository.js';
import { createMemberBoardAclAdapter } from '../src/boardModules/memberAccessPolicy.js';

test('only new live messages and actual transitions produce events', () => {
  const root = { comment_id: 'r', thread_id: 'r', resolved: 0 };
  const done = { ...root, resolved: 1 };
  const changes = [
    { stored: root, expected: done }, { stored: done, expected: root },
    { stored: root, expected: { ...root, body: 'edit' } },
  ];
  assert.deepEqual(commentEvents([root, { ...root, comment_id: 'a' }, { ...root, is_deleted: 1 }], changes)
    .map(e => e.kind), ['created','reply','resolved','reopened']);
  assert.deepEqual(commentEvents([], []), []);
});

test('inbox retries a rolled-back deadlock once and propagates other failures', async () => {
  for (const [failures, attemptsExpected, error] of [
    [['ER_LOCK_DEADLOCK'], 2],
    [['ER_LOCK_DEADLOCK', 'ER_LOCK_DEADLOCK'], 2, 'ER_LOCK_DEADLOCK'],
    [['ER_LOCK_WAIT_TIMEOUT'], 1, 'ER_LOCK_WAIT_TIMEOUT'],
  ]) {
    let attempts = 0;
    const result = { unread: 0, items: [] };
    const repository = { async transaction() {
      const code = failures[attempts++];
      if (code) throw Object.assign(new Error(code), { code });
      return result;
    } };
    const load = () => loadNotificationInbox(repository, { id: 'recipient' }, { filter: 'all' });
    if (error) await assert.rejects(load(), { code: error });
    else assert.equal(await load(), result);
    assert.equal(attempts, attemptsExpected);
  }
});

// Only a disposable socket container or a UUID-pinned isolated loopback instance.
test('S14 transactional inbox', { skip: process.env.ISSUE69_ISOLATED !== '1' }, async t => {
  const port = Number(process.env.MYSQL_TEST_PORT);
  if (port) assert.ok(Number.isInteger(port) && port > 1024 && port <= 65535 && port !== 3306);
  const db = await mysql.createConnection(port
    ? { host: '127.0.0.1', port, user: process.env.MYSQL_TEST_USER, password: process.env.MYSQL_TEST_PASSWORD, database: 'overdrive' }
    : { socketPath: '/var/run/mysqld/mysqld.sock', user: 'root', database: 'overdrive' });
  t.after(async () => { await db.rollback(); await db.end(); });
  if (port) {
    assert.ok(process.env.MYSQL_TEST_SERVER_UUID);
    const [[server]]=await db.query('SELECT @@server_uuid AS uuid');
    assert.equal(server.uuid,process.env.MYSQL_TEST_SERVER_UUID);
  }
  await db.beginTransaction();
  const board = randomUUID();
  const [owner, editor, other, viewer, stranger] = Array.from({length:5}, () => {
    const id = randomUUID();
    return { id, email: id + '@example.test' };
  });
  for (const u of [owner, editor, other, viewer, stranger]) {
    await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)',[u.id,u.email,u.id]);
  }
  await db.execute("INSERT INTO boards(id,created_by_user_id,owner_user_id,metadata_json) VALUES (?,?,?,JSON_OBJECT())",[board,owner.id,owner.id]);
  for (const u of [editor,other,viewer]) {
    const invite = randomUUID();
    const role = u === viewer ? '檢視者' : '編輯者';
    await db.execute(`INSERT INTO board_invitations(id,board_id,invited_user_id,email_snapshot,role,status,origin,created_at)
      VALUES (?,?,?,?,?,'accepted','test',NOW())`,[invite,board,u.id,u.email,role]);
    await db.execute('INSERT INTO board_members(board_id,user_id,source_invitation_id,role,granted_at,updated_at) VALUES (?,?,?,?,NOW(),NOW())',[board,u.id,invite,role]);
  }
  const repo = new MysqlCommentRepository();
  const message = (u,id,thread=id) => ({
    board_id:board,comment_id:id,thread_id:thread,user_account_id:null,author_id:'account:'+u.id,
    author_name:u.id,author_avatar:null,body:'測試',point_x:id===thread?1:null,point_y:id===thread?2:null,
    resolved:id===thread?0:null,is_deleted:0,created_at_ms:1,edited_at_ms:null,
  });
  const root = message(owner,'a'), reply = message(editor,'b','a'), second = message(editor,'c');
  const save = (actor,seq,before,after) => repo.applyChanges(db,board,before,after,{
    actorId:actor.id,updateSeq:seq,verifiedAuthors:new Map(after.map(r=>[r.comment_id,{
      kind:'member', userAccountId:actor.id, authorId:r.author_id,
    }])),
  });
  await t.test('effective ACL excludes viewer and stranger',async()=>{
    const acl = createMemberBoardAclAdapter(db);
    const subjects = [owner,editor,viewer,stranger].map(u=>({userId:u.id,email:u.email,boardId:board}));
    const single = [];
    for (const subject of subjects) single.push(await acl.getBoardRole(db,subject));
    assert.deepEqual(single,['owner','guest-editor','guest-viewer',null]);
    assert.deepEqual(await acl.getBoardRoles(db,subjects),single);
    for (const u of [owner,editor,viewer,stranger]) assert.equal(await acl.authorizeBoard(db,{
      userId:u.id,email:u.email,boardId:board,action:'board:edit',
    }),u===owner||u===editor);
  });
  await t.test('owner to editors, replay and delivery retries, no self',async()=>{
    await save(owner,1,[],[root]);
    await save(owner,1,[],[root]);
    await notifyComments(db,board,owner.id,1,commentEvents([root],[]));
    for (const u of [owner,viewer,stranger]) assert.equal((await inbox(db,u)).unread,0);
    for (const u of [editor,other]) assert.equal((await inbox(db,u)).unread,1);
  });
  const all = [root,reply,second];
  await t.test('editor to owner, replies only to participants, correct route IDs',async()=>{
    await save(editor,2,[root],all);
    const {items} = await inbox(db,owner);
    assert.deepEqual(items.map(n=>n.kind).sort(),['created','reply']);
    assert.equal(items.find(n=>n.kind==='reply').threadId,'a');
    assert.equal(items[0].boardId,board);
    assert.equal((await inbox(db,other)).unread,2);
  });
  await t.test('resolution and reopening leave read state intact',async()=>{
    const done = [{...root,resolved:1},reply,second];
    await save(owner,3,all,done);
    await save(owner,4,done,done);
    const data = await inbox(db,editor);
    assert.equal(data.unread,2);
    assert.ok(data.items.every(n=>n.resolved));
    await save(owner,5,done,all);
    const next = await inbox(db,editor);
    assert.deepEqual(next.items.map(n=>n.kind),['reopened','resolved','created']);
    assert.ok(next.items.every(n=>!n.resolved));
  });
  await t.test('single, all, repeated reads and recipient isolation',async()=>{
    const read = (await inbox(db,editor)).items[0].id;
    assert.equal(await inbox(db,owner,{read}),null);
    for(let i=0;i<2;i++) assert.equal((await inbox(db,editor,{read})).unread,2);
    assert.equal((await inbox(db,editor,{read:'all'})).unread,0);
    for (let login = 0; login < 2; login++) {
      const { token } = await createAccountSession(db,editor.id);
      const session = await getAccountSession(db,{headers:{cookie:'overdrive_account_session='+token}});
      assert.equal((await inbox(db,session)).unread,0);
    }
    assert.equal((await inbox(db,owner)).unread,2);
  });
  await t.test('only current sharing managers receive a review target, never a decision or invitation key', async () => {
    await db.query('SAVEPOINT review_target');
    try {
      const requestId = randomUUID();
      for (const recipient of [owner, editor, viewer, stranger]) {
        for (const kind of ['request.created', 'request.approved', 'board.invited']) {
          await db.execute(
            'INSERT INTO notifications(recipient_id,event_kind,resource_id,event_key) VALUES (?,?,?,?)',
            [recipient.id, kind, board, requestId]);
        }
        const { items } = await notificationInbox(db, recipient, { filter: 'all' });
        const notices = items.filter(item => item.resourceId === board);
        assert.equal(notices.length, 3);
        for (const notice of notices) {
          const review = recipient === owner && notice.kind === 'request.created';
          assert.equal(notice.requestId, review ? requestId : undefined);
          if (!review) assert.ok(!JSON.stringify(notice).includes(requestId));
          if (recipient === stranger) assert.equal(notice.boardName, undefined);
        }
      }
    } finally {
      await db.query('ROLLBACK TO SAVEPOINT review_target');
    }
  });
  await t.test('late expiry, tied timestamps and mixed inbox cursors never skip or repeat notifications', async () => {
    await db.query('SAVEPOINT pagination');
    try {
      const insert = async (kind, date) => {
        const [result] = await db.execute(
          'INSERT INTO notifications(recipient_id,event_kind,resource_id,event_key,created_at) VALUES(?,?,?,?,?)',
          [editor.id,kind,randomUUID(),randomUUID(),date]);
        return 'n' + result.insertId;
      };
      const recent = [];
      for (let i=0;i<20;i++) recent.unshift(await insert('team.invited','2025-03-02 10:00:00.123'));
      // The expiry is recorded on a later visit, with a newer ID but an older event time.
      const late = await insert('team.expired','2025-03-01 10:00:00.123');
      const collect = async (filter) => {
        const args = {filter};
        const ids = [];
        for (let i=0;i<5;i++) {
          const page = await notificationInbox(db,editor,args);
          for (const item of page.items) {
            ids.push(item.id);
            args[item.id.startsWith('c') ? 'commentBefore' : 'before'] = item.id.slice(1);
          }
          if (!page.more) return ids;
          assert.equal(page.items.length,20);
        }
        assert.fail('Inbox cursor did not advance');
      };
      assert.deepEqual(await collect('invitations'),[...recent,late]);
      const older = [];
      for (let i=0;i<22;i++) older.unshift(await insert('team.expired','2025-02-10 10:00:00.000'));
      const invitations = [...recent,late,...older];
      await db.execute("UPDATE comment_notifications SET created_at='2025-03-03 10:00:00.000' WHERE recipient_id=?", [editor.id]);
      const comments = (await inbox(db,editor)).items.map(item => 'c'+item.id);
      assert.deepEqual(await collect('unread'),invitations);
      assert.deepEqual(await collect('all'),[...comments,...invitations]);
      assert.deepEqual((await notificationInbox(db,editor,{filter:'all',board})).items.map(i=>i.id),comments);
      assert.equal((await notificationInbox(db,stranger,{filter:'all'})).items.length,0);
    } finally {
      await db.query('ROLLBACK TO SAVEPOINT pagination');
    }
  });
  await t.test('cross-board filtering, cursors and rollback',async()=>{
    await db.query('SAVEPOINT second_board');
    const id = randomUUID();
    await db.execute("INSERT INTO boards(id,created_by_user_id,owner_user_id,metadata_json) VALUES (?,?,?,JSON_OBJECT())",[id,owner.id,owner.id]);
    const invite = randomUUID();
    await db.execute(`INSERT INTO board_invitations(id,board_id,invited_user_id,email_snapshot,role,status,origin,created_at)
      VALUES (?,?,?,?,'編輯者','accepted','test',NOW())`,[invite,id,editor.id,editor.email]);
    await db.execute("INSERT INTO board_members(board_id,user_id,source_invitation_id,role,granted_at,updated_at) VALUES (?,?,?,'編輯者',NOW(),NOW())",[id,editor.id,invite]);
    const more = Array.from({length:21},(_,i)=>({...message(owner,'extra-'+i),board_id:id}));
    await repo.applyChanges(db,id,[],more,{actorId:owner.id,updateSeq:7});
    const first = await inbox(db,editor);
    assert.equal(first.items.length,20);
    assert.equal(first.more,true);
    assert.equal((await inbox(db,editor,{countOnly:true})).unread,21);
    assert.equal((await inbox(db,editor,{before:first.items.at(-1).id})).items.length,4);
    assert.equal((await inbox(db,editor,{board})).items.length,3);
    await db.query('ROLLBACK TO SAVEPOINT second_board');
    assert.equal((await inbox(db,editor)).unread,0);
  });
  await t.test('revocation, deleted message and board are unavailable',async()=>{
    const read = (await inbox(db,editor)).items[0].id;
    await db.execute('UPDATE board_members SET revoked_at=NOW() WHERE board_id=? AND user_id=?',[board,editor.id]);
    assert.equal((await inbox(db,editor)).items.length,0);
    assert.equal(await inbox(db,editor,{read}),null);
    await save(editor,6,all,[root,{...reply,is_deleted:1,body:''},second]);
    assert.equal((await inbox(db,owner)).unread,1);
    await db.execute('UPDATE boards SET deleted_at=NOW() WHERE id=?',[board]);
    assert.equal((await inbox(db,owner)).items.length,0);
  });
});
