import test from "node:test";
import assert from "node:assert/strict";
import { createTeamBoardAclAdapter } from "../src/boardModules/teamBoardAcl.js";

function fakeConnection({ role = "編輯者", mode = "團隊成員皆可存取", override = null, allowed = false, creator = false } = {}) {
  return {
    async execute(sql, params) {
      if (sql.includes("SELECT project_id AS projectId, direct_team_id AS directTeamId FROM boards")) return [[{ projectId: "project-1" }]];
      if (sql.includes("FROM boards b") && sql.includes("JOIN projects p")) return [[{
        id: "board-1", projectId: "project-1", creatorId: creator ? "user-1" : "other-user",
        teamId: "team-1", ownerEmail: "owner@example.com", teamRole: role, projectVisibility: "Public", accessMode: mode,
      }]];
      if (sql.includes("SELECT role_override AS permission, is_allowed AS isAllowed FROM board_member_rules")) return [allowed || override ? [{ permission: override, isAllowed: Number(allowed) }] : []];
      throw new Error(`Unexpected SQL: ${sql} (${params})`);
    },
  };
}

const input = { userId: "user-1", email: "member@example.com", boardId: "board-1" };

test("team editor can read and edit a team-access board", async () => {
  const acl = createTeamBoardAclAdapter({});
  const db = fakeConnection();
  assert.equal(await acl.authorizeBoard(db, { ...input, action: "board:read" }), true);
  assert.equal(await acl.authorizeBoard(db, { ...input, action: "board:edit" }), true);
});

test("team viewer cannot edit unless explicitly upgraded", async () => {
  const acl = createTeamBoardAclAdapter({});
  assert.equal(await acl.authorizeBoard(fakeConnection({ role: "檢視者" }), { ...input, action: "board:edit" }), false);
  assert.equal(await acl.authorizeBoard(fakeConnection({ role: "檢視者", override: "編輯者" }), { ...input, action: "board:edit" }), true);
});

test("team editor can be restricted to viewer and restricted boards fail closed", async () => {
  const acl = createTeamBoardAclAdapter({});
  assert.equal(await acl.authorizeBoard(fakeConnection({ override: "檢視者" }), { ...input, action: "board:edit" }), false);
  assert.equal(await acl.authorizeBoard(fakeConnection({ mode: "僅限指定成員" }), { ...input, action: "board:read" }), false);
  assert.equal(await acl.authorizeBoard(fakeConnection({ mode: "僅限指定成員", allowed: true }), { ...input, action: "board:read" }), true);
});

test("creator and team manager retain destructive access", async () => {
  const acl = createTeamBoardAclAdapter({});
  assert.equal(await acl.authorizeBoard(fakeConnection({ creator: true }), { ...input, action: "board:delete" }), true);
  assert.equal(await acl.authorizeBoard(fakeConnection({ role: "管理員" }), { ...input, action: "board:delete" }), true);
});

test("accepted external guest can only use the invited board permission", async () => {
  const acl = createTeamBoardAclAdapter({});
  const guestDb = {
    async execute(sql) {
      if (sql.includes("SELECT project_id AS projectId, direct_team_id AS directTeamId FROM boards")) return [[{ projectId: "project-1" }]];
      if (sql.includes("FROM boards b") && sql.includes("JOIN projects p")) return [[{
        id: "board-1", projectId: "project-1", creatorId: "owner-id", teamId: "team-1",
        ownerEmail: "owner@example.com", teamRole: null, accessMode: "僅限指定成員",
      }]];
      if (sql.includes("FROM board_members")) return [[{ permission: "檢視者" }]];
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
  assert.equal(await acl.authorizeBoard(guestDb, { ...input, email: "guest@example.com", action: "board:read" }), true);
  assert.equal(await acl.authorizeBoard(guestDb, { ...input, email: "guest@example.com", action: "board:edit" }), false);
  assert.equal(await acl.authorizeBoard(guestDb, { ...input, email: "guest@example.com", action: "board:delete" }), false);
});
