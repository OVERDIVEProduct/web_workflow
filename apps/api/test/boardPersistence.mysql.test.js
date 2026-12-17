import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as Y from "yjs";

const ALLOWED_SCHEMAS = new Set(["overdrive_v41_test", "overdrive_v41_upgrade_test"]);
const host = process.env.MYSQL_TEST_HOST ?? "";
const port = Number(process.env.MYSQL_TEST_PORT ?? process.env.MYSQL_PORT ?? 0);
const freshDatabase = process.env.MYSQL_TEST_DATABASE ?? "";
const upgradeDatabase = process.env.MYSQL_TEST_UPGRADE_DATABASE ?? "";
const username = process.env.MYSQL_USER ?? "";
const hasPassword = Boolean(process.env.MYSQL_PASSWORD || process.env.MYSQL_PASSWORD_FILE);
const safeTestConfig = host === "127.0.0.1" && Number.isInteger(port) && port >= 1 && port <= 65535 &&
  username === "overdrive_v41_test" && hasPassword &&
  freshDatabase === "overdrive_v41_test" && upgradeDatabase === "overdrive_v41_upgrade_test" &&
  ALLOWED_SCHEMAS.has(freshDatabase) && ALLOWED_SCHEMAS.has(upgradeDatabase);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function splitSqlStatements(source) {
  const statements = [];
  let current = "";
  let quote = "";
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (lineComment) {
      if (char === "\n") { lineComment = false; current += "\n"; }
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") { blockComment = false; index += 1; }
      continue;
    }
    if (quote) {
      current += char;
      if (char === "\\" && quote !== "`") { current += next ?? ""; index += 1; continue; }
      if (char === quote) {
        if (next === quote) { current += next; index += 1; }
        else quote = "";
      }
      continue;
    }
    if (char === "-" && next === "-" && /\s/.test(source[index + 2] ?? "")) { lineComment = true; index += 1; continue; }
    if (char === "#") { lineComment = true; continue; }
    if (char === "/" && next === "*") { blockComment = true; index += 1; continue; }
    if (["'", '"', "`"].includes(char)) { quote = char; current += char; continue; }
    if (char === ";") {
      if (current.trim()) statements.push(current.trim());
      current = "";
    } else current += char;
  }
  if (quote || blockComment) throw new Error("SQL source has an unterminated quote or comment.");
  if (current.trim()) statements.push(current.trim());
  return statements;
}

function tableName(statement) {
  return /^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+`?([a-z0-9_]+)`?/i.exec(statement)?.[1]?.toLowerCase();
}

function extractBaseTableStatements(source, expectedNames) {
  const statements = splitSqlStatements(source);
  const result = [];
  for (const statement of statements) {
    if (/^CREATE\s+DATABASE\s+IF\s+NOT\s+EXISTS\s+`?overdrive`?\b/i.test(statement)) continue;
    if (/^USE\s+`?overdrive`?$/i.test(statement)) continue;
    const name = tableName(statement);
    if (!name || !expectedNames.has(name)) throw new Error(`Refusing unexpected base-schema SQL statement: ${statement.slice(0, 80)}`);
    result.push(statement);
  }
  assert.deepEqual(new Set(result.map(tableName)), expectedNames, "Base schema files must define exactly the allowlisted tables.");
  return result;
}

function validateMigrationStatements(source) {
  const statements = splitSqlStatements(source);
  const executable = [];
  const createNames = new Set();
  let useCount = 0;
  assert.doesNotMatch(source, /\b(?:DROP\s+(?:DATABASE|SCHEMA|TABLE)|TRUNCATE\s+TABLE|DELETE\s+FROM)\b/i,
    "Migration must not contain destructive SQL.");
  for (const statement of statements) {
    if (/^USE\s+`?overdrive`?$/i.test(statement)) { useCount += 1; continue; }
    if (/^CREATE\s+DATABASE\b/i.test(statement)) throw new Error("Refusing a CREATE DATABASE statement in the V4.1 migration.");
    const table = tableName(statement);
    if (/^CREATE\s+TABLE\b/i.test(statement)) {
      if (!table || !new Set(["boards", "board_modules", "board_yjs_snapshots", "board_yjs_updates"]).has(table)) {
        throw new Error(`Refusing unexpected migration table: ${table ?? "unknown"}.`);
      }
      createNames.add(table);
      executable.push(statement);
      continue;
    }
    if (/^SET\s+@(?:has_board_id|has_schema_version|has_revision|has_updated_by|has_board_unique|has_board_fk|has_updated_by_fk|ddl)\s*=/i.test(statement)) {
      for (const [, literal] of statement.matchAll(/'((?:''|[^'])*)'/g)) {
        const unescaped = literal.replaceAll("''", "'");
        if (/\b(?:ALTER|CREATE|DROP|DELETE|TRUNCATE|UPDATE)\s+TABLE\b/i.test(unescaped) &&
            !/^ALTER\s+TABLE\s+workflows\s+(?:ADD\s+COLUMN|ADD\s+(?:UNIQUE\s+)?KEY|ADD\s+CONSTRAINT)\b/i.test(unescaped)) {
          throw new Error(`Refusing unexpected dynamic migration SQL: ${unescaped}`);
        }
      }
      executable.push(statement);
      continue;
    }
    if (/^(?:PREPARE\s+v41_stmt\s+FROM\s+@ddl|EXECUTE\s+v41_stmt|DEALLOCATE\s+PREPARE\s+v41_stmt)$/i.test(statement)) {
      executable.push(statement);
      continue;
    }
    if (/^UPDATE\s+workflows\s+w\s+JOIN\s+boards\s+b\s+ON\s+BINARY\s+b\.id\s*=\s*BINARY\s+w\.id\s+SET\s+w\.board_id\s*=\s*b\.id\s+WHERE\s+w\.board_id\s+IS\s+NULL$/i.test(statement.replace(/\s+/g, " "))) {
      executable.push(statement);
      continue;
    }
    throw new Error(`Refusing unexpected V4.1 migration SQL statement: ${statement.slice(0, 100)}`);
  }
  assert.equal(useCount, 1, "Expected exactly one original USE overdrive directive, which is omitted during execution.");
  assert.deepEqual(createNames, new Set(["boards", "board_modules", "board_yjs_snapshots", "board_yjs_updates"]));
  return executable;
}

test("test SQL is restricted to allowlisted table definitions and non-destructive V4.1 statements", async () => {
  const [base, accounts, migration] = await Promise.all([
    readFile(resolve(root, "mysql/建立資料庫.sql"), "utf8"),
    readFile(resolve(root, "mysql/建立註冊帳號資料表.sql"), "utf8"),
    readFile(resolve(root, "mysql/migrations/001_board_persistence.sql"), "utf8"),
  ]);
  const baseTables = extractBaseTableStatements(base, new Set(["workflows", "members"]));
  const accountTables = extractBaseTableStatements(accounts, new Set(["user_accounts", "account_sessions"]));
  const safeMigration = validateMigrationStatements(migration);
  assert.deepEqual([...baseTables.map(tableName)], ["workflows", "members"]);
  assert.deepEqual([...accountTables.map(tableName)], ["user_accounts", "account_sessions"]);
  assert.ok(safeMigration.length > 0);
  assert.throws(() => validateMigrationStatements("USE mysql; SELECT 1;"));
  assert.throws(() => validateMigrationStatements("CREATE DATABASE overdrive; USE overdrive;"));
  assert.throws(() => validateMigrationStatements("USE overdrive; DROP TABLE boards;"));
});

function getRowValue(row) { return row[Object.keys(row)[0]]; }

async function assertSafeConnection(connection, schema, username) {
  const [[identity]] = await connection.query("SELECT DATABASE() AS schemaName, @@port AS serverPort, CURRENT_USER() AS currentUser");
  assert.equal(identity.schemaName, schema);
  assert.equal(Number(identity.serverPort), port);
  assert.equal(identity.currentUser, `${username}@127.0.0.1`);
  const [[visibleSchemas]] = await connection.query(
    "SELECT COUNT(*) AS count FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN (?, ?)",
    [...ALLOWED_SCHEMAS],
  );
  assert.equal(Number(visibleSchemas.count), 2, "Both named test schemas must exist.");
  const [grantRows] = await connection.query("SHOW GRANTS");
  const grants = grantRows.map(getRowValue).join("\n");
  assert.doesNotMatch(grants, /GRANT\s+(?!USAGE)[^\n]*\sON\s+`?\*`?\.\*/i,
    "The test user must not hold global database privileges.");
  for (const allowed of ALLOWED_SCHEMAS) assert.ok(grants.includes(allowed), `Test user lacks a grant for ${allowed}.`);
  const scopes = [...grants.matchAll(/\bON\s+`?([a-z0-9_*]+)`?\.\*/gi)].map(match => match[1]);
  for (const scope of scopes) {
    if (scope === "*") assert.match(grants, /GRANT\s+USAGE\s+ON\s+`?\*`?\.\*/i);
    else assert.ok(ALLOWED_SCHEMAS.has(scope), `Unexpected database grant scope: ${scope}.`);
  }
}

async function initializeBaseSchema(connection) {
  const base = await readFile(resolve(root, "mysql/建立資料庫.sql"), "utf8");
  const accounts = await readFile(resolve(root, "mysql/建立註冊帳號資料表.sql"), "utf8");
  const statements = [
    ...extractBaseTableStatements(base, new Set(["workflows", "members"])),
    ...extractBaseTableStatements(accounts, new Set(["user_accounts", "account_sessions"])),
  ];
  for (const statement of statements) await connection.query(statement);
}

async function runV41Migration(connection) {
  const [[identity]] = await connection.query("SELECT DATABASE() AS schemaName");
  assert.ok(ALLOWED_SCHEMAS.has(identity.schemaName), `Refusing migration outside test schemas: ${identity.schemaName}.`);
  const source = await readFile(resolve(root, "mysql/migrations/001_board_persistence.sql"), "utf8");
  for (const statement of validateMigrationStatements(source)) await connection.query(statement);
  // After independently checking V4.1 DDL, add the current repository's parent tables/scope columns in this isolated fixture.
  const [[scopeColumn]]=await connection.query("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='boards' AND COLUMN_NAME='owner_user_id'");
  if(!Number(scopeColumn.n)) {
    const {schemaContract}=await import('../src/schemaContract.js');
    for(const t of schemaContract.tables.filter(t=>['teams','team_members','projects','project_members'].includes(t.name))) await connection.query(t.ddl);
    const ownership=await readFile(resolve(root,'mysql/migrations/009_board_ownership.sql'),'utf8');
    for(const statement of ownership.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean))await connection.query(statement);
  }
}

async function tableNames(connection) {
  const [rows] = await connection.execute(
    "SELECT TABLE_NAME AS tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()",
  );
  return new Set(rows.map(row => row.tableName));
}

async function assertV41Schema(connection) {
  const tables = await tableNames(connection);
  for (const name of ["boards", "board_modules", "workflows", "board_yjs_snapshots", "board_yjs_updates"]) {
    assert.ok(tables.has(name), `Missing migrated table ${name}.`);
  }
  for (const column of ["board_id", "schema_version", "revision", "updated_by_user_id"]) {
    const [[row]] = await connection.execute(
      "SELECT COUNT(*) AS count FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workflows' AND COLUMN_NAME = ?",
      [column],
    );
    assert.equal(Number(row.count), 1, `Missing workflows.${column}.`);
  }
  const [indexes] = await connection.execute(
    "SELECT TABLE_NAME AS tableName, INDEX_NAME AS indexName, NON_UNIQUE AS nonUnique FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()",
  );
  const hasUnique = (table, index) => indexes.some(row => row.tableName === table && row.indexName === index && Number(row.nonUnique) === 0);
  assert.ok(hasUnique("workflows", "uq_workflows_board_id"));
  assert.ok(hasUnique("board_yjs_updates", "uq_board_yjs_update_hash"));
  assert.ok(indexes.some(row => row.tableName === "board_modules" && row.indexName === "PRIMARY"));
  const [foreignKeys] = await connection.execute(
    "SELECT TABLE_NAME AS tableName, CONSTRAINT_NAME AS constraintName FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()",
  );
  for (const [table, key] of [
    ["boards", "fk_boards_creator"], ["board_modules", "fk_board_modules_board"],
    ["workflows", "fk_workflows_board"], ["board_yjs_snapshots", "fk_board_yjs_snapshots_board"],
    ["board_yjs_updates", "fk_board_yjs_updates_board"],
  ]) assert.ok(foreignKeys.some(row => row.tableName === table && row.constraintName === key), `Missing FK ${key}.`);
}

function parseJson(value) { return typeof value === "string" ? JSON.parse(value) : value; }

async function runSchemaIntegration({ pool, connection, repository, service, yjsRepository, schema, upgrade }) {
  const tableSet = await tableNames(connection);
  const wasFresh = !tableSet.has("boards");
  await initializeBaseSchema(connection);
  const userId = randomUUID();
  const legacyWorkflowId = randomUUID();
  const boardId = upgrade ? legacyWorkflowId : randomUUID();
  const workflowId = upgrade ? legacyWorkflowId : boardId;
  let accountInserted = false;
  let boardInserted = false;
  let legacyWorkflowInserted = false;
  try {
    await connection.execute(
      "INSERT INTO user_accounts (id, email, display_name) VALUES (?, ?, ?)",
      [userId, `v41-${schema}@invalid.example`, "V4.1 test"],
    );
    accountInserted = true;
    const legacyGraph = {
      nodes: [{ id: "legacy-trigger", type: "manualTrigger", position: { x: 12, y: 34 }, data: { label: "Old trigger", config: { value: 1 } } }],
      edges: [],
    };
    if (upgrade) {
      await connection.execute(
        "INSERT INTO workflows (id, name, graph_json) VALUES (?, ?, ?)",
        [legacyWorkflowId, "Legacy workflow", JSON.stringify(legacyGraph)],
      );
      legacyWorkflowInserted = true;
    }

    await runV41Migration(connection);
    await assertV41Schema(connection);
    if (upgrade) {
      const [[legacyBeforeBoard]] = await connection.execute("SELECT id, board_id AS boardId, graph_json AS graph FROM workflows WHERE id = ?", [legacyWorkflowId]);
      assert.equal(legacyBeforeBoard.id, legacyWorkflowId);
      assert.equal(legacyBeforeBoard.boardId, null);
      assert.deepEqual(parseJson(legacyBeforeBoard.graph), legacyGraph);
    }

    await connection.execute(
      "INSERT INTO boards (id, project_id, created_by_user_id, name, metadata_json, owner_user_id) VALUES (?, NULL, ?, ?, JSON_OBJECT(), ?)",
      [boardId, userId, upgrade ? "Legacy board" : "Fresh board", userId],
    );
    boardInserted = true;
    await runV41Migration(connection);
    await assertV41Schema(connection);
    if (upgrade) {
      const [[linkedLegacy]] = await connection.execute("SELECT id, board_id AS boardId, graph_json AS graph FROM workflows WHERE id = ?", [legacyWorkflowId]);
      assert.equal(linkedLegacy.id, legacyWorkflowId);
      assert.equal(linkedLegacy.boardId, boardId);
      assert.deepEqual(parseJson(linkedLegacy.graph), legacyGraph);
    }

    const actor = {
      userId,
      async authorizeBoard(_connection, _id, action) {
        return ["board:read", "board:edit", "workflow:execute"].includes(action);
      },
    };
    const graph = {
      nodes: [
        { id: "note-1", type: "stickyNote", position: { x: 5, y: 6 }, style: { width: 180, height: 160 }, data: { label: "Canvas" } },
        { id: "trigger-1", type: "manualTrigger", position: { x: 200, y: 10 }, data: { label: "Trigger", config: { value: "{{ $json.value }}" } } },
        { id: "http-1", type: "httpRequest", position: { x: 400, y: 10 }, data: { label: "HTTP", config: { url: "https://example.invalid" }, pinnedData: { items: [{ json: { value: 9 } }] } } },
      ],
      edges: [
        { id: "canvas-arrow", source: "note-1", target: "trigger-1", type: "arrow", data: { label: "reference" } },
        { id: "workflow-edge", source: "trigger-1", target: "http-1", sourceHandle: "main", targetHandle: "input" },
      ],
      groups: [{ id: "group-1", name: "Cross module", nodeIds: ["note-1", "trigger-1"], edgeIds: ["canvas-arrow"] }],
    };
    const firstWrite = await service.saveReactFlowBoardGraph(boardId, graph, { canvas: 0, workflow: upgrade ? 1 : 0 }, actor);
    assert.deepEqual(firstWrite.moduleRevisions, { canvas: 1, workflow: upgrade ? 2 : 1 });
    const loaded = await service.loadReactFlowBoardGraph(boardId, actor);
    assert.deepEqual(loaded.graph, graph);
    const [[canvasRow]] = await connection.execute("SELECT data_json AS data FROM board_modules WHERE board_id = ? AND module_type = 'canvas'", [boardId]);
    assert.deepEqual(parseJson(canvasRow.data).objects, [graph.nodes[0]]);
    const [[workflowRow]] = await connection.execute("SELECT id, graph_json AS data, revision FROM workflows WHERE board_id = ?", [boardId]);
    assert.equal(workflowRow.id, workflowId);
    assert.deepEqual(parseJson(workflowRow.data), { nodes: graph.nodes.slice(1), edges: [graph.edges[1]] });

    const executionSnapshot = await service.loadWorkflowExecutionSnapshot(boardId, actor);
    assert.equal(executionSnapshot.workflowId, workflowId);
    assert.equal(executionSnapshot.workflowRevision, upgrade ? 2 : 1);
    assert.deepEqual(executionSnapshot.graph.nodes.find(node => node.type === "httpRequest").data.pinnedData, graph.nodes[2].data.pinnedData);

    await assert.rejects(
      service.saveReactFlowBoardGraph(boardId, graph, { canvas: 0, workflow: 0 }, actor),
      error => error.code === "REVISION_CONFLICT",
    );

    const firstConnection = await pool.getConnection();
    const secondConnection = await pool.getConnection();
    try {
      await firstConnection.beginTransaction();
      await repository.lockBoard(firstConnection, boardId);
      await secondConnection.query("SET SESSION innodb_lock_wait_timeout = 3");
      await secondConnection.beginTransaction();
      let secondLockSettled = false;
      const secondLock = repository.lockBoard(secondConnection, boardId).finally(() => { secondLockSettled = true; });
      await new Promise(resolveDelay => setTimeout(resolveDelay, 100));
      assert.equal(secondLockSettled, false, "Second transaction must wait for the board row lock.");
      await firstConnection.commit();
      await secondLock;
      await secondConnection.commit();
    } catch (error) {
      await firstConnection.rollback().catch(() => {});
      await secondConnection.rollback().catch(() => {});
      throw error;
    } finally {
      firstConnection.release();
      secondConnection.release();
    }

    const beforeConcurrent = await repository.transaction(tx => repository.getModule(tx, boardId, "canvas"));
    const competingGraphA = { ...graph, nodes: graph.nodes.map(node => node.id === "note-1" ? { ...node, data: { ...node.data, label: "A" } } : node) };
    const competingGraphB = { ...graph, nodes: graph.nodes.map(node => node.id === "note-1" ? { ...node, data: { ...node.data, label: "B" } } : node) };
    const concurrent = await Promise.allSettled([
      service.saveModule(boardId, { type: "canvas", schemaVersion: 1, data: (await import("../src/boardModules/reactFlowBoardGraph.js")).splitReactFlowBoardGraph(competingGraphA).canvas }, beforeConcurrent.revision, actor),
      service.saveModule(boardId, { type: "canvas", schemaVersion: 1, data: (await import("../src/boardModules/reactFlowBoardGraph.js")).splitReactFlowBoardGraph(competingGraphB).canvas }, beforeConcurrent.revision, actor),
    ]);
    assert.equal(concurrent.filter(item => item.status === "fulfilled").length, 1);
    assert.equal(concurrent.filter(item => item.status === "rejected" && item.reason.code === "REVISION_CONFLICT").length, 1);

    const beforeRollback = await repository.transaction(async tx => ({
      canvas: await repository.getModule(tx, boardId, "canvas"),
      workflow: await repository.getModule(tx, boardId, "workflow"),
    }));
    await assert.rejects(repository.transaction(async tx => {
      await repository.saveModule(tx, { boardId, type: "canvas", schemaVersion: 1, data: { ...beforeRollback.canvas.data, objects: [] }, expectedRevision: beforeRollback.canvas.revision, updatedByUserId: userId });
      await repository.saveModule(tx, { boardId, type: "workflow", schemaVersion: 1, data: { nodes: [], edges: [] }, expectedRevision: beforeRollback.workflow.revision, updatedByUserId: userId });
      throw new Error("force real MySQL transaction rollback");
    }), /force real MySQL transaction rollback/);
    const afterRollback = await repository.transaction(async tx => ({
      canvas: await repository.getModule(tx, boardId, "canvas"),
      workflow: await repository.getModule(tx, boardId, "workflow"),
    }));
    assert.deepEqual(afterRollback, beforeRollback);

    const invalidActor = { ...actor, userId: "22222222-2222-4222-8222-222222222222" };
    await assert.rejects(
      service.saveModule(boardId, { type: "canvas", schemaVersion: 1, data: beforeRollback.canvas.data }, beforeRollback.canvas.revision, invalidActor),
      error => error.code === "ER_NO_REFERENCED_ROW_2",
    );
    assert.deepEqual(await repository.transaction(tx => repository.getModule(tx, boardId, "canvas")), beforeRollback.canvas);

    const yDoc = new Y.Doc();
    const shared = yDoc.getMap("test");
    const origin = {};
    let firstUpdate;
    let secondUpdate;
    yDoc.on("update", (update, updateOrigin) => {
      if (updateOrigin !== origin) return;
      if (shared.has("first")) firstUpdate ??= update;
      if (shared.has("second")) secondUpdate ??= update;
    });
    yDoc.transact(() => shared.set("first", "snapshot"), origin);
    const journalOne = await service.appendYjsUpdate(boardId, firstUpdate, actor);
    assert.equal(journalOne.duplicate, false);
    assert.equal((await service.appendYjsUpdate(boardId, firstUpdate, actor)).duplicate, true);
    const snapshotRevision = await service.saveYjsSnapshot(boardId, {
      stateUpdate: Y.encodeStateAsUpdate(yDoc),
      stateVector: Y.encodeStateVector(yDoc),
      expectedRevision: 0,
      throughUpdateSeq: journalOne.updateSeq,
    }, actor);
    assert.equal(snapshotRevision, 1);
    yDoc.transact(() => shared.set("second", "journal tail"), origin);
    const journalTwo = await service.appendYjsUpdate(boardId, secondUpdate, actor);
    const recovery = await service.loadYjsRecovery(boardId, actor);
    assert.equal(recovery.snapshot.throughUpdateSeq, journalOne.updateSeq);
    assert.equal(recovery.updates.length, 1);
    assert.equal(Number(recovery.updates[0].updateSeq), Number(journalTwo.updateSeq));
    const recoveredDoc = new Y.Doc();
    Y.applyUpdate(recoveredDoc, recovery.snapshot.stateUpdate);
    for (const update of recovery.updates) Y.applyUpdate(recoveredDoc, update.updateData);
    assert.deepEqual(Object.fromEntries(recoveredDoc.getMap("test")), { first: "snapshot", second: "journal tail" });
    yDoc.destroy();
    recoveredDoc.destroy();
    tDiagnostic(`${schema}: migration ${wasFresh ? "initialized from empty schema" : "reapplied to existing schema"}; upgrade=${upgrade}.`);
  } finally {
    if (legacyWorkflowInserted) await connection.execute("DELETE FROM workflows WHERE id = ?", [legacyWorkflowId]).catch(() => {});
    if (boardInserted) await connection.execute("DELETE FROM boards WHERE id = ?", [boardId]).catch(() => {});
    if (accountInserted) await connection.execute("DELETE FROM user_accounts WHERE id = ?", [userId]).catch(() => {});
  }
}

// S01: run only allowlisted CREATE TABLE statements against the explicitly isolated
// schemas. Never execute the source files' USE overdrive directive against a live DB.
const teamMigrationTables = [
  ["004_team_project_access.sql", ["teams", "team_members", "projects"]],
  ["005_board_team_permissions.sql", ["board_access_settings", "board_allowed_members", "board_member_permissions"]],
  ["006_board_team_guest_invitations.sql", ["board_team_guest_invitations"]],
];
async function teamMigrationStatements() {
  const result = [];
  for (const [file, names] of teamMigrationTables) {
    const statements = splitSqlStatements(await readFile(resolve(root, "mysql/migrations", file), "utf8"));
    assert.match(statements.shift() ?? "", /^USE\s+overdrive$/i);
    assert.deepEqual(statements.map(tableName), names, `Unexpected SQL in ${file}`);
    for (const statement of statements) {
      assert.doesNotMatch(statement, /\b(?:DROP|TRUNCATE|DELETE\s+FROM|INSERT\s+INTO|UPDATE\s+[^ ]+\s+SET|GRANT)\b/i);
      result.push(statement);
    }
  }
  return result;
}
test("S01 PR89 test DDL is limited to seven allowlisted table definitions", async () => {
  assert.equal((await teamMigrationStatements()).length, 7);
});
async function runTeamSchemaIntegration({ pool, connection, service, schema }) {
  await assertSafeConnection(connection, schema, username);
  const { schemaContract } = await import('../src/schemaContract.js');
  const statements = schemaContract.tables.filter(t=>['teams','team_members','team_invitations','projects','project_members','board_access_settings','board_allowed_members','board_member_permissions','board_team_guest_invitations','board_invitations','board_members','board_member_rules'].includes(t.name)).map(t=>t.ddl);
  for (let pass = 0; pass < 2; pass++) for (const sql of statements) await connection.query(sql);
  const tables = await tableNames(connection);
  for (const [, names] of teamMigrationTables) for (const name of names) assert.ok(tables.has(name), `Missing ${name}`);
  const { createTeamBoardAclAdapter } = await import("../src/boardModules/teamBoardAcl.js");
  const acl = createTeamBoardAclAdapter(pool);
  const users = Array.from({ length: 3 }, () => ({ userId: randomUUID(), email: `${randomUUID()}@invalid.example` }));
  const [owner, editor, viewer] = users;
  const teamId = randomUUID(), projectId = randomUUID();
  const insertedUsers = [];
  let boardId, teamInserted = false;
  const actor = principal => ({ ...principal, personalBoard: true,
    authorizeProjectCreate: (tx, target, action) => acl.authorizeProjectCreate(tx, { ...principal, projectId: target, action }),
    authorizeBoard: (tx, id, action) => acl.authorizeBoard(tx, { ...principal, boardId: id, action }),
  });
  try {
    for (const user of users) {
      await connection.execute("INSERT INTO user_accounts (id,email,display_name) VALUES (?,?,?)", [user.userId,user.email,"S01 isolated fixture"]);
      insertedUsers.push(user.userId);
    }
    await connection.execute("INSERT INTO teams (id,name,owner_email,owner_user_id) VALUES (?,?,?,?)", [teamId,"S01 fixture",owner.email,owner.userId]); teamInserted=true;
    await connection.execute("INSERT INTO team_members (team_id,email,role,user_id) VALUES (?,?,?,?),(?,?,?,?),(?,?,?,?)", [teamId,owner.email,"擁有者",owner.userId,teamId,editor.email,"編輯者",editor.userId,teamId,viewer.email,"檢視者",viewer.userId]);
    await connection.execute("INSERT INTO projects (id,team_id,name,visibility) VALUES (?,?,?,'Public')", [projectId,teamId,"S01 fixture"]);
    const created = await service.createReactFlowBoard({projectId,name:"S01 isolated board",graph:{nodes:[],edges:[],groups:[]}}, actor(editor));
    boardId=created.boardId;
    assert.equal(created.board.project_id,projectId);
    await assert.rejects(service.createReactFlowBoard({projectId,name:"Denied"},actor(viewer)),{code:"BOARD_FORBIDDEN"});
    await service.assertWorkflowExecutionAccess(boardId,actor(editor));
    await assert.rejects(service.assertWorkflowExecutionAccess(boardId,actor(viewer)),{code:"BOARD_FORBIDDEN"});
    // An accepted guest grant must not override a restrictive team membership.
    const inviteId=randomUUID();
    await connection.execute("INSERT INTO board_invitations (id,board_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,origin,created_at,expires_at,responded_at) VALUES (?,?,?,?,?,?,'已接受','live',CURRENT_TIMESTAMP(3),DATE_ADD(CURRENT_TIMESTAMP,INTERVAL 1 DAY),CURRENT_TIMESTAMP(3))", [inviteId,boardId,viewer.userId,viewer.email,owner.userId,"編輯者"]);
    await connection.execute("INSERT INTO board_members (board_id,user_id,source_invitation_id,role,granted_at,updated_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3))",[boardId,viewer.userId,inviteId,'編輯者']);
    let listed = await acl.listBoards(connection,viewer);
    assert.equal(listed.filter(b=>b.id===boardId).length,1);
    assert.equal(listed.find(b=>b.id===boardId).accessRole,"viewer");
    await connection.execute("INSERT INTO board_access_settings (board_id,access_mode) VALUES (?,?)", [boardId,"僅限指定成員"]);
    listed = await acl.listBoards(connection,viewer);
    assert.equal(listed.some(b=>b.id===boardId),false);
    assert.equal(await acl.authorizeBoard(connection,{...viewer,boardId,action:"board:read"}),false);
    tDiagnostic(`${schema}: S01 seven tables, reapply, project creation, effective role and duplicate grants verified.`);
  } finally {
    // Clean up only the UUID fixtures created above; no schema/table drop.
    if (boardId) {
      await connection.execute("DELETE FROM workflows WHERE board_id=?", [boardId]);
      await connection.execute("DELETE FROM boards WHERE id=?", [boardId]);
    }
    if(teamInserted) { await connection.execute("DELETE FROM projects WHERE id=?",[projectId]); await connection.execute("DELETE FROM teams WHERE id=?",[teamId]); }
    for(const id of insertedUsers) await connection.execute("DELETE FROM user_accounts WHERE id=?",[id]);
  }
}

function tDiagnostic(message) { console.log(`# ${message}`); }

test("real MySQL schemas initialize, migrate, upgrade legacy Workflow data, and exercise Board/Yjs repositories", {
  skip: !safeTestConfig,
}, async () => {
  const mysql = (await import("mysql2/promise")).default;
  const { createMysqlPoolOptions } = await import("../src/mysqlConfig.js");
  const { BoardPersistenceService, boardModuleRegistry } = await import("../src/boardModules/index.js");
  const { MysqlBoardRepository } = await import("../src/boardModules/mysqlBoardRepository.js");
  const { MysqlYjsRepository } = await import("../src/boardModules/mysqlYjsRepository.js");
  for (const schema of [freshDatabase, upgradeDatabase]) {
    assert.ok(ALLOWED_SCHEMAS.has(schema), `Refusing a schema outside the explicit test allowlist: ${schema}.`);
    const options = createMysqlPoolOptions({
      ...process.env,
      MYSQL_HOST: host,
      MYSQL_PORT: String(port),
      MYSQL_DATABASE: schema,
      MYSQL_USER: username,
    });
    const pool = mysql.createPool(options);
    const connection = await pool.getConnection();
    const repository = new MysqlBoardRepository(pool);
    const yjsRepository = new MysqlYjsRepository();
    const service = new BoardPersistenceService({ repository, registry: boardModuleRegistry, yjsRepository });
    try {
      await assertSafeConnection(connection, schema, username);
      await runSchemaIntegration({ pool, connection, repository, service, yjsRepository, schema, upgrade: schema === upgradeDatabase });
      await runTeamSchemaIntegration({ pool, connection, service, schema });
    } finally {
      connection.release();
      await pool.end();
    }
  }
});
