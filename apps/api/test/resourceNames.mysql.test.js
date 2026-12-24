import { createServer } from 'node:http';
import { handleTeamRequest } from '../src/teamHttpApi.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { createTeamRepository } from '../src/teamRepository.js';
import { createProjectRepository } from '../src/projectRepository.js';
import { MysqlBoardRepository } from '../src/boardModules/mysqlBoardRepository.js';
import { BoardPersistenceService } from '../src/boardModules/boardPersistenceService.js';
import { createBoardShareRepository } from '../src/boardModules/boardShareRepository.js';

// Disposable localhost MySQL 8.4 only. Initialize S14 and create an empty
// names168 marker database on that instance. Never clean up existing data.
const port = Number(process.env.ISSUE168_TEST_MYSQL_PORT);
const duplicate = { status: 409, code: 'DUPLICATE_RESOURCE_NAME', message: '此名稱已存在，請使用其他名稱' };
async function race(a, b) {
  const results = await Promise.allSettled([a, b]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.deepEqual(results.find(r => r.status === 'rejected').reason.code, duplicate.code);
}

test('scoped resource names on isolated MySQL', { skip: !port }, async t => {
  const db = mysql.createPool({ host: '127.0.0.1', port, database: 'overdrive', user: 'root' });
  t.after(() => db.end());
  assert.equal((await db.query("SHOW DATABASES LIKE 'names168'"))[0].length, 1);
  const teams = createTeamRepository(db), projects = createProjectRepository(db);
  const boards = new BoardPersistenceService({ repository: new MysqlBoardRepository(db) });
  const shares = createBoardShareRepository(db);
  async function account() {
    const id = randomUUID(), email = id + '@example.invalid';
    await db.execute('INSERT INTO user_accounts(id,email,display_name) VALUES (?,?,?)', [id,email,'Test']);
    return { id, email, userId: id, personalBoard: true, authorizeProjectCreate: async () => true, authorizeBoard: async () => true };
  }
  const alice = await account(), bob = await account();
  const team = await teams.create(alice,{name:'Alpha'});
  await db.execute('INSERT INTO team_members(team_id,email,role,user_id) VALUES (?,?,?,?)',[team.id,bob.email,'編輯者',bob.id]);
  await t.test('direct HTTP duplicate is rejected before membership or invitation writes',async()=>{
    const origin = 'http://localhost:5173';
    const server = createServer((req,res)=>void handleTeamRequest({
      req,res,pathname:req.url,allowedOrigins:new Set([origin]),repository:teams,
      pool:{execute:async()=>[[alice]]},
    }));
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    try {
      const response = await fetch('http://127.0.0.1:'+server.address().port+'/api/teams',{
        method:'POST',headers:{origin,cookie:'overdrive_account_session=test','content-type':'application/json'},
        body:JSON.stringify({expectedAccountId:alice.id,name:' ALPHA ',invitations:[{email:bob.email,role:'檢視者'}]}),
      });
      assert.equal(response.status,409);
      assert.deepEqual(await response.json(),{code:duplicate.code,error:duplicate.message});
      const [rows] = await db.execute('SELECT id FROM teams WHERE owner_user_id=?',[alice.id]);
      assert.deepEqual(rows,[{id:team.id}]);
    } finally { server.close(); }
  });
  const other = await teams.create(bob,{name:'Alpha'});
  const project = await projects.create(alice,{teamId:team.id,name:'Alpha'});
  const second = await projects.create(bob,{teamId:other.id,name:'Alpha'});
  const board = (actor,projectId) => ({
    create: name => boards.createBoard({name,projectId},actor),
    rename: (id,name) => boards.renameBoard(id,name,actor),
  });
  const personal = board(alice);
  const shared = await personal.create('範本');
  await board(bob).create('範本');
  await t.test('same-name recipient accepts invitation, editor uses original owner scope',async()=>{
    const invite = await shares.invite(alice,shared.id,{email:bob.email,permission:'編輯者'});
    assert.ok((await shares.respond(bob,invite.id,true)).ok);
    await personal.create('Alice');
    await assert.rejects(boards.updateBoardSettings(shared.id,{name:'alice',description:'blocked'},bob),duplicate);
    await boards.renameBoard(shared.id,'Bob',bob);
    await board(bob).create('Bob');
  });
  for(const [kind,ops] of Object.entries({
    team:{create:name=>teams.create(alice,{name}),rename:(id,name)=>teams.update(alice,id,{name})},
    project:{create:name=>projects.create(alice,{teamId:team.id,name}),rename:(id,name)=>projects.update(alice,id,{teamId:team.id,name})},
    personal, projectBoard:board(alice,project.id),
  })) await t.test(kind,async()=>{
    const a = await ops.create(' Sample '), b = await ops.create('Other');
    await assert.rejects(ops.create('  SAMPLE\t'),duplicate);
    await assert.rejects(ops.rename(b.id,' sample '),duplicate);
    await ops.rename(a.id,'Sample');
    await race(ops.create('Race'),ops.create('race'));
    await race(ops.rename(a.id,'New'),ops.rename(b.id,' NEW '));
    const table = {team:'teams',project:'projects'}[kind] ?? 'boards';
    const [rows] = await db.execute(`SELECT name FROM ${table} WHERE id IN (?,?)`,[a.id,b.id]);
    assert.equal(rows.filter(row=>row.name.toLowerCase()==='new').length,1);
  });
  await board(bob,second.id).create('Race');
  await t.test('legacy duplicates remain editable without admitting a third',async()=>{
    await db.execute('INSERT INTO teams(id,name,owner_email,owner_user_id) VALUES (?,?,?,?)',[randomUUID(),' Alpha ',alice.email,alice.id]);
    await teams.update(alice,team.id,{name:'Alpha'});
    await assert.rejects(teams.create(alice,{name:'alpha'}),duplicate);
  });
});
