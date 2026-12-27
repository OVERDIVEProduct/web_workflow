// Called only after seed.js has verified the target, public key and schema.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { registerAccount, verifyAccount } from '../apps/api/src/registerAccount.js';
import { createTeamBoardAclAdapter } from '../apps/api/src/boardModules/teamBoardAcl.js';
import { MysqlCommentRepository } from '../apps/api/src/boardModules/mysqlCommentRepository.js';
import { MysqlCommentProjectionState } from '../apps/api/src/boardModules/mysqlCommentProjectionState.js';
import { boardAccessMode } from '../apps/api/src/boardModules/boardAccessMode.js';
import { boardModuleRegistry, MysqlBoardRepository, MysqlYjsRepository, splitReactFlowBoardGraph } from '../apps/api/src/boardModules/index.js';
import { runWorkflow } from '../apps/worker/src/engine.js';
import { demoStations } from './demo-graphs.js';
import { demoSnapshot } from './demo-comments.js';
import { demoBoards, demoMembers, demoProjects, demoTeams } from './demo-workspace.js';
import { checkAutomation } from './demo-automation.js';
import { seedSharing } from './demo-sharing.js';

// The original three-seat edition predates the fourth board in this project.
const originalCityKeys = new Set(['live', 'discussion', 'offline']);
const access = board => board.restricted ? '僅限指定成員' : '團隊成員皆可存取';

export async function addBoard(db, repository, board, users) {
  const team = board.project?.team;
  const owner = users[team?.owner ?? 0];
  const editor = team ? users[team.roles.indexOf('編輯者')] : owner;
  const userId = owner.id;
  const { id, name, description, priority } = board;
  await repository.createBoard(db, {
    id, projectId: board.project?.id ?? null, createdByUserId: userId, name, metadata: { description, priority, creationMode: 'n8n' },
  });
  if (team) await boardAccessMode.write(db, id, access(board));
  if (board.restricted) {
    for (const member of users.slice(1, 3)) {
      await db.execute('INSERT INTO board_member_rules (board_id,user_id,is_allowed,role_override) VALUES (?,?,1,?)',
        [id, member.id, member.role]);
    }
  }

  const { projectedGraph, comments, verifiedAuthors, ...snapshot } =
    demoSnapshot(id, board.graph(), board.threads, owner, editor);
  const parts = splitReactFlowBoardGraph(projectedGraph);
  for (const type of ['canvas', 'workflow']) {
    const adapter = boardModuleRegistry.get(type);
    const data = parts[type];
    boardModuleRegistry.validateEnvelope({ type, schemaVersion: adapter.currentSchemaVersion, data });
    await adapter.save(id, data, { repository, executor: db, expectedRevision: 0, actor: { userId } });
  }
  await new MysqlYjsRepository().saveSnapshot(db, { boardId: id, ...snapshot, expectedRevision: 0, throughUpdateSeq: 0 });
  const { revision } = await repository.lockBoard(db, id);
  // These conversations are part of the initial state, not live notification events.
  const saved = await new MysqlCommentRepository().applyChanges(db, id, [], comments, { verifiedAuthors });
  assert.equal(saved.inserted, board.threads.length * 2);
  await new MysqlCommentProjectionState().activate(db, id, { boardRevision: revision, throughUpdateSeq: 0 });
}

async function checkFlow(board, graph) {
  // The preflight must never fetch real data, including when someone edits a stored URL.
  const expected = board.graph();
  const http = expected.nodes.find(node => node.type === 'httpRequest');
  let requests = 0;
  const run = await runWorkflow({ id: board.id, ...graph }, {
    triggerId: 'trigger',
    fetchImpl: async (url, options) => {
      requests++;
      assert.equal(options.method, 'GET');
      assert.ok(http && url.href === http.data.config.url, 'Demo HTTP 網址已變更。');
      return Response.json(demoStations);
    },
  });
  const outputId = graph.nodes.find(node => node.type === 'output')?.id;
  const output = run.nodeRuns.find(step => step.nodeId === outputId);
  assert.ok(run.status === 'success' && requests === (http ? 1 : 0) && output, board.name + ' 無法完成預期流程。');
  assert.deepEqual(output.inputItems.map(({ json }) => json.可借車輛), [24, 19, 15, 11, 7], board.name + ' 排行結果不符。');
}

async function createAccounts(db, users, password) {
  for (const member of demoMembers.slice(users.length)) {
    const result = await registerAccount(db, { ...member, password });
    if (result.status !== 201) throw Error(`${member.email} 無法建立。請確認密碼規則及 Email 是否已被使用，勿重設舊帳號。`);
    const id = result.body.id;
    await db.execute("UPDATE user_accounts SET onboarding_stage='done' WHERE id=? AND onboarding_stage='home'", [id]);
    users.push({ ...member, id });
  }
}

async function readAccounts(db, password, members) {
  const users = [];
  for (const member of members) {
    const result = await verifyAccount(db, { email: member.email, password });
    assert.equal(result.status, 200, member.email + ' 登入驗證失敗，請確認原本的 Demo 密碼。');
    users.push({ ...member, id: result.body.id, displayName: result.body.displayName });
  }
  return users;
}

async function createWorkspace(db, repository, users, upgrade) {
  for (const team of demoTeams.slice(upgrade ? 1 : 0)) {
    const owner = users[team.owner];
    await db.execute('INSERT INTO teams (id,name,owner_email,owner_user_id) VALUES (?,?,?,?)',
      [team.id, team.name, owner.email, owner.id]);
    for (const [index, role] of team.roles.entries()) {
      if (role) await db.execute('INSERT INTO team_members (team_id,email,role,user_id) VALUES (?,?,?,?)',
        [team.id, users[index].email, role, users[index].id]);
    }
  }
  for (const project of demoProjects.slice(upgrade ? 1 : 0)) {
    await db.execute("INSERT INTO projects (id,team_id,name,description,owner_user_id,visibility,priority) VALUES (?,?,?,?,?,'Public','high')",
      [project.id, project.team.id, project.name, project.description, users[project.team.owner].id]);
  }

  const added = demoBoards.filter(board => !upgrade || !originalCityKeys.has(board.key));
  for (const board of added) await addBoard(db, repository, board, users);

  // Do not even add a favorite, a pending request or a new guest to a legacy board.
  const ids = Object.fromEntries(added.map(board => [board.key, board.id]));
  await seedSharing(db, users, {
    discussion: upgrade ? ids.research : ids.discussion,
    live: upgrade ? ids.journey : ids.live,
    offline: upgrade ? ids.journey : ids.offline,
    recommendation: upgrade ? ids.planning : ids.offline,
    highOrder: ids.highOrder, stock: ids.stock, architecture: ids.architecture,
  });
  return added;
}

// Identity and scope must match before supplementing a legacy workspace. Renamed
// boards, custom contents, invitation decisions and board-specific ACLs are user data.
async function verifyWorkspace(db, users, legacy) {
  for (const team of demoTeams.slice(0, legacy ? 1 : undefined)) {
    const [[row]] = await db.execute('SELECT owner_user_id AS owner FROM teams WHERE id=?', [team.id]);
    assert.ok(row?.owner === users[team.owner].id, team.name + ' 擁有者不符 / Unexpected team owner');
    const [roles] = await db.execute('SELECT user_id,role FROM team_members WHERE team_id=?', [team.id]);
    for (const [index, role] of team.roles.entries()) {
      if (role) assert.ok(roles.some(r => r.user_id === users[index].id && r.role === role),
        team.name + ' 成員或角色已變更，停止匯入。 / Membership changed. Import stopped.');
    }
  }
  for (const project of demoProjects.slice(0, legacy ? 1 : undefined)) {
    const [[row]] = await db.execute("SELECT id FROM projects WHERE id=? AND team_id=? AND owner_user_id=? AND visibility='Public'",
      [project.id, project.team.id, users[project.team.owner].id]);
    assert.ok(row, project.name + ' 專案歸屬或公開範圍已變更 / Project scope changed');
  }
  const boards = [];
  for (const board of demoBoards) {
    if (legacy && !originalCityKeys.has(board.key)) continue;
    const owner = users[board.project?.team.owner ?? 0].id;
    const [[stored]] = await db.execute(`SELECT b.name FROM boards b
      JOIN board_comment_projection_state s ON s.board_id=b.id
      JOIN board_yjs_snapshots y ON y.board_id=b.id
      JOIN board_modules m ON m.board_id=b.id AND m.module_type='canvas'
      JOIN workflows w ON w.board_id=b.id
      WHERE b.id=? AND b.project_id <=> ? AND b.created_by_user_id=? AND b.direct_team_id IS NULL
        AND b.owner_user_id <=> ? AND b.deleted_at IS NULL AND OCTET_LENGTH(y.state_update)>0`,
      [board.id, board.project?.id ?? null, owner, board.project ? null : owner]);
    assert.ok(stored, board.name + ' 白板已移動、刪除或內容不完整。 / Board moved, deleted or incomplete.');
    boards.push({name: stored.name, path: '/workflows/' + board.id});
  }
  return boards;
}

async function verifyBoards(db, repository, users, added, upgrade) {
  const acl = createTeamBoardAclAdapter(db);
  const warnings = [];
  let verifiedWorkflows = 0;
  let guestEditor = false;
  for (const board of demoBoards) {
    const team = board.project?.team;
    const expected = users.map((_, i) => {
      if (!team) return i === 0 ? 'owner' : null;
      if (i === 4 && board.key === 'architecture') return 'guest-viewer';
      if (i === 3 && board.key === (upgrade ? 'research' : 'discussion')) return 'guest-editor';
      return ({ '擁有者': 'owner', '編輯者': 'editor', '檢視者': 'viewer' })[team.roles[i]] ?? null;
    });
    const subjects = users.map(user => ({ boardId: board.id, userId: user.id, email: user.email }));
    const roles = await acl.getBoardRoles(db, subjects);
    if (added.includes(board)) {
      assert.deepEqual(roles, expected, board.name + ' 的成員權限不符。');
    } else if (expected.some((role, i) => role && role !== 'guest-editor' && roles[i] !== role)) {
      warnings.push(board.name + ' 的示範角色已變更，保留目前權限。 / Board roles changed and preserved.');
    }
    if (['discussion', 'research'].includes(board.key) && roles[3] === 'guest-editor') guestEditor = true;

    if (!board.automation && !['live', 'commute', 'offline'].includes(board.key)) continue;
    const { data } = await repository.getModule(db, board.id, 'workflow');
    // Only run known fixture graphs. Never execute user-edited workflow commands during import.
    if (!isDeepStrictEqual(data, splitReactFlowBoardGraph(board.graph()).workflow)) {
      assert.ok(!added.includes(board), board.name + ' 新增的流程資料不符 / Stored workflow mismatch');
      warnings.push(board.name + ' 與預設流程不同，已保留並跳過試跑。 / Custom workflow preserved, test skipped.');
      continue;
    }
    if (board.automation) await checkAutomation(board.key, data);
    else await checkFlow(board, data);
    verifiedWorkflows++;
  }
  if (!guestEditor) warnings.push('D 的跨團隊白板編輯權限已變更，未重新授權。 / Guest editor access changed and preserved.');
  return { verifiedWorkflows, warnings };
}

export async function prepareDemo(db, password, checkOnly) {
  const repository = new MysqlBoardRepository(db);
  const slots = demoTeams.map(() => '?').join(',');
  const [existing] = await db.execute(`SELECT id FROM teams WHERE id IN (${slots})` + (checkOnly ? '' : ' FOR UPDATE'),
    demoTeams.map(team => team.id));
  const fresh = existing.length === 0;
  const legacy = existing.length === 1 && existing[0].id === demoTeams[0].id;
  // The original five-seat edition assigns other owners to the store and events
  // teams. Changing ownership here would also change access to users' edits.
  if (existing.length === 3 && demoTeams.slice(0, 3).every(team => existing.some(row => row.id === team.id))) {
    throw Error('偵測到舊版三團隊或缺少開發團隊。未變更權限或資料。請用獨立的新開發庫匯入四團隊版。 / Use a separate fresh development database for the four-team demo.');
  }
  if (!fresh && !legacy && existing.length !== demoTeams.length) {
    throw Error('Demo 團隊不完整，請核對原始資料。 / Incomplete Demo workspace. Check existing data.');
  }
  if (checkOnly && (fresh || legacy)) {
    throw Error('尚未匯入五人 Demo，請執行 npm run db:seed:local 並選 2。 / Run npm run db:seed:local and choose 2 to import the five-account Demo.');
  }

  let added = [];
  let status = 'Demo 結構檢查通過，未修改既有資料 / Workspace verified, no changes';
  if (fresh || legacy) {
    const users = fresh ? [] : await readAccounts(db, password, demoMembers.slice(0, 3));
    if (legacy) {
      await verifyWorkspace(db, users, true);
      // Only known factory names can be upgraded. Never replace a custom name.
      for (const [i, user] of users.entries()) {
        const member = demoMembers[i];
        if (!member.previous.includes(user.displayName)) continue;
        const [change] = await db.execute('UPDATE user_accounts SET display_name=? WHERE id=? AND BINARY display_name=BINARY ?',
          [member.displayName, user.id, user.displayName]);
        assert.equal(change.affectedRows, 1, 'Demo 姓名已變更 / Display name changed');
        user.displayName = member.displayName;
      }
    }
    await createAccounts(db, users, password);
    added = await createWorkspace(db, repository, users, legacy);
    status = legacy ? 'Demo 已升級，原有白板及權限已保留 / Demo upgraded, existing boards and permissions preserved'
      : 'Demo 已建立並通過檢查 / Demo created and verified';
  }

  const users = await readAccounts(db, password, demoMembers);
  const boards = await verifyWorkspace(db, users, false);
  const checks = await verifyBoards(db, repository, users, added, legacy);
  return {
    status, ...checks, members: users.map(({ email, displayName, role }) => ({ email, displayName, role })),
    teams: demoTeams.map(t => t.name), projects: demoProjects.map(p => p.name), boards,
  };
}
