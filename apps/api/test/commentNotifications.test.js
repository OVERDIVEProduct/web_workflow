import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAccountSession, getAccountSession } from '../src/accountSessions.js';
import mysql from 'mysql2/promise';
import { commentEvents, inbox, notifyComments } from '../src/commentNotifications.js';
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

// Run only inside the disposable network-isolated MySQL container, after S14 + 013.
test('S14 transactional inbox', { skip: process.env.ISSUE69_ISOLATED !== '1' }, async t => {
  const db = await mysql.createConnection({ socketPath: '/var/run/mysqld/mysqld.sock', user: 'root', database: 'overdrive' });
  t.after(async () => { await db.rollback(); await db.end(); });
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
