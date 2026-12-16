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
  if (action === "seed") {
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
    const actor = {userId:b.userId, personalBoard:true, authorizeProjectCreate:async()=>true, authorizeBoard:async()=>true};
    const result = await service.createReactFlowBoard({name:"Lock test",graph,metadata:{commentsReady:true}},actor);
    await query("INSERT INTO teams (id,name,owner_email) VALUES (?, 'Lock', ?)", [team,b.email]);
    await query("INSERT INTO projects (id,team_id,name) VALUES (?, ?, 'Test')", [project,team]);
    await query("UPDATE boards SET project_id=? WHERE id=?", [project,result.boardId]);
    await query("INSERT INTO team_members (team_id,email,role) VALUES (?,?,'編輯者')",[team,a.email]);
    const guests = [];
    for (const permission of ["編輯者", "檢視者"]) {
      const guest = await user("Guest " + permission);
      await query("INSERT INTO board_team_guest_invitations (id,board_id,email,permission,status,expires_at) VALUES (?, ?, ?, ?, '已接受', NOW()+INTERVAL 1 DAY)",
        [randomUUID(),result.boardId,guest.email,permission]);
      guests.push(guest);
    }
    console.log(JSON.stringify({a,b,guests,id:result.boardId}));
  } else if (action === "viewer") {
    assert.match(email, /@example\.invalid$/);
    const result = await query("UPDATE team_members m JOIN projects p ON p.team_id=m.team_id JOIN boards b ON b.project_id=p.id SET m.role='檢視者' WHERE b.id=? AND m.email=?", [boardId,email]);
    assert.equal(result.affectedRows,1);
    console.log("true");
  } else {
    const {graph} = await service.loadReactFlowBoardGraph(boardId,{userId:randomUUID(),authorizeBoard:async()=>true});
    const comments = (await service.commentRepository.listComments(pool,boardId)).items;
    console.log(JSON.stringify({graph,comments}));
  }
} finally { await pool.end(); }
