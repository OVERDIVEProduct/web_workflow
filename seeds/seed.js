// S14 fixtures for disposable or explicitly opted-in local development databases.
import assert from 'node:assert/strict';
import { createHash, createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';
import { registerAccount } from '../apps/api/src/registerAccount.js';
import { requireSeedLogin } from './seed-login.mjs';
import { assertSchemaVersion, schemaContract } from '../apps/api/src/schemaContract.js';
import { createTeamBoardAclAdapter } from '../apps/api/src/boardModules/teamBoardAcl.js';
import { splitReactFlowBoardGraph } from '../apps/api/src/boardModules/reactFlowBoardGraph.js';
import { initialYjsSnapshot } from '../apps/api/src/boardModules/boardPersistenceService.js';
import { standardWorkflow, verifyStandardWorkflow } from './standard-workflow.js';

const mode = process.argv[2];
const includeStandard = ['seed', 'check', 'all', 'all-check'].includes(mode);
const includeDemo = ['demo', 'demo-check', 'all', 'all-check'].includes(mode);
const checkOnly = ['check', 'demo-check', 'all-check'].includes(mode);
if (!includeStandard && !includeDemo && mode !== 'reset') throw new Error('Use seed, check, reset, demo, demo-check, all or all-check');
const host = process.env.MYSQL_SEED_HOST;
const port = Number(process.env.MYSQL_SEED_PORT);
const database = process.env.MYSQL_SEED_DATABASE;
const expectedServer = process.env.MYSQL_SEED_SERVER_UUID;
const password = process.env.SEED_TEST_PASSWORD;
const localDev = process.env.MYSQL_SEED_TARGET === 'local-dev';
const disposable = process.env.MYSQL_SEED_ISOLATED === 'YES' && !process.env.MYSQL_SEED_TARGET;
if (!(localDev || disposable) || host !== '127.0.0.1' ||
    !Number.isInteger(port) || port <= 1024 || port > 65535 || (port === 3306 && !localDev) ||
    database !== 'overdrive' || !expectedServer || !process.env.MYSQL_SEED_SERVER_PUBLIC_KEY_PATH || !process.env.MYSQL_SEED_USER ||
    !process.env.MYSQL_SEED_PASSWORD) {
  throw new Error('Refusing database operation: explicit local-dev or isolated target, loopback host, server UUID, and credentials are required');
}
if (localDev && mode === 'reset') throw new Error('Reset is disabled for local development databases; use an isolated disposable database to reset fixtures');
if ((mode === 'seed' || includeDemo) && (!password || password.length < 8)) throw new Error('Set SEED_TEST_PASSWORD (not in Git)');

const namespace = 's14-seed-';
const uuid = name => {
  const h = createHash('sha256').update(namespace + name).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const board = name => namespace + name;
const accountNames = ['alice', 'bob', 'carol', 'dave', 'erin'];
const legacyEmail = name => `${namespace}${name}@example.test`;
let email = legacyEmail;
const fixtureName = (english, chinese) => localDev ? chinese : english;
const emailSlots = accountNames.map(() => '?').join(',');
const ids = Object.fromEntries(accountNames.map(name => [name, uuid('user-' + name)]));
const teamA = uuid('team-alpha'), teamB = uuid('team-beta');
const projectA = uuid('project-alpha'), projectB = uuid('project-beta');
// Board IDs must pass MysqlBoardRepository.isBoardId so fixtures open in the real editor.
const boardPrefix = 'board-1766000000000-s14seed';
const boardIds = ['personal', 'team-open', 'team-restricted', 'project-private', 'other-team'].map(name => boardPrefix + name.replaceAll('-', ''));
const query = (db, sql, args = []) => db.execute(sql, args);
const insert = (db, table, columns, values) => query(db,
  `INSERT IGNORE INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`, values);

async function guard(db) {
  const [[identity]] = await db.query('SELECT @@server_uuid AS uuid, DATABASE() AS db, @@port AS port');
  assert.equal(identity.uuid, expectedServer, 'Server UUID mismatch: refusing operation');
  assert.equal(identity.db, database);
  // Docker port mapping may differ from the server's internal port; the UUID is the binding.
  await assertSchemaVersion(db);
  const [tables] = await db.query('SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()');
  assert.deepEqual(tables.map(t => t.name).sort(), schemaContract.tables.map(t => t.name).sort());
  return identity;
}

async function prepareStandard(db, checkOnly) {
  let workflowInserted = false;
  if (localDev) {
    const [legacy] = await query(db, `SELECT email FROM user_accounts WHERE email IN (${emailSlots})`, accountNames.map(legacyEmail));
    if (!legacy.length) email = name => `${name}@test.com`;
  }
  if (!checkOnly) {
    // Validate every existing fixture before inserting any accounts or related rows.
    const missing = [];
    for (const name of accountNames) {
      const [rows] = await query(db, 'SELECT id,display_name FROM user_accounts WHERE email=?', [email(name)]);
      if (rows.length) {
        assert.equal(rows[0].display_name, `Seed ${name}`, `Email ${email(name)} belongs to another account`);
        await requireSeedLogin(db, email(name), password);
        ids[name] = rows[0].id;
      } else {
        missing.push(name);
      }
    }
    for (const name of missing) {
      const result = await registerAccount(db, { email: email(name), displayName: `Seed ${name}`, password });
      assert.equal(result.status, 201, JSON.stringify(result.body));
      ids[name] = result.body.id;
    }
    // Stable IDs for relational fixtures. Account IDs are reused from the first import.
    await insert(db, 'teams', ['id','name','owner_email','owner_user_id'], [teamA,fixtureName('Seed Alpha', '測試甲組'),email('alice'),ids.alice]);
    await insert(db, 'teams', ['id','name','owner_email','owner_user_id'], [teamB,fixtureName('Seed Beta', '測試乙組'),email('dave'),ids.dave]);
    for (const [team, who, role] of [[teamA,'alice','擁有者'],[teamA,'bob','編輯者'],[teamA,'carol','檢視者'],[teamB,'dave','擁有者'],[teamB,'erin','編輯者']]) {
      await insert(db, 'team_members', ['team_id','email','role','user_id'], [team,email(who),role,ids[who]]);
    }
    await insert(db, 'projects', ['id','team_id','name','owner_user_id','visibility'], [projectA,teamA,fixtureName('Seed private project', '甲組私人專案'),ids.alice,'Private']);
    await insert(db, 'projects', ['id','team_id','name','owner_user_id','visibility'], [projectB,teamB,fixtureName('Seed Beta project', '乙組公開專案'),ids.dave,'Public']);
    for (const [project,who,role,source] of [[projectA,'alice','擁有者','team'],[projectA,'bob','編輯者','team'],[projectB,'dave','擁有者','team']]) {
      await insert(db, 'project_members', ['project_id','user_id','role','source'], [project,ids[who],role,source]);
    }
    for (const [id,creator,owner,team,project,mode,name] of [
      [boardIds[0],'alice','alice',null,null,null,fixtureName('Seed personal board', '個人測試白板')],
      [boardIds[1],'alice',null,teamA,null,'團隊成員皆可存取',fixtureName('Seed open team board', '甲組開放白板')],
      [boardIds[2],'alice',null,teamA,null,'僅限指定成員',fixtureName('Seed restricted team board', '甲組指定成員白板')],
      [boardIds[3],'alice',null,null,projectA,'僅限指定成員',fixtureName('Seed private project board', '私人專案白板')],
      [boardIds[4],'dave',null,teamB,null,'團隊成員皆可存取',fixtureName('Seed other team board', '乙組測試白板')],
    ]) await insert(db, 'boards', ['id','created_by_user_id','owner_user_id','direct_team_id','project_id','access_mode','name','metadata_json'],
      [id,ids[creator],owner ? ids[owner] : null,team,project,mode,name,'{}']);
    await insert(db, 'board_member_rules', ['board_id','user_id','is_allowed','role_override'], [boardIds[2],ids.bob,1,'編輯者']);
    await insert(db, 'board_member_rules', ['board_id','user_id','is_allowed','role_override'], [boardIds[2],ids.carol,1,'檢視者']);
    for (const [who,role,status] of [['bob','編輯者','待接受'],['carol','檢視者','已接受']]) {
      const inviteId = uuid('board-invite-' + who);
      await insert(db, 'board_invitations', ['id','board_id','invited_user_id','email_snapshot','invited_by_user_id','role','status','origin','created_at','expires_at','responded_at','pending_slot'],
        [inviteId,boardIds[0],ids[who],email(who),ids.alice,role,status,'live',new Date(),new Date(Date.now()+86400000),status==='已接受'?new Date():null,status==='待接受'?1:null]);
      if (status === '已接受') await insert(db, 'board_members', ['board_id','user_id','source_invitation_id','role','granted_at','updated_at'],
        [boardIds[0],ids[who],inviteId,role,new Date(),new Date()]);
    }
    await insert(db, 'team_invitations', ['id','team_id','invited_by_user_id','invited_user_id','invitee_email','role','status'],
      [uuid('team-invite-erin'),teamA,ids.alice,ids.erin,email('erin'),'檢視者','pending']);
    await insert(db, 'board_favorites', ['user_account_id','board_id'], [ids.alice,boardIds[0]]);
    await insert(db, 'board_favorites', ['user_account_id','board_id'], [ids.bob,boardIds[1]]);
    // Comments are projected from Yjs. Creating SQL rows here would appear in MySQL
    // but not in the editor, and would desynchronize the projection on first use.
    // A workflow is persisted through the existing graph format; execution remains an API operation.
    const graph = standardWorkflow();
    for (let index=0;index<boardIds.length;index++) {
      const id=boardIds[index], creator=index===4?'dave':'alice';
      const initial=initialYjsSnapshot(index===0?graph:{nodes:[],edges:[],groups:[]},{includeProjection:true});
      const parts=splitReactFlowBoardGraph(initial.projectedGraph);
      await insert(db,'board_modules',['board_id','module_type','schema_version','revision','data_json','updated_by_user_id'],
        [id,'canvas',1,1,JSON.stringify(parts.canvas),ids[creator]]);
      const [workflow] = await insert(db,'workflows',['id','board_id','owner_account_id','name','graph_json','updated_by_user_id'],
        [id,id,ids[creator],index===0?fixtureName('Seed multi-batch workflow', '多批次測試工作流程'):fixtureName('Seed empty workflow', '空白測試工作流程'),JSON.stringify(parts.workflow),ids[creator]]);
      if (index === 0) workflowInserted = workflow.affectedRows === 1;
      await query(db,'UPDATE boards SET revision=3 WHERE id=? AND revision=1',[id]);
      await insert(db,'board_yjs_snapshots',['board_id','revision','through_update_seq','state_update','state_vector'],
        [id,1,0,Buffer.from(initial.stateUpdate),Buffer.from(initial.stateVector)]);
      await insert(db,'board_comment_projection_state',['board_id','board_revision','through_update_seq'],[id,3,0]);
    }
  }
  return check(db, accountNames.length, workflowInserted);
}

async function check(db, expectedRows, workflowInserted = false) {
  let workflowCheck;
  const counts = {};
  for (const table of schemaContract.tables) {
    const filter = table.name === 'user_accounts' ? `email IN (${emailSlots})` :
      table.name === 'boards' ? `id LIKE '${boardPrefix}%'` : null;
    const [[row]] = await db.query(`SELECT COUNT(*) AS count FROM ${table.name}${filter ? ' WHERE '+filter : ''}`,
      table.name === 'user_accounts' ? accountNames.map(email) : []);
    counts[table.name] = row.count;
  }
  const [fk] = await db.query('SELECT TABLE_NAME,CONSTRAINT_NAME FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()');
  assert.equal(fk.length, schemaContract.tables.reduce((total, table) => total + (table.foreignKeys?.length ?? 0), 0));
  const [accounts] = await query(db, `SELECT id,email FROM user_accounts WHERE email IN (${emailSlots})`, accountNames.map(email));
  assert.equal(accounts.length, expectedRows);
  const [boards] = await query(db,`SELECT id FROM boards WHERE id LIKE '${boardPrefix}%'`);
  assert.equal(boards.length, expectedRows ? boardIds.length : 0);
  if (expectedRows) {
    for (const account of accounts) {
      const name = accountNames.find(candidate => email(candidate) === account.email);
      assert.ok(name, `Unexpected fixture account ${account.email}`);
      ids[name] = account.id;
    }
    if (password) await requireSeedLogin(db,email('alice'),password);
    const acl = createTeamBoardAclAdapter(db);
    const can = (who,boardId,action) => acl.authorizeBoard(db,{boardId,userId:ids[who],email:email(who),action});
    assert.equal(await can('bob',boardIds[1],'board:edit'),true);
    assert.equal(await can('carol',boardIds[2],'board:read'),true);
    assert.equal(await can('carol',boardIds[2],'board:edit'),false);
    assert.equal(await can('dave',boardIds[1],'board:read'),false);
    assert.equal(await can('bob',boardIds[0],'board:edit'),false);
    assert.equal(await can('carol',boardIds[0],'board:read'),true);
    const [[flow]] = await query(db, 'SELECT graph_json AS graph FROM workflows WHERE board_id=?', [boardIds[0]]);
    assert.ok(flow, 'Seed workflow is missing');
    const stored = typeof flow.graph === 'string' ? JSON.parse(flow.graph) : flow.graph;
    workflowCheck = await verifyStandardWorkflow(boardIds[0], stored, workflowInserted);
  }
  return {...workflowCheck, schemaTables:schemaContract.tables.length,foreignKeys:fk.length,accounts:accounts.length,boards:boards.length,
    ...(localDev ? { loginEmails: accountNames.map(email) } : {}), tableCounts:counts};
}

async function reset(db) {
  await db.beginTransaction();
  try {
    const [seedAccounts] = await query(db,"SELECT id FROM user_accounts WHERE email LIKE 's14-seed-%@example.test'");
    if (seedAccounts.length > accountNames.length) throw new Error('Unexpected seed account count; refusing reset');
    for (const id of boardIds) {
      await query(db,'DELETE FROM comments WHERE board_id=? AND comment_id=?',[id,board('comment-reply')]);
      await query(db,'DELETE FROM comments WHERE board_id=?',[id]);
      await query(db,'DELETE FROM workflows WHERE board_id=?',[id]);
      await query(db,'DELETE FROM board_invitations WHERE board_id=?',[id]);
      await query(db,'DELETE FROM boards WHERE id=?',[id]);
    }
    await query(db,'DELETE FROM team_invitations WHERE id=?',[uuid('team-invite-erin')]);
    for (const id of [projectA,projectB]) await query(db,'DELETE FROM projects WHERE id=?',[id]);
    for (const id of [teamA,teamB]) await query(db,'DELETE FROM teams WHERE id=?',[id]);
    for (const name of accountNames) await query(db,'DELETE FROM user_accounts WHERE email=? AND display_name=?',[email(name),`Seed ${name}`]);
    await db.commit();
  } catch (error) { await db.rollback(); throw error; }
}

async function prepareSelected(db) {
  // A failed check in either set must also roll back the other set's new rows.
  await db.query(checkOnly ? 'START TRANSACTION READ ONLY' : 'START TRANSACTION');
  try {
    const standard = includeStandard ? await prepareStandard(db, checkOnly) : null;
    let demo;
    if (includeDemo) {
      const { prepareDemo } = await import('./seed-demo.js');
      demo = await prepareDemo(db, password, checkOnly);
    }
    await db.commit();
    return standard && demo ? { standard, demo } : standard ?? demo;
  } catch (error) {
    await db.rollback();
    throw error;
  }
}

const serverPublicKey = createPublicKey(readFileSync(process.env.MYSQL_SEED_SERVER_PUBLIC_KEY_PATH, 'utf8').trim()).export({ type: 'spki', format: 'pem' });
const db = await mysql.createConnection({host,port,database,user:process.env.MYSQL_SEED_USER,password:process.env.MYSQL_SEED_PASSWORD,serverPublicKey,multipleStatements:false});
try {
  await guard(db);
  if (mode === 'reset') await reset(db);
  const result = mode === 'reset' ? await check(db, 0) : await prepareSelected(db);
  console.log(JSON.stringify(result, null, 2));
} finally { await db.end(); }
