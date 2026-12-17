// S10 diagnostic and migration-plan CLI. Intentionally no --apply mode or DDL.
import mysql from 'mysql2/promise';
import { pathToFileURL } from 'node:url';
import { createMysqlPoolOptions } from '../src/mysqlConfig.js';
import { schemaContract, schemaVersion, assertSchemaVersion } from '../src/schemaContract.js';
import { buildLegacyPlan, readPrivateJson, verifyBackup, writePrivateJson } from './s10LegacyPlan.js';
const one=async(db,sql,params=[])=> (await db.execute(sql,params))[0][0];
const ident=name=>{if(!/^[a-zA-Z0-9_]+$/.test(name))throw Error('Unexpected identifier.');return '`'+name+'`';};
export function isolationOptions(env,target){
  if(!['127.0.0.1','::1'].includes(env.MYSQL_HOST)||!/^\d+$/.test(env.MYSQL_PORT??'')||Number(env.MYSQL_PORT)<33306||Number(env.MYSQL_PORT)>65535||!target||env.MYSQL_DATABASE!==target||!/^[a-zA-Z0-9_]+$/.test(target)||!env.MYSQL_USER||/^(root|admin)$/i.test(env.MYSQL_USER))throw Error('Read-only diagnostic requires explicit isolated loopback instance, port >=33306, matching database and non-root DB user.');
  return {...createMysqlPoolOptions(env),supportBigNumbers:true,bigNumberStrings:true};
}
const retirementCandidates=['members','anonymous_sessions','board_guest_invites','board_guest_grants','board_allowed_members','board_member_permissions','board_team_guest_invitations','board_access_settings'];
export async function inspectDatabase(db,plan=null){
  const [[actual]]=await db.query('SELECT DATABASE() AS db, VERSION() AS version');
  if(!/^8\.4\./.test(actual.version))throw Error('MySQL 8.4 is required for this preflight.');
  await assertSchemaVersion(db);
  const [sizes]=await db.query("SELECT TABLE_NAME AS name, ENGINE AS engine, CAST(TABLE_ROWS AS CHAR) AS estimatedRows, CAST(DATA_LENGTH AS CHAR) AS dataBytes, CAST(INDEX_LENGTH AS CHAR) AS indexBytes FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME");
  const counts={},orphans=[];
  for(const table of schemaContract.tables){
    counts[table.name]=(await one(db,`SELECT CAST(COUNT(*) AS CHAR) AS n FROM ${ident(table.name)}`)).n;
    for(const fk of table.foreignKeys){
      const present=fk.columns.map(c=>`s.${ident(c)} IS NOT NULL`).join(' AND ');
      const equal=fk.columns.map((c,i)=>`r.${ident(fk.refColumns[i])}=s.${ident(c)}`).join(' AND ');
      const result=await one(db,`SELECT CAST(COUNT(*) AS CHAR) AS n FROM ${ident(table.name)} s WHERE ${present} AND NOT EXISTS (SELECT 1 FROM ${ident(fk.table)} r WHERE ${equal})`);
      orphans.push({table:table.name,constraint:fk.name,count:result.n});
    }
  }
  const diagnostics={};
  for(const [key,sql] of Object.entries({
    unboundWorkflows:'SELECT COUNT(*) AS n FROM workflows WHERE board_id IS NULL',
    legacyWorkflowOwners:'SELECT COUNT(*) AS n FROM workflows WHERE owner_account_id IS NOT NULL',
    workflowNameDiffersFromBoard:'SELECT COUNT(*) AS n FROM workflows w JOIN boards b ON b.id=w.board_id WHERE BINARY w.name<>BINARY b.name',
    teamOwnerEmailMismatch:'SELECT COUNT(*) AS n FROM teams t JOIN user_accounts u ON u.id=t.owner_user_id WHERE BINARY t.owner_email<>BINARY u.email',
    teamMemberEmailMismatch:'SELECT COUNT(*) AS n FROM team_members tm JOIN user_accounts u ON u.id=tm.user_id WHERE BINARY tm.email<>BINARY u.email',
    teamOwnerMissingMember:'SELECT COUNT(*) AS n FROM teams t WHERE NOT EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id=t.id AND tm.user_id=t.owner_user_id)',
    personalAccessSettings:'SELECT COUNT(*) AS n FROM board_access_settings s JOIN boards b ON b.id=s.board_id WHERE b.project_id IS NULL AND b.direct_team_id IS NULL',
    devTeamInviteGrants:'SELECT COUNT(*) AS n FROM team_invitations WHERE verification_deferred_at IS NOT NULL',
    devBoardInviteGrants:'SELECT COUNT(*) AS n FROM board_invitations WHERE verification_deferred_at IS NOT NULL',
    yjsSnapshotBeyondJournal:'SELECT COUNT(*) AS n FROM board_yjs_snapshots s WHERE s.through_update_seq>(SELECT COALESCE(MAX(u.update_seq),0) FROM board_yjs_updates u WHERE u.board_id=s.board_id)',
  }))diagnostics[key]=String((await one(db,sql)).n);
  const [journal]=await db.query('SELECT CAST(COALESCE(SUM(OCTET_LENGTH(update_data)),0) AS CHAR) AS updateBytes FROM board_yjs_updates');
  const [snapshot]=await db.query('SELECT CAST(COALESCE(SUM(OCTET_LENGTH(state_update)+OCTET_LENGTH(state_vector)),0) AS CHAR) AS snapshotBytes FROM board_yjs_snapshots');
  const collisions=[];
  for(const item of plan?.items??[]){
    const table={team:'teams',project:'projects',board:'boards'}[item.kind];if(!table)throw Error('Invalid plan item.');
    const existing=await one(db,`SELECT id FROM ${ident(table)} WHERE id=? LIMIT 1`,[item.id]);
    const identity=item.reviewedUserId?await one(db,'SELECT id FROM user_accounts WHERE id=? LIMIT 1',[item.reviewedUserId]):null;
    // ID presence is not content or ownership equality. Never overwrite/skip an existing ID as "same".
    const workflowCollision=item.kind==='board'?await one(db,'SELECT id FROM workflows WHERE id=? OR board_id=? LIMIT 1',[item.id,item.id]):null;
    collisions.push({kind:item.kind,id:item.id,existingId:Boolean(existing),workflowCollision:Boolean(workflowCollision),reviewedAccountExists:Boolean(identity),status:'manual-review-required'});
  }
  return {database:actual.db,version:actual.version,schemaVersion,readOnly:true,counts,sizes,orphans,diagnostics,contentBytes:{...journal[0],...snapshot[0]},collisions,retirement:retirementCandidates.map(table=>({table,count:counts[table],dropAllowed:false})),notice:'No data changed. Counts/IDs are not proof of migration completeness; actual restore, ACL, graph and Yjs checks remain required.'};
}
export async function main(args=process.argv.slice(2),env=process.env){
  const options={};for(const arg of args){const match=/^--(backup|review|database|out|unpack)=(.+)$/.exec(arg);if(!match||Object.hasOwn(options,match[1]))throw Error('Only --backup= --review= --database= --out= --unpack= allowed; no apply or delete.');options[match[1]]=match[2];}
  if(!options.backup&&!options.database)throw Error('Specify --backup= or --database=.');
  if((options.review||options.unpack)&&!options.backup)throw Error('Review/unpack requires --backup=.');
  let plan=null,diagnostic=null;
  if(options.backup){const envelope=readPrivateJson(options.backup);plan=buildLegacyPlan(envelope,options.review?readPrivateJson(options.review):null);if(options.unpack)writePrivateJson(options.unpack,verifyBackup(envelope));}
  if(options.database){const db=await mysql.createConnection(isolationOptions(env,options.database));try{
      await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');await db.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      diagnostic=await inspectDatabase(db,plan);if(diagnostic.database!==options.database)throw Error('Unexpected database.');
    }finally{try{await db.rollback();}finally{await db.end();}}}
  const result={phase:'S10',plan,diagnostic,writeEnabled:false};
  if(options.out)writePrivateJson(options.out,result);
  // Never dump IDs, raw content, secrets or identity review to terminal by default.
  console.log(JSON.stringify({phase:'S10',writeEnabled:false,backupVerified:!!plan,items:plan?.items.length??0,issues:plan?.issues.length??0,databaseInspected:!!diagnostic,outputWritten:!!options.out}));
  return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){main().catch(error=>{console.error('S10 preflight stopped:',error.code??error.message);process.exitCode=1;});}
