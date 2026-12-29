import test from "node:test";
import assert from "node:assert/strict";
import { createTeamBoardAclAdapter } from "../src/boardModules/teamBoardAcl.js";

function fakeConnection({ role = "編輯者", mode = "團隊成員皆可存取", override = null, allowed = false, creator = false,
  ownerId, projectOwnerId, projectRole, projectMemberSource } = {}) {
  return {
    async execute(sql, params) {
      if (sql.includes("SELECT project_id AS projectId, direct_team_id AS directTeamId FROM boards")) return [[{ projectId: "project-1" }]];
      if (sql.includes("FROM boards b") && sql.includes("JOIN projects p")) return [[{
        id: "board-1", projectId: "project-1", creatorId: creator ? "user-1" : "other-user",
        teamId: "team-1", ownerId, projectOwnerId, projectRole, projectMemberSource,
        ownerEmail: "owner@example.com", teamRole: role, projectVisibility: "Public", accessMode: mode,
      }]];
      if (sql.includes("SELECT role_override AS permission, is_allowed AS isAllowed FROM board_member_rules")) return [allowed || override ? [{ permission: override, isAllowed: Number(allowed) }] : []];
      if (sql.includes("SELECT role AS permission FROM board_members")) return [[]];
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

test("S26 project viewer downgrades the board creator, while a board override can promote them", async () => {
  const acl = createTeamBoardAclAdapter({});
  const projectViewer = {creator:true,projectRole:'檢視者',projectMemberSource:'team'};
  assert.equal(await acl.authorizeBoard(fakeConnection(projectViewer), {...input,action:'board:edit'}), false);
  assert.equal(await acl.authorizeBoard(fakeConnection(projectViewer), {...input,action:'board:delete'}), false);
  assert.equal(await acl.authorizeBoard(fakeConnection({...projectViewer,override:'編輯者'}), {...input,action:'board:edit'}), true);
});

test("S26 project and board exclusions deny access despite inherited team permission", async () => {
  const acl = createTeamBoardAclAdapter({});
  assert.equal(await acl.authorizeBoard(fakeConnection({projectRole:'blocked',projectMemberSource:'team'}), {...input,action:'board:read'}), false);
  assert.equal(await acl.authorizeBoard(fakeConnection({override:'blocked'}), {...input,action:'board:read'}), false);
});

test("board deletion requires ownership, independently of editing and management", async () => {
  const acl = createTeamBoardAclAdapter({});
  const can = (options, action = "board:delete") => acl.authorizeBoard(fakeConnection(options), { ...input, action });
  const projectOwner = { projectOwnerId: input.userId };
  assert.equal(await can({ ownerId: input.userId, role: null }), true);
  assert.equal(await can({ creator: true }), true);
  assert.equal(await can({ creator: true, role: "檢視者" }), false);
  assert.equal(await can({ creator: true, override: "檢視者" }), false);
  assert.equal(await can({ creator: true, override: "編輯者" }), false);
  assert.equal(await can({ creator: true, role: null, projectRole: "編輯者", projectMemberSource: "external" }), false);
  assert.equal(await can({ role: "管理員" }, "board:manage"), true);
  assert.equal(await can({ role: "管理員" }), false);
  assert.equal(await can({ role: "管理員", override: "編輯者" }, "board:manage"), true);
  assert.equal(await can({ role: "管理員", override: "編輯者" }), false);
  assert.equal(await can({ role: "管理員", override: "檢視者" }, "board:manage"), false);
  assert.equal(await can({ role: "管理員", override: "blocked" }, "board:read"), false);
  assert.equal(await can({ role: "編輯者" }), false);
  assert.equal(await can(projectOwner), true);
  assert.equal(await can(projectOwner, "board:manage"), false);
  assert.equal(await can({ ...projectOwner, override: "檢視者" }), false);
  assert.equal(await can({ ...projectOwner, mode: "僅限指定成員" }), false);
  assert.equal(await can({ ...projectOwner, role: null }), false);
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
