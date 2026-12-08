import test from "node:test";
import assert from "node:assert/strict";
import { createLocalAcceptanceAclAdapter, localAcceptanceMarker } from "../src/boardModules/localAcceptanceAcl.js";

const boardIds = [1, 2, 3, 4, 5].map(index => `board-12345678-1234-4234-8234-${String(index).padStart(12, "0")}`);
const baseEnv = {
  NODE_ENV: "development",
  OVERDRIVE_LOCAL_ACCEPTANCE: "1",
  OVERDRIVE_ACCEPTANCE_INSTANCE: "v41-browser-loopback",
  OVERDRIVE_ACCEPTANCE_BOARD_IDS: JSON.stringify(boardIds),
  MYSQL_HOST: "127.0.0.1",
  MYSQL_PORT: "3306",
  MYSQL_DATABASE: "overdrive",
  COMPUTERNAME: "local-test-host",
  V41_EXPECTED_MYSQL_HOSTNAME: "local-test-host",
  API_BIND_HOST: "127.0.0.1",
  PORT: "8878",
  API_CORS_ORIGIN: "http://127.0.0.1:5178",
};

function connectionFor(email, marker = localAcceptanceMarker) {
  return {
    execute: async (_sql, [userId, boardId]) => [[{
      email,
      metadata: {
        localAcceptance: {
          marker,
          sourceBoardId: "board-00000000-4100-4000-8000-000000000002",
          seedKey: "canvas",
          runId: "test-run",
        },
      },
    }]],
  };
}

test("local acceptance ACL is disabled in the normal application process", () => {
  assert.equal(createLocalAcceptanceAclAdapter({}, "api", {}), null);
});

test("local acceptance ACL refuses production, public bind, wrong DB, and wrong port", () => {
  for (const env of [
    { ...baseEnv, NODE_ENV: "production" },
    { ...baseEnv, API_BIND_HOST: "0.0.0.0" },
    { ...baseEnv, MYSQL_DATABASE: "production" },
    { ...baseEnv, PORT: "8787" },
  ]) assert.throws(() => createLocalAcceptanceAclAdapter({}, "api", env));
});

test("only the three local test accounts can access explicitly allowlisted cloned boards", async () => {
  const acl = createLocalAcceptanceAclAdapter({}, "api", baseEnv);
  const connection = connectionFor("v41-seed-editor@example.test");
  assert.equal(await acl.authorizeBoard(connection, { userId: "editor", boardId: boardIds[0], action: "board:edit" }), true);
  assert.equal(await acl.authorizeBoard(connection, { userId: "editor", boardId: "board-not-allowlisted", action: "board:edit" }), false);
  assert.equal(await acl.authorizeBoard(connectionFor("someone@example.test"), { userId: "other", boardId: boardIds[0], action: "board:read" }), false);
  assert.equal(await acl.authorizeBoard(connectionFor("v41-seed-viewer@example.test"), { userId: "viewer", boardId: boardIds[0], action: "board:edit" }), false);
  assert.equal(await acl.authorizeBoard(connectionFor("v41-seed-viewer@example.test"), { userId: "viewer", boardId: boardIds[0], action: "board:read" }), true);
  assert.equal(await acl.authorizeBoard(connectionFor("v41-seed-owner@example.test", "wrong"), { userId: "owner", boardId: boardIds[0], action: "board:edit" }), false);
});

test("local acceptance imports are limited to one synthetic Project ID and owner/editor accounts", async () => {
  const acl = createLocalAcceptanceAclAdapter({}, "api", baseEnv);
  const projectId = "v41-acceptance-12345678-1234-4234-8234-123456789abc";
  const importedBoardId = "board-12345678-1234-4234-8234-000000000099";
  const connectionForImport = (email, projectExists = true) => ({
    async execute(sql, params) {
      if (sql.includes("FROM boards b")) return [[{ email, projectId, metadata: {} }]];
      if (sql.includes("FROM boards seed")) {
        if (sql.includes("LOWER(u.email)") && !params.slice(-2).includes(email)) return [[]];
        return [projectExists ? [{ ok: 1 }] : []];
      }
      return [[]];
    },
  });
  const owner = connectionForImport("v41-seed-owner@example.test");
  assert.equal(await acl.authorizeProjectCreate(owner, { userId: "owner", projectId, action: "board:create" }), true);
  assert.equal(await acl.authorizeProjectCreate(owner, { userId: "owner", projectId: "another-project", action: "board:create" }), false);
  assert.equal(await acl.authorizeProjectCreate(connectionForImport("v41-seed-viewer@example.test"), {
    userId: "viewer", projectId, action: "board:create",
  }), false);
  assert.equal(await acl.authorizeBoard(owner, { userId: "owner", boardId: importedBoardId, action: "board:edit" }), true);
  assert.equal(await acl.authorizeBoard(connectionForImport("v41-seed-owner@example.test", false), {
    userId: "owner", boardId: importedBoardId, action: "board:edit",
  }), false);
});

test("execution acceptance ACL requires its dedicated loopback process", async () => {
  const env = {
    ...baseEnv,
    EXECUTION_BIND_HOST: "127.0.0.1",
    API_PORT: "3008",
    EXECUTION_ALLOWED_ORIGINS: "http://127.0.0.1:5178",
  };
  const acl = createLocalAcceptanceAclAdapter({}, "execution", env);
  assert.equal(await acl.authorizeBoard(connectionFor("v41-seed-owner@example.test"), {
    userId: "owner", boardId: boardIds[1], action: "workflow:execute",
  }), true);
  assert.throws(() => createLocalAcceptanceAclAdapter({}, "execution", { ...env, EXECUTION_BIND_HOST: "0.0.0.0" }));
});
