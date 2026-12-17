import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import { runImport } from '../scripts/importS1014.js';
import { readImportRoster, importRosterSha256 } from '../scripts/s1015ImportAcl.js';
import { sha256, stableJson } from '../scripts/s10LegacyPlan.js';
import { createTeamBoardAclAdapter } from '../src/boardModules/teamBoardAcl.js';

import { runWorkflow } from '../../worker/src/workflowExecution.js';
import { projectedAccessMode } from '../src/boardModules/boardAccessMode.js';
import { MysqlBoardRepository } from '../src/boardModules/mysqlBoardRepository.js';
import { createBoardShareRepository } from '../src/boardModules/boardShareRepository.js';
import { changeBoardOwnership } from '../src/boardModules/boardOwnership.js';
import { createMetadataJournal } from '../src/metadataJournal.js';

const timestamp = '2026-01-14T00:00:00.000Z';
const schema = 'overdrive_s1014_import_test';
const enabled = process.env.S1015_IMPORT_TEST === '1';
const makeBundle = (boards, target) => {
  const payloadJson = JSON.stringify({ boards });
  const envelope = { format: 'overdrive.s1015.reviewed-board-source.v2', payloadJson, sha256: sha256(payloadJson) };
  return [envelope, { sourceSha256: envelope.sha256, reviewer: 'Synthetic reviewed ACL',
    restoreSha256: process.env.S1014_RESTORE_SHA256, target, records: boards.map(record => ({
      id: record.id, ownerId: record.ownerId, evidence: 'Synthetic source data',
      recordSha256: sha256(stableJson(record)),
    })) }];
};

test('S10.15 isolated organization, internal rule and live direct ACL import', {skip: !enabled}, async t => {
  const port = Number(process.env.S1014_PORT);
  assert.ok(port >= 33306);
  const db = await mysql.createConnection({ host:'127.0.0.1', port, database:schema, user:'root',
    password:process.env.S1014_ROOT_PASSWORD });
  t.after(() => db.end());
  const [[target]] = await db.query('SELECT @@port AS port,@@server_uuid AS serverUuid,@@datadir AS datadir');
  assert.match(target.datadir.replaceAll('\\','/'), /\/overdrive-s1015-[a-f0-9]{32}\/data-\d+\/$/);
  const [creator, viewer, guest, outsider] = Array.from({length:4}, () => randomUUID());
  const emailOf = account => account + '@invalid.example';
  for (const account of [creator, viewer, guest, outsider]) {
    await db.execute('INSERT INTO user_accounts(id,email,display_name,google_sub,google_verified_at) VALUES (?,?,?,?,UTC_TIMESTAMP())',
      [account, emailOf(account), 'Synthetic ACL', account]);
  }
  await db.execute("INSERT INTO account_login_verifications(id,user_account_id,email,code_hash,expires_at,consumed_at) VALUES (?,?,?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 DAY),UTC_TIMESTAMP())",
    [randomUUID(),guest,emailOf(guest),Buffer.alloc(32)]);
  const teamId = randomUUID();
  const projectId = randomUUID();
  await db.execute("INSERT INTO teams(id,name,owner_email,owner_user_id) VALUES (?,'Synthetic team',?,?)",[teamId,emailOf(creator),creator]);
  await db.execute("INSERT INTO team_members(team_id,email,user_id,role) VALUES (?,?,?,'檢視者')",[teamId,emailOf(viewer),viewer]);
  await db.execute("INSERT INTO projects(id,team_id,name,visibility) VALUES (?,?,'Synthetic project','Private')",[projectId,teamId]);
  await db.execute("INSERT INTO project_members(project_id,user_id,role,source) VALUES (?,?,'檢視者','team')",[projectId,viewer]);
  const record = async project => ({
    id: randomUUID(), name:'Synthetic organization board', workflowName:'Workflow', createdAt:timestamp,updatedAt:timestamp,
    ownerId:null, createdBy:creator, teamId, projectId:project, metadata:{mode:'n8n'},graph:{nodes:[],edges:[],groups:[]},yjs:null,
    acl:{accessMode:'僅限指定成員',rosterSha256:importRosterSha256(await readImportRoster(db,teamId,project)),
      rules:[{userId:viewer,allowed:true,role:'檢視者'}], grants:[{invitationId:randomUUID(),userId:guest,email:emailOf(guest),inviterId:creator,
        origin:'live',invitedRole:'編輯者',role:'檢視者',createdAt:timestamp,expiresAt:null,acceptedAt:timestamp,updatedAt:timestamp}]},
  });
  const teamBoard = await record(null);
  const projectBoard = await record(projectId);
  const bundle = makeBundle([teamBoard,projectBoard],target);
  const args = {password:process.env.S1014_IMPORT_PASSWORD,serverPublicKey:readFileSync(process.env.S1014_IMPORT_PUBLIC_KEY_FILE,'ascii')};
  const dry = await runImport(...bundle,args);
  assert.deepEqual(dry.results,['ready','ready']);
  const wrong = structuredClone(projectBoard);
  wrong.acl.rules[0].role = '編輯者';
  await assert.rejects(runImport(...makeBundle([wrong],target),args), /exceeds/);
  const unverified = structuredClone(teamBoard);
  unverified.acl.grants[0].userId = outsider;
  unverified.acl.grants[0].email = emailOf(outsider);
  await assert.rejects(runImport(...makeBundle([unverified],target),args), /verification/);
  const conflict = structuredClone(teamBoard);
  conflict.id = randomUUID();
  await assert.rejects(runImport(...makeBundle([teamBoard,conflict],target),args), /invitation ID/);
  await db.execute("UPDATE projects SET visibility='Public' WHERE id=?",[projectId]);
  await assert.rejects(runImport(...bundle,{...args,apply:dry.approval}), /privacy/);
  await db.execute("UPDATE projects SET visibility='Private' WHERE id=?",[projectId]);
  const apply = {...args,apply:dry.approval};
  const results = await Promise.all([runImport(...bundle,apply),runImport(...bundle,apply)]);
  assert.deepEqual(results.map(result=>result.results[0]).sort(),['already-imported','inserted']);
  const acl = createTeamBoardAclAdapter(db);
  for (const expected of [teamBoard,projectBoard]) {
    const [[board]] = await db.execute('SELECT created_by_user_id,owner_user_id,direct_team_id,project_id FROM boards WHERE id=?',[expected.id]);
    assert.deepEqual(board,{created_by_user_id:creator,owner_user_id:null,direct_team_id:expected.projectId?null:teamId,project_id:expected.projectId});
    const role = userId => acl.getBoardRole(db,{userId,email:emailOf(userId),boardId:expected.id});
    assert.equal(await role(creator),'owner');
    assert.equal(await role(viewer),'viewer');
    assert.equal(await role(guest),'guest-viewer');
    assert.equal(await role(outsider),null);
    const [[grant]] = await db.execute('SELECT role,source_invitation_id FROM board_members WHERE board_id=? AND user_id=?',[expected.id,guest]);
    assert.deepEqual(grant,{role:'檢視者',source_invitation_id:expected.acl.grants[0].invitationId});
  }
});

test('S10.15 isolated access-mode projection keeps explicit and default behavior and timestamps', {skip: !enabled}, async t => {
  const port = Number(process.env.S1014_PORT);
  assert.ok(port >= 33306);
  const db = await mysql.createConnection({host:'127.0.0.1',port,database:schema,user:'root',password:process.env.S1014_ROOT_PASSWORD});
  t.after(()=>db.end());
  const [[identity]]=await db.query('SELECT @@port AS port, @@datadir AS datadir, DATABASE() AS db');
  assert.equal(identity.port,port);
  assert.equal(identity.db,schema);
  assert.match(identity.datadir.replaceAll('\\','/'), /\/overdrive-s1015-[a-f0-9]{32}\/data-\d+\/$/);
  // Seed a default-mode board alongside the explicit rule imported above.
  const [[source]] = await db.query("SELECT created_by_user_id, direct_team_id FROM boards WHERE direct_team_id IS NOT NULL LIMIT 1");
  assert.ok(source, 'organization import fixture must precede projection');
  await db.execute(
    'INSERT INTO boards(id,created_by_user_id,direct_team_id,name,metadata_json) VALUES (?,?,?,?,JSON_OBJECT())',
    [randomUUID(), source.created_by_user_id, source.direct_team_id, 'Default access fixture'],
  );
  const snapshots = expression => db.query(`SELECT b.id, ${expression} AS accessMode,
     CAST(b.updated_at AS CHAR) AS updatedAt FROM boards b LEFT JOIN board_access_settings s ON s.board_id=b.id ORDER BY BINARY b.id`);
  const [before] = await snapshots("COALESCE(s.access_mode,'團隊成員皆可存取')");
  assert.ok(before.some(row=>row.accessMode==='團隊成員皆可存取'));
  assert.ok(before.some(row=>row.accessMode==='僅限指定成員'));
  const migration=readFileSync(new URL('../../../mysql/internal/candidates/s1015-board-access-mode.sql',import.meta.url),'utf8');
  for(const statement of migration.replace(/^--[^\n]*$/gm,'').split(';').map(value=>value.trim()).filter(Boolean)) {
    await db.query(statement);
  }
  const [projected] = await snapshots("COALESCE(b.access_mode,'團隊成員皆可存取')");
  assert.deepEqual(projected,before);
  const [[difference]]=await db.query('SELECT COUNT(*) AS n FROM boards b LEFT JOIN board_access_settings s ON s.board_id=b.id WHERE NOT (b.access_mode <=> s.access_mode)');
  assert.equal(Number(difference.n),0);
  await assert.rejects(db.query("UPDATE boards SET access_mode='invalid' LIMIT 1"), {code:'ER_CHECK_CONSTRAINT_VIOLATED'});
  const [[layout]]=await db.query("SELECT COLUMN_TYPE,IS_NULLABLE,COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='boards' AND COLUMN_NAME='access_mode'");
  assert.deepEqual(layout,{COLUMN_TYPE:'varchar(40)',IS_NULLABLE:'YES',COLLATION_NAME:'utf8mb4_bin'});
});

test('S11 isolated mode switch preserves ACL, sharing, move, audit and rollback mirror', {skip: !enabled}, async t => {
  const port = Number(process.env.S1014_PORT);
  assert.ok(port >= 33306);
  const pool = mysql.createPool({host:'127.0.0.1',port,database:schema,user:'root',
    password:process.env.S1014_ROOT_PASSWORD,connectionLimit:2});
  t.after(()=>pool.end());
  const [[identity]] = await pool.query('SELECT DATABASE() AS db, @@port AS port, @@datadir AS dir');
  assert.equal(identity.db,schema);
  assert.equal(identity.port,port);
  assert.match(identity.dir.replaceAll('\\','/'), /\/overdrive-s1015-[a-f0-9]{32}\/data-\d+\/$/);
  const [[board]] = await pool.query(`SELECT b.id,b.direct_team_id AS teamId,b.created_by_user_id AS creator,u.email,p.id AS destination
    FROM boards b JOIN user_accounts u ON u.id=b.created_by_user_id JOIN projects p ON p.team_id=b.direct_team_id
    WHERE b.access_mode='僅限指定成員' LIMIT 1`);
  const [[member]] = await pool.execute('SELECT u.id,u.email FROM board_member_rules r JOIN user_accounts u ON u.id=r.user_id WHERE r.board_id=?',[board.id]);
  const actor={id:board.creator,email:board.email};
  const principal={userId:member.id,email:member.email,boardId:board.id};
  const acl=createTeamBoardAclAdapter(pool,{accessModeStorage:projectedAccessMode});
  const journal=createMetadataJournal({accessModeStorage:projectedAccessMode});
  const sharing=createBoardShareRepository(pool,{accessModeStorage:projectedAccessMode,journal});
  const previous=createBoardShareRepository(pool);
  assert.equal(await acl.getBoardRole(pool,principal),'viewer');
  await sharing.updateRules(actor,board.id,{accessMode:'僅限指定成員',allowedMemberIds:[],memberPermissions:[]});
  assert.equal(await acl.getBoardRole(pool,principal),null);
  assert.equal(await createTeamBoardAclAdapter(pool).getBoardRole(pool,principal),null);
  await sharing.updateRules(actor,board.id,{accessMode:'團隊成員皆可存取',allowedMemberIds:[],memberPermissions:[]});
  assert.equal(await acl.getBoardRole(pool,principal),'viewer');
  assert.equal((await previous.sharing(actor,board.id)).accessMode,'團隊成員皆可存取');
  const params={repository:new MysqlBoardRepository(pool),acl,session:actor,boardId:board.id,
    input:{kind:'project',projectId:board.destination,teamId:board.teamId},accessModeStorage:projectedAccessMode,journal};
  const preview=await changeBoardOwnership(params);
  assert.equal(preview.canMove,true);
  await changeBoardOwnership({...params,commit:true,input:{...params.input,token:preview.token}});
  const [[written]]=await pool.execute('SELECT b.project_id,b.access_mode,s.access_mode AS legacy_mode FROM boards b JOIN board_access_settings s ON s.board_id=b.id WHERE b.id=?',[board.id]);
  assert.deepEqual(written,{project_id:board.destination,access_mode:'團隊成員皆可存取',legacy_mode:'團隊成員皆可存取'});
  const [[audit]]=await pool.execute("SELECT details_json FROM audit_logs WHERE resource_id=? AND action='board.ownership.changed' ORDER BY id DESC LIMIT 1",[board.id]);
  assert.equal(audit.details_json.after.access.access_mode,'團隊成員皆可存取');
  assert.equal(audit.details_json.after.resource.project_id,board.destination);
  const [[liveGuest]]=await pool.execute(`SELECT m.source_invitation_id AS invitationId,u.id,u.email
    FROM board_members m JOIN user_accounts u ON u.id=m.user_id WHERE m.board_id=? AND m.revoked_at IS NULL`,[board.id]);
  const graph={id:board.id,nodes:[
    {id:'trigger',type:'manualTrigger',data:{config:{initialItems:[{fixture:true}]}}},
    {id:'output',type:'output',data:{config:{}}},
  ],edges:[{id:'step',source:'trigger',target:'output'}]};
  const guestPrincipal={userId:liveGuest.id,email:liveGuest.email,boardId:board.id};
  for(const revoke of [false,true]){
    await sharing.change(actor,board.id,liveGuest.invitationId,'編輯者',false);
    let checks=0;
    const run=await runWorkflow(graph,{triggerId:'trigger',beforeTask:async()=>{
      checks++;
      if(checks===2)await sharing.change(actor,board.id,liveGuest.invitationId,'檢視者',revoke);
      return acl.authorizeBoard(pool,{...guestPrincipal,action:'workflow:execute'});
    }});
    assert.equal(run.status,'cancelled');
    assert.equal(checks,2);
    assert.deepEqual(run.nodeRuns.map(nodeRun=>nodeRun.nodeId),['trigger']);
    assert.equal(await acl.authorizeBoard(pool,{...guestPrincipal,action:'board:read'}),!revoke);
  }
});
