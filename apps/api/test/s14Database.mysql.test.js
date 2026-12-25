import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import mysql from 'mysql2/promise';
import {schemaContract,assertSchemaVersion} from '../src/schemaContract.js';
import {createTeamBoardAclAdapter} from '../src/boardModules/teamBoardAcl.js';
import {createBoardShareRepository} from '../src/boardModules/boardShareRepository.js';
import {createTeamRepository} from '../src/teamRepository.js';

const enabled=process.env.S14_MYSQL_TEST==='1'
  && process.env.MYSQL_TEST_HOST==='127.0.0.1'
  && Number(process.env.MYSQL_TEST_PORT)>1024
  && Number(process.env.MYSQL_TEST_PORT)!==3306
  && process.env.MYSQL_TEST_DATABASE==='overdrive';

// Keep every repository transaction inside the isolated fixture's outer rollback.
function nestedPool(db) {
  return {
    execute:db.execute.bind(db),
    getConnection:async()=>({
      execute:db.execute.bind(db),
      beginTransaction:()=>db.query('SAVEPOINT invite_check'),
      commit:()=>db.query('RELEASE SAVEPOINT invite_check'),
      rollback:()=>db.query('ROLLBACK TO SAVEPOINT invite_check'),
      release(){},
    }),
  };
}

async function checkInviteRegistration(db,board,owner){
  const repo=createBoardShareRepository(nestedPool(db));
  const actor={id:owner,email:owner+'@example.test'};
  const verified=randomUUID(),google=randomUUID(),unverified=randomUUID();
  for(const id of [verified,google,unverified]){
    await db.execute(`INSERT INTO user_accounts(id,email,display_name,google_sub,google_verified_at)
      VALUES (?,?,?, ?,IF(?,CURRENT_TIMESTAMP,NULL))`,
      [id,id+'@example.test','Recipient',id===unverified?null:randomUUID(),id===verified]);
  }
  await db.execute(`INSERT INTO account_login_verifications(id,user_account_id,email,code_hash,consumed_at,expires_at)
    VALUES (?,?,?,RANDOM_BYTES(32),CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+INTERVAL 1 DAY)`,
    [randomUUID(),verified,verified+'@example.test']);
  const verification=async()=> (await db.execute(`SELECT u.id,u.google_verified_at,v.id AS challenge,v.consumed_at
    FROM user_accounts u LEFT JOIN account_login_verifications v ON v.user_account_id=u.id
    WHERE u.id IN (?,?,?) ORDER BY u.id`,[verified,google,unverified]))[0];
  const before=await verification();
  for(const id of [verified,google,unverified]){
    assert.deepEqual(await repo.emailRegistration(actor,board,' '+id.toUpperCase()+'@EXAMPLE.TEST '),{registered:true});
  }
  const email=randomUUID()+'@example.test';
  assert.deepEqual(await repo.emailRegistration(actor,board,email),{registered:false});
  await assert.rejects(repo.invite(actor,board,{email,permission:'編輯者',registered:true}),{status:400});
  const [invites]=await db.execute('SELECT 1 FROM board_invitations WHERE board_id=?',[board]);
  assert.deepEqual(invites,[]);
  for(const id of [verified,google,unverified]){
    const recipient={id,email:id+'@example.test'};
    const invitation=await repo.invite(actor,board,{email:recipient.email,permission:'檢視者'});
    assert.equal((await repo.respond(recipient,invitation.id,true,'檢視者')).ok,true);
    const [[grant]]=await db.execute('SELECT role FROM board_members WHERE board_id=? AND user_id=? AND source_invitation_id=?',
      [board,id,invitation.id]);
    assert.equal(grant.role,'檢視者');
  }
  assert.deepEqual(await verification(),before);
}

async function checkMembershipLifecycle(db,team,board,owner,member) {
  const pool=nestedPool(db), teams=createTeamRepository(pool), sharing=createBoardShareRepository(pool);
  const manager={id:owner,email:owner+'@example.test'}, user={id:member,email:member+'@example.test'};
  const project=randomUUID(), external=randomUUID(), otherBoard='board-'+randomUUID();
  for(const [id,source] of [[project,'team'],[external,'external']]){
    await db.execute('INSERT INTO projects(id,team_id,name) VALUES (?,?,?)',[id,team,source]);
    await db.execute('INSERT INTO project_members(project_id,user_id,role,source) VALUES (?,?,?,?)',[id,member,'編輯者',source]);
  }
  await db.execute("INSERT INTO boards(id,created_by_user_id,name,metadata_json,project_id) VALUES (?,?,?,'{}',?)",[otherBoard,owner,'Internal',project]);
  await db.execute("INSERT INTO board_member_rules(board_id,user_id,is_allowed,role_override) VALUES (?,?,1,'編輯者')",[otherBoard,member]);
  const state=async()=> {
    const [[row]]=await db.execute(`SELECT
      (SELECT COUNT(*) FROM team_members WHERE team_id=? AND user_id=?) AS active,
      (SELECT COUNT(*) FROM project_members WHERE project_id=? AND user_id=?) AS internalGrant,
      (SELECT COUNT(*) FROM project_members WHERE project_id=? AND user_id=? AND source='external') AS externalGrant,
      (SELECT COUNT(*) FROM board_member_rules WHERE board_id IN (?,?) AND user_id=?) AS rules`,
      [team,member,project,member,external,member,board,otherBoard,member]);
    return [row.active,row.internalGrant,row.externalGrant,row.rules];
  };
  await teams.memberChange(manager,team,member,'檢視者');
  assert.deepEqual(await state(),[1,1,1,2]);
  const broken=createTeamRepository(pool,{journal:{capture:async()=>({}),append:async()=>{throw Error('audit failed');}}});
  await assert.rejects(broken.memberChange(manager,team,member,null,true),/audit failed/);
  assert.deepEqual(await state(),[1,1,1,2]);
  await teams.memberChange(manager,team,member,null,true);
  assert.deepEqual(await state(),[0,0,1,0]);
  // Simulate orphaned rows from an old release.
  await db.execute("INSERT INTO project_members(project_id,user_id,role,source) VALUES (?,?,'編輯者','team')",[project,member]);
  await db.execute("INSERT INTO board_member_rules(board_id,user_id,is_allowed,role_override) VALUES (?,?,1,'檢視者')",[board,member]);
  const join=async()=>{
    const {id}=await teams.sendInvite(manager,team,{email:user.email,role:'檢視者'});
    await teams.respond(user,id,true);
    assert.deepEqual(await state(),[1,0,1,0]);
  };
  await join();
  const {version}=await sharing.sharing(manager,board);
  await teams.memberChange(manager,team,member,null,true);
  await join();
  const update={accessMode:'僅限指定成員',allowedMemberIds:[member],memberPermissions:[{userId:member,permission:'編輯者'}]};
  await assert.rejects(sharing.updateRules(manager,board,{...update,version}),{status:409});
  await assert.rejects(sharing.updateRules(manager,board,update),{status:409});
  assert.deepEqual(await state(),[1,0,1,0]);
  await sharing.updateRules(manager,board,{...update,version:(await sharing.sharing(manager,board)).version});
  assert.equal((await sharing.sharing(manager,board)).members.find(m=>m.userId===member).currentRole,'editor');
}

test('S14 isolated schema, access mode, and formal member ACL', {skip:!enabled},async()=>{
  const db=await mysql.createConnection({host:process.env.MYSQL_TEST_HOST,port:Number(process.env.MYSQL_TEST_PORT),user:process.env.MYSQL_TEST_USER,password:process.env.MYSQL_TEST_PASSWORD,database:process.env.MYSQL_TEST_DATABASE});
  try{
    await assertSchemaVersion(db);
    const [tables]=await db.query("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()");
    const names=new Set(tables.map(t=>t.name));
    assert.equal(names.size,schemaContract.tables.length);
    assert.deepEqual([...names].sort(),schemaContract.tables.map(t=>t.name).sort());
    await db.beginTransaction();
    const owner=randomUUID(),member=randomUUID(),team=randomUUID(),board='board-'+randomUUID();
    await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)',[owner,owner+'@example.test','Owner']);
    await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)',[member,member+'@example.test','Member']);
    await db.execute('INSERT INTO teams(id,name,owner_email,owner_user_id) VALUES (?,?,?,?)',[team,'S14 test',owner+'@example.test',owner]);
    await db.execute('INSERT INTO team_members(team_id,email,role,user_id) VALUES (?,?,?,?)',[team,member+'@example.test','編輯者',member]);
    await db.execute('INSERT INTO boards(id,created_by_user_id,name,metadata_json,direct_team_id) VALUES (?,?,?,?,?)',[board,owner,'S14 board','{}',team]);
    const acl=createTeamBoardAclAdapter(db);
    const actor={boardId:board,userId:member,email:member+'@example.test'};
    const checkBatch = async expected => {
      const manager={boardId:board,userId:owner,email:owner+'@example.test'};
      const samples=[actor, manager, {...actor, email:''}, {...manager,boardId:'missing-'+randomUUID()}];
      const single=[];
      for(const subject of samples)single.push(await acl.getBoardRole(db,subject));
      assert.deepEqual(single,[expected,'owner',null,null]);
      const batch=Array.from({length:103},(_,i)=>samples[i%4]);
      let calls=0;
      const executor={execute(...args){calls++;return db.execute(...args);}};
      assert.deepEqual(await acl.getBoardRoles(executor,batch),batch.map((_,i)=>single[i%4]));
      assert.equal(calls,2);
      calls = 0;
      const listed = await acl.listBoards(executor, actor);
      assert.equal(listed.find(row => row.id === board)?.accessRole ?? null, expected);
      assert.equal(calls, 4);
    };
    await checkBatch('editor');
    await checkInviteRegistration(db,board,owner);
    assert.equal(await acl.authorizeBoard(db,{...actor,action:'board:edit'}),true);
    await db.execute('UPDATE boards SET access_mode=? WHERE id=?',['僅限指定成員',board]);
    await checkBatch(null);
    assert.equal(await acl.authorizeBoard(db,{...actor,action:'board:read'}),false);
    await db.execute('INSERT INTO board_member_rules(board_id,user_id,is_allowed,role_override) VALUES (?,?,?,?)',[board,member,1,'檢視者']);
    await checkBatch('viewer');
    assert.equal(await acl.authorizeBoard(db,{...actor,action:'board:read'}),true);
    assert.equal(await acl.authorizeBoard(db,{...actor,action:'board:edit'}),false);
    await assert.rejects(db.execute('UPDATE boards SET access_mode=? WHERE id=?',['invalid',board]),{code:'ER_CHECK_CONSTRAINT_VIOLATED'});
    await checkMembershipLifecycle(db,team,board,owner,member);
    await db.rollback();
  }finally{await db.rollback().catch(()=>{});await db.end();}
});
