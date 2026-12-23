import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import mysql from 'mysql2/promise';
import {schemaContract,assertSchemaVersion} from '../src/schemaContract.js';
import {createTeamBoardAclAdapter} from '../src/boardModules/teamBoardAcl.js';

const enabled=process.env.S14_MYSQL_TEST==='1'
  && process.env.MYSQL_TEST_HOST==='127.0.0.1'
  && Number(process.env.MYSQL_TEST_PORT)>1024
  && Number(process.env.MYSQL_TEST_PORT)!==3306
  && process.env.MYSQL_TEST_DATABASE==='overdrive';

test('S14 isolated schema, access mode, and formal member ACL', {skip:!enabled},async()=>{
  const db=await mysql.createConnection({host:process.env.MYSQL_TEST_HOST,port:Number(process.env.MYSQL_TEST_PORT),user:process.env.MYSQL_TEST_USER,password:process.env.MYSQL_TEST_PASSWORD,database:process.env.MYSQL_TEST_DATABASE});
  try{
    await assertSchemaVersion(db);
    const [tables]=await db.query("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()");
    const names=new Set(tables.map(t=>t.name));
    assert.equal(names.size,32);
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
    };
    await checkBatch('editor');
    assert.equal(await acl.authorizeBoard(db,{...actor,action:'board:edit'}),true);
    await db.execute('UPDATE boards SET access_mode=? WHERE id=?',['僅限指定成員',board]);
    await checkBatch(null);
    assert.equal(await acl.authorizeBoard(db,{...actor,action:'board:read'}),false);
    await db.execute('INSERT INTO board_member_rules(board_id,user_id,is_allowed,role_override) VALUES (?,?,?,?)',[board,member,1,'檢視者']);
    await checkBatch('viewer');
    assert.equal(await acl.authorizeBoard(db,{...actor,action:'board:read'}),true);
    assert.equal(await acl.authorizeBoard(db,{...actor,action:'board:edit'}),false);
    await assert.rejects(db.execute('UPDATE boards SET access_mode=? WHERE id=?',['invalid',board]),{code:'ER_CHECK_CONSTRAINT_VIOLATED'});
    await db.rollback();
  }finally{await db.rollback().catch(()=>{});await db.end();}
});
