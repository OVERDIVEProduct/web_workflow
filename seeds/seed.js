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
import { seedPermissions, checkPermissions } from './standard-permissions.js';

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
const s26 = {
  team: uuid('team-s26'), site: uuid('project-s26-site'), removed: uuid('project-s26-removed'),
  boards: ['01','02','03','04','05'].map(n => boardPrefix + 's26' + n),
};
const teams = [
  [teamA, 'alice', fixtureName('Seed Alpha', '測試甲組')],
  [teamB, 'dave', fixtureName('Seed Beta', '測試乙組')],
  [s26.team, 'alice', fixtureName('S26 Permissions', 'S26 權限練習')],
];
const projects = [
  [projectA, teamA, 'alice', 'Private', fixtureName('Seed private project', '甲組私人專案')],
  [projectB, teamB, 'dave', 'Public', fixtureName('Seed Beta project', '乙組公開專案')],
  [s26.site, s26.team, 'alice', 'Public', fixtureName('S26 Website', 'S26 網站專案')],
  [s26.removed, s26.team, 'alice', 'Public', fixtureName('S26 Removal practice', 'S26 移除練習')],
];
const open = '團隊成員皆可存取', restricted = '僅限指定成員';
// [board ID, creator, direct team, project, mode, name]. Neither parent means personal.
const boards = [
  [boardIds[0], 'alice', null, null, null, fixtureName('Seed personal board', '個人測試白板')],
  [boardIds[1], 'alice', teamA, null, open, fixtureName('Seed open team board', '甲組開放白板')],
  [boardIds[2], 'alice', teamA, null, restricted, fixtureName('Seed restricted team board', '甲組指定成員白板')],
  [boardIds[3], 'alice', null, projectA, restricted, fixtureName('Seed private project board', '私人專案白板')],
  [boardIds[4], 'dave', teamB, null, open, fixtureName('Seed other team board', '乙組測試白板')],
  [s26.boards[0], 'alice', null, s26.site, open, fixtureName('S26 01 | Project access', 'S26 01｜依專案權限')],
  [s26.boards[1], 'alice', null, s26.site, open, fixtureName('S26 02 | Homepage design', 'S26 02｜首頁設計')],
  [s26.boards[2], 'alice', null, s26.site, open, fixtureName('S26 03 | Board removal', 'S26 03｜單板移除')],
  [s26.boards[3], 'alice', null, s26.removed, open, fixtureName('S26 04 | Project removal', 'S26 04｜專案移除')],
  [s26.boards[4], 'alice', null, null, null, fixtureName('S26 05 | Personal sharing', 'S26 05｜個人分享')],
];
const query = (db, sql, args = []) => db.execute(sql, args);
const insert = (db, table, columns, values) => query(db,
  `INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`, values);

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

async function seedOriginalPermissions(db) {
  for (const [team, who, role] of [[teamA,'alice','擁有者'],[teamA,'bob','編輯者'],[teamA,'carol','檢視者'],[teamB,'dave','擁有者'],[teamB,'erin','編輯者']]) {
    await insert(db, 'team_members', ['team_id','email','role','user_id'], [team,email(who),role,ids[who]]);
  }
  for (const [project,who,role,source] of [[projectA,'alice','擁有者','team'],[projectA,'bob','編輯者','team'],[projectB,'dave','擁有者','team']]) {
    await insert(db, 'project_members', ['project_id','user_id','role','source'], [project,ids[who],role,source]);
  }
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
}

async function addBoard(db, [id, creator, team, project, mode, name]) {
  const personal = !project && !team;
  await insert(db, 'boards', ['id','created_by_user_id','owner_user_id','direct_team_id','project_id','access_mode','name','metadata_json','revision'],
    [id,ids[creator],personal ? ids[creator] : null,team,project,mode,name,'{}',3]);
  const hasWorkflow = id === boardIds[0];
  const graph = hasWorkflow ? standardWorkflow() : { nodes: [], edges: [], groups: [] };
  const initial = initialYjsSnapshot(graph, { includeProjection: true });
  const parts = splitReactFlowBoardGraph(initial.projectedGraph);
  await insert(db,'board_modules',['board_id','module_type','schema_version','revision','data_json','updated_by_user_id'],
    [id,'canvas',1,1,JSON.stringify(parts.canvas),ids[creator]]);
  await insert(db,'workflows',['id','board_id','owner_account_id','name','graph_json','updated_by_user_id'],
    [id,id,ids[creator],hasWorkflow ? fixtureName('Seed multi-batch workflow','多批次測試工作流程') : fixtureName('Seed empty workflow','空白測試工作流程'),JSON.stringify(parts.workflow),ids[creator]]);
  await insert(db,'board_yjs_snapshots',['board_id','revision','through_update_seq','state_update','state_vector'],
    [id,1,0,Buffer.from(initial.stateUpdate),Buffer.from(initial.stateVector)]);
  await insert(db,'board_comment_projection_state',['board_id','board_revision','through_update_seq'],[id,3,0]);
}

// Fixed IDs identify the workspace. A missing grant is never evidence that an
// account should be re-invited, or that a removed board rule should be recreated.
async function prepareStandard(db, checkOnly) {
  if (localDev) {
    const [legacy] = await query(db, `SELECT email FROM user_accounts WHERE email IN (${emailSlots})`, accountNames.map(legacyEmail));
    if (!legacy.length) email = name => `${name}@test.com`;
  }
  const [existing] = await query(db, 'SELECT id FROM teams WHERE id IN (?,?,?)' + (checkOnly ? '' : ' FOR UPDATE'),
    [teamA, teamB, s26.team]);
  const fresh = !existing.length;
  const addS26 = !existing.some(row => row.id === s26.team);
  if (!fresh && existing.length !== (addS26 ? 2 : 3)) {
    throw Error('一般測試團隊不完整，請核對原資料。 / Incomplete development teams. Check existing data.');
  }
  if (checkOnly && addS26) {
    throw Error('尚未匯入 S26 練習。請執行 npm run db:seed:local 選 1。 / Run npm run db:seed:local and choose 1 to add S26.');
  }

  const missing = [];
  for (const name of accountNames) {
    const [[user]] = await query(db, 'SELECT id,display_name FROM user_accounts WHERE email=?', [email(name)]);
    if (!user) { missing.push(name); continue; }
    if (user.display_name !== `Seed ${name}`) {
      throw Error('測試信箱已由其他帳號使用。 / Test email belongs to another account.');
    }
    if (!checkOnly || (name === 'alice' && password)) await requireSeedLogin(db, email(name), password);
    ids[name] = user.id;
  }
  if (!fresh && missing.length) throw Error('一般測試帳號不完整。 / Missing development accounts.');
  if (addS26) {
    for (const name of missing) {
      const result = await registerAccount(db, { email: email(name), displayName: `Seed ${name}`, password });
      assert.equal(result.status, 201, '測試帳號建立失敗，請檢查密碼及信箱。 / Check test password and email.');
      ids[name] = result.body.id;
    }
    if (missing.includes('alice')) await requireSeedLogin(db, email('alice'), password);
    for (const [id, owner, name] of teams) {
      if (fresh || id === s26.team) await insert(db, 'teams', ['id','name','owner_email','owner_user_id'], [id,name,email(owner),ids[owner]]);
    }
    for (const [id, team, owner, privacy, name] of projects) {
      if (fresh || team === s26.team) await insert(db, 'projects', ['id','team_id','name','owner_user_id','visibility'], [id,team,name,ids[owner],privacy]);
    }
    for (const board of boards) {
      if (fresh || s26.boards.includes(board[0])) await addBoard(db, board);
    }
    if (fresh) await seedOriginalPermissions(db);
    await seedPermissions(db, s26, ids, email, uuid);
  }
  return check(db, accountNames.length, fresh, addS26);
}

async function verifyWorkspace(db) {
  const error = '測試資料歸屬已變更或不完整，請核對原資料。 / Development workspace moved or incomplete.';
  for (const [id, owner] of teams) {
    const [[row]] = await query(db, 'SELECT id FROM teams WHERE id=? AND owner_user_id=?', [id, ids[owner]]);
    assert.ok(row, error);
  }
  for (const [id, team, owner] of projects) {
    const [[row]] = await query(db, 'SELECT id FROM projects WHERE id=? AND team_id=? AND owner_user_id=?', [id, team, ids[owner]]);
    assert.ok(row, error);
  }
  for (const [id, creator, team, project] of boards) {
    const [[row]] = await query(db, `SELECT b.id FROM boards b
      JOIN board_modules m ON m.board_id=b.id AND m.module_type='canvas'
      JOIN workflows w ON w.board_id=b.id JOIN board_yjs_snapshots y ON y.board_id=b.id
      WHERE b.id=? AND b.created_by_user_id=? AND b.owner_user_id <=> ? AND b.direct_team_id <=> ?
        AND b.project_id <=> ? AND b.deleted_at IS NULL AND OCTET_LENGTH(y.state_update)>0`,
      [id, ids[creator], !team && !project ? ids[creator] : null, team, project]);
    assert.ok(row, error);
  }
}

async function check(db, expectedRows, fresh = false, added = false) {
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
  assert.equal(counts.user_accounts, expectedRows);
  assert.equal(counts.boards, expectedRows ? boards.length : 0,
    '一般測試白板數不符，請核對原資料。 / Unexpected development board count.');
  const stats = { schemaTables:schemaContract.tables.length, foreignKeys:fk.length, accounts:counts.user_accounts,
    boards:counts.boards, ...(localDev ? { loginEmails: accountNames.map(email) } : {}), tableCounts:counts };
  if (!expectedRows) return stats;

  await verifyWorkspace(db);
  const [[flow]] = await query(db, 'SELECT graph_json AS graph FROM workflows WHERE board_id=?', [boardIds[0]]);
  const stored = typeof flow.graph === 'string' ? JSON.parse(flow.graph) : flow.graph;
  const { verifiedWorkflows, warnings = [] } = await verifyStandardWorkflow(boardIds[0], stored, fresh);
  const acl = createTeamBoardAclAdapter(db);
  const roles = await acl.getBoardRoles(db, [['bob',1],['carol',2],['dave',1],['bob',0],['carol',0]]
    .map(([name, index]) => ({ boardId: boardIds[index], userId: ids[name], email: email(name) })));
  if (roles.some((role, i) => role !== ['editor','viewer',null,null,'guest-viewer'][i])) {
    assert.ok(!fresh, '一般白板初始權限不符。 / Invalid initial development roles.');
    warnings.push('原有白板權限已變更，保留目前狀態。 / Original board permissions have changed and were preserved.');
  }
  const summary = await checkPermissions(db, s26, ids, email, acl);
  if (summary.changed.length) {
    assert.ok(!added, 'S26 初始權限不符。 / Invalid initial S26 permissions.');
    warnings.push('S26 練習已變更，保留目前狀態。 / S26 changes preserved. ' + summary.changed.join(', '));
  }
  return { ...stats, verifiedWorkflows, warnings, s26: { added, ...summary } };
}

async function reset(db) {
  await db.beginTransaction();
  try {
    const [seedAccounts] = await query(db,"SELECT id FROM user_accounts WHERE email LIKE 's14-seed-%@example.test'");
    if (seedAccounts.length > accountNames.length) throw new Error('Unexpected seed account count; refusing reset');
    for (const [id] of boards) {
      await query(db,'DELETE FROM comments WHERE board_id=? AND comment_id=?',[id,board('comment-reply')]);
      await query(db,'DELETE FROM comments WHERE board_id=?',[id]);
      await query(db,'DELETE FROM workflows WHERE board_id=?',[id]);
      await query(db,'DELETE FROM board_invitations WHERE board_id=?',[id]);
      await query(db,'DELETE FROM boards WHERE id=?',[id]);
    }
    await query(db,'DELETE FROM team_invitations WHERE id=?',[uuid('team-invite-erin')]);
    for (const [id] of projects) await query(db,'DELETE FROM projects WHERE id=?',[id]);
    for (const [id] of teams) await query(db,'DELETE FROM teams WHERE id=?',[id]);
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
