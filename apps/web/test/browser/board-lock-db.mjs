// Run ONLY against the ephemeral, loopback-only test container.
import mysql from "mysql2/promise";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createAccountSession } from "../../../api/src/accountSessions.js";
import { createBoardPersistenceService } from "../../../api/src/boardModules/index.js";

const id = process.env.LOCK_MYSQL_ID;
const port = Number(process.env.MYSQL_COMMENT_TEST_PORT);
assert.match(id, /^[a-f0-9]{64}$/);
assert(port > 10000);
assert.equal(execFileSync("docker", ["port", id, "3306/tcp"], { encoding: "utf8" }).trim(), "127.0.0.1:" + port);
const pool = mysql.createPool({host: "127.0.0.1", port, database: "overdrive", user: "probe",
  password: process.env.MYSQL_COMMENT_TEST_PASSWORD, allowPublicKeyRetrieval: true});
const query = async (sql, args) => (await pool.execute(sql, args))[0];
try {
  const [server] = await query("SELECT @@hostname AS host, VERSION() AS version");
  assert.equal(server.host, "issue74-comments-isolated");
  assert.match(server.version, /^8\.4\./);
  const service = createBoardPersistenceService(pool);
  const [, , action, boardId, email] = process.argv;
  if (action === "seed" || action === "seed-run") {
    const team = randomUUID(), project = randomUUID();
    async function user(name) {
      const userId = randomUUID(), email = userId + "@example.invalid";
      await query("INSERT INTO user_accounts (id,email,display_name) VALUES (?,?,?)", [userId,email,name]);
      const { token } = await createAccountSession(pool,userId);
      return {userId,email,token};
    }
    const a = await user("Editor"), b = await user("Owner");
    const graph = {nodes:[
      {id:"trigger",type:"manualTrigger",position:{x:80,y:80},data:{label:"Trigger",config:{initialItems:[{}]}}},
      {id:"output",type:"output",position:{x:450,y:80},data:{label:"Output",config:{}}},
      {id:"note",type:"stickyNote",position:{x:180,y:320},width:160,height:160,data:{label:"Original",config:{kind:"sticky",fontSize:16}}}
    ],edges:[{id:"wire",source:"trigger",target:"output"}],groups:[]};
    if (action === "seed-run") graph.nodes = graph.nodes.filter(n => n.type !== "stickyNote");
    const actor = {userId:b.userId, personalBoard:true, authorizeProjectCreate:async()=>true, authorizeBoard:async()=>true};
    const result = await service.createReactFlowBoard({name:"Lock test",graph,metadata:{commentsReady:true}},actor);
    await query("INSERT INTO teams (id,name,owner_email,owner_user_id) VALUES (?, 'Lock', ?,?)", [team,b.email,b.userId]);
    await query("INSERT INTO projects (id,team_id,name,visibility) VALUES (?, ?, 'Test','Public')", [project,team]);
    await query("UPDATE boards SET project_id=?,owner_user_id=NULL WHERE id=?", [project,result.boardId]);
    await query("INSERT INTO team_members (team_id,email,role,user_id) VALUES (?,?,'編輯者',?),(?,?,'擁有者',?)",[team,a.email,a.userId,team,b.email,b.userId]);
    const guests = [];
    for (const permission of ["編輯者", "檢視者"]) {
      const guest = await user("Guest " + permission);
      const invitation = randomUUID();
      await query("INSERT INTO board_invitations (id,board_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,origin,created_at,responded_at) VALUES (?,?,?,?,?,?,'已接受','live',NOW(),NOW())",
        [invitation,result.boardId,guest.userId,guest.email,b.userId,permission]);
      await query("INSERT INTO board_members (board_id,user_id,source_invitation_id,role,granted_at,updated_at) VALUES (?,?,?,?,NOW(),NOW())",
        [result.boardId,guest.userId,invitation,permission]);
      guests.push(guest);
    }
    console.log(JSON.stringify({a,b,guests,id:result.boardId}));
  } else if (action === "s26-roster") {
    // Only extend the new, two-member test team. The isolated instance is
    // discarded by the launcher. No production endpoint bypasses invitations.
    const [, , , teamId, ownerId] = process.argv;
    const [team] = await query(
      "SELECT COUNT(*) AS n FROM teams t JOIN team_members m ON m.team_id=t.id WHERE t.id=? AND t.owner_user_id=?",
      [teamId, ownerId],
    );
    assert.equal(team.n, 2);
    const users = Array.from({ length: 78 }, (_, i) => {
      const id = randomUUID();
      return [id, id + "@example.invalid", "Roster " + String(i + 3).padStart(2, "0")];
    });
    await pool.query("INSERT INTO user_accounts (id,email,display_name) VALUES ?", [users]);
    await pool.query("INSERT INTO team_members (team_id,email,role,user_id) VALUES ?",
      [users.map(([id, address]) => [teamId, address, "檢視者", id])]);
    console.log(JSON.stringify({ email: users.at(-1)[1], name: users.at(-1)[2] }));
  } else if (action === "s22-ready") {
    console.log("true");
  } else if (action === "project-grants") {
    console.log(JSON.stringify(await query(
      "SELECT user_id AS userId,role,source FROM project_members WHERE project_id=?", [boardId],
    )));
  } else if (action === "s22-notice-pages") {
    const recipient = email;
    const [member] = await query("SELECT user_id FROM board_members WHERE board_id=? AND user_id=? AND revoked_at IS NULL", [boardId,recipient]);
    assert.equal(member?.user_id, recipient);
    const append = (kind, created) => query(
      "INSERT INTO notifications(recipient_id,event_kind,resource_id,event_key,created_at) VALUES(?,?,?,?,?)",
      [recipient,kind,boardId,randomUUID(),created]);
    for (let i = 0; i < 20; i++) await append("board.invited", "2025-03-02 10:00:00.123");
    await append("board.expired", "2025-03-01 10:00:00.123");
    console.log("true");
  } else if (action === "s22-rule") {
    await query("INSERT INTO board_member_rules(board_id,user_id,is_allowed,role_override) VALUES(?,?,0,'編輯者')",[boardId,email]);
    console.log("true");
  } else if (action === "s22-expire") {
    const result=await query("UPDATE board_invitations SET created_at=NOW()-INTERVAL 2 DAY,expires_at=NOW()-INTERVAL 1 DAY WHERE id=?",[boardId]);
    assert.equal(result.affectedRows,1);
    console.log("true");
  } else if (action === "viewer") {
    assert.match(email, /@example\.invalid$/);
    const result = await query("UPDATE team_members m JOIN projects p ON p.team_id=m.team_id JOIN boards b ON b.project_id=p.id SET m.role='檢視者' WHERE b.id=? AND m.email=?", [boardId,email]);
    assert.equal(result.affectedRows,1);
    console.log("true");
  } else {
    const {graph} = await service.loadReactFlowBoardGraph(boardId,{userId:randomUUID(),authorizeBoard:async()=>true});
    const comments = (await service.commentRepository.listComments(pool,boardId)).items;
    const result = {graph, comments};
    if (action === "audit") {
      // Revisions and the journal can advance even if the visible graph is identical.
      const read = sql => query(sql, [boardId]);
      result.board = await read("SELECT revision, name, metadata_json, deleted_at FROM boards WHERE id=?");
      result.modules = await read("SELECT module_type, revision, SHA2(data_json,256) AS digest FROM board_modules WHERE board_id=? ORDER BY module_type");
      result.workflow = await read("SELECT revision, SHA2(graph_json,256) AS digest FROM workflows WHERE board_id=?");
      result.updates = await read("SELECT update_seq, HEX(update_hash) AS hash, SHA2(update_data,256) AS digest FROM board_yjs_updates WHERE board_id=? ORDER BY update_seq");
      result.snapshots = await read("SELECT revision, through_update_seq, SHA2(state_update,256) AS digest, SHA2(state_vector,256) AS vectorHash FROM board_yjs_snapshots WHERE board_id=?");
      result.projection = await read("SELECT board_revision, through_update_seq FROM board_comment_projection_state WHERE board_id=?");
      assert.equal(result.board.length, 1);
      assert.equal(result.workflow.length, 1);
      assert(result.modules.some(row => row.module_type === "canvas"));
    }
    console.log(JSON.stringify(result));
  }
} finally { await pool.end(); }
