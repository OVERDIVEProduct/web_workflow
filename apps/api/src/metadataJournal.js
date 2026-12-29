import { recordSharingEvents } from './sharingNotifications.js';
import { randomUUID } from 'node:crypto';
import { schemaVersion } from './schemaContract.js';
import { createTeamBoardAclAdapter } from './boardModules/teamBoardAcl.js';
import { boardAccessMode } from './boardModules/boardAccessMode.js';
const query = async (db, sql, args) => (await db.execute(sql, args))[0];
const ids = values => [...new Set(values.filter(v => typeof v === 'string' && v))].sort();
// Explicit field allowlists: never snapshot names, emails, credentials, board metadata or Graph.
// All capture/append calls run on the existing mutation connection after authorization and scope locks.
// S10: board notification audience uses the same ACL as REST/WS. Keep the
// pre/post union for revocation; eligible inbox recipients are independent of read access.
// Team/project-wide changes retain the conservative broader scope until real DB tests.
export function createMetadataJournal({accessModeStorage=boardAccessMode,boardAcl=createTeamBoardAclAdapter(undefined,{accessModeStorage})} = {}) {
  // Always read again after a mutation. Never share cached access across the two snapshots.
  async function rolesFor(db, subjects) {
    if (boardAcl.getBoardRoles) return boardAcl.getBoardRoles(db, subjects);
    const roles = [];
    for (const subject of subjects) {
      roles.push(boardAcl.getBoardRole ? await boardAcl.getBoardRole(db, subject)
        : await boardAcl.authorizeBoard(db, {...subject, action:'board:read'}));
    }
    return roles;
  }
  async function boardAudience(db, boardId, candidates, roles) {
    const eligible = [];
    // Match the current inbox query, not every historically pending invitation.
    const pending = await query(db, `SELECT i.invited_user_id AS user_id FROM board_invitations i
      JOIN boards b ON b.id=i.board_id JOIN user_accounts u ON u.id=i.invited_user_id
      WHERE i.board_id=? AND b.deleted_at IS NULL AND i.status='待接受'
        AND i.email_snapshot=LOWER(TRIM(u.email))
        AND (i.expires_at IS NULL OR i.expires_at>CURRENT_TIMESTAMP(3))`, [boardId]);
    eligible.push(...pending.map(row=>row.user_id));
    const users=ids(candidates);
    for(let i=0;i<users.length;i+=100){
      const batch=users.slice(i,i+100);
      const accounts=await query(db, `SELECT id,email FROM user_accounts WHERE id IN (${batch.map(()=>'?').join(',')})`, batch);
      const result=await rolesFor(db,accounts.map(({id,email})=>({userId:id,email,boardId})));
      for(const [index,account] of accounts.entries()) {
        const role=result[index];
        if(role){eligible.push(account.id);roles.set(account.id,role);}
      }
    }
    return ids(eligible);
  }
  async function capture(db, type, id, affected) {
    const state = {}, audience = [];
    const collect = async (sql, args) => { const r=await query(db,sql,args);audience.push(...r.map(v=>v.user_id));return r; };
    if (type === 'team') {
      state.resource = (await query(db,'SELECT id,owner_user_id,privacy FROM teams WHERE id=?',[id]))[0]??null;
      audience.push(state.resource?.owner_user_id);
      state.members=await collect('SELECT user_id,role FROM team_members WHERE team_id=? ORDER BY user_id',[id]);
      state.invitations=await query(db,"SELECT id,invited_user_id,role,status,expires_at FROM team_invitations WHERE team_id=? AND status='pending' ORDER BY id",[id]);
      audience.push(...state.invitations.map(v=>v.invited_user_id));
      await collect("SELECT pm.user_id FROM project_members pm JOIN projects p ON p.id=pm.project_id WHERE p.team_id=? AND pm.role<>'blocked'",[id]);
      await collect('SELECT m.user_id FROM board_members m JOIN boards b ON b.id=m.board_id LEFT JOIN projects p ON p.id=b.project_id WHERE COALESCE(b.direct_team_id,p.team_id)=? AND b.deleted_at IS NULL AND m.revoked_at IS NULL',[id]);
      await collect("SELECT i.invited_user_id AS user_id FROM board_invitations i JOIN boards b ON b.id=i.board_id LEFT JOIN projects p ON p.id=b.project_id WHERE COALESCE(b.direct_team_id,p.team_id)=? AND i.status='待接受' AND b.deleted_at IS NULL",[id]);
    } else if (type === 'project') {
      state.resource=(await query(db,'SELECT id,team_id,owner_user_id,visibility,priority FROM projects WHERE id=?',[id]))[0]??null;
      audience.push(state.resource?.owner_user_id);
      state.members=await query(db,'SELECT user_id,role,source FROM project_members WHERE project_id=? ORDER BY user_id',[id]);
      audience.push(...state.members.filter(member=>member.role!=='blocked').map(member=>member.user_id));
      state.invitations=await query(db,"SELECT id,invited_user_id,role,status,expires_at FROM project_invitations WHERE project_id=? AND status='pending' ORDER BY id",[id]);
      audience.push(...state.invitations.map(invitation=>invitation.invited_user_id));
      if(state.resource) {
        await collect(`SELECT tm.user_id FROM team_members tm
          LEFT JOIN project_members pm ON pm.project_id=? AND pm.user_id=tm.user_id
          WHERE tm.team_id=? AND (pm.role IS NULL OR pm.role<>'blocked')`,[id,state.resource.team_id]);
        await collect('SELECT owner_user_id AS user_id FROM teams WHERE id=?',[state.resource.team_id]);
      }
      await collect('SELECT m.user_id FROM board_members m JOIN boards b ON b.id=m.board_id WHERE b.project_id=? AND b.deleted_at IS NULL AND m.revoked_at IS NULL',[id]);
      await collect("SELECT i.invited_user_id AS user_id FROM board_invitations i JOIN boards b ON b.id=i.board_id WHERE b.project_id=? AND i.status='待接受' AND b.deleted_at IS NULL",[id]);
    } else if (type === 'board') {
      state.resource=(await query(db,'SELECT b.id,b.owner_user_id,b.created_by_user_id,b.direct_team_id,b.project_id,b.deleted_at,COALESCE(b.direct_team_id,p.team_id) AS team_id FROM boards b LEFT JOIN projects p ON p.id=b.project_id WHERE b.id=?',[id]))[0]??null;
      const b=state.resource;
      audience.push(b?.owner_user_id,b?.created_by_user_id);
      if(b?.team_id){await collect('SELECT user_id FROM team_members WHERE team_id=?',[b.team_id]);await collect('SELECT owner_user_id AS user_id FROM teams WHERE id=?',[b.team_id]);}
      if(b?.project_id){await collect("SELECT user_id FROM project_members WHERE project_id=? AND role<>'blocked'",[b.project_id]);await collect('SELECT owner_user_id AS user_id FROM projects WHERE id=?',[b.project_id]);}
      state.access=(await query(db,accessModeStorage.select(false),[id]))[0]??null;
      state.rules=await query(db,'SELECT user_id,is_allowed,role_override FROM board_member_rules WHERE board_id=? ORDER BY user_id',[id]);
      state.grants=await query(db,'SELECT user_id,source_invitation_id,role,revoked_at FROM board_members WHERE board_id=? ORDER BY user_id',[id]);
      audience.push(...state.grants.filter(v=>v.revoked_at==null).map(v=>v.user_id));
      state.invitations=await query(db,"SELECT id,invited_user_id,role,status,expires_at FROM board_invitations WHERE board_id=? AND status='待接受' ORDER BY id",[id]);
      // Never serialize the account email used solely by ACL. Expired/changed-email
      // invitations remain in audit state, but do not themselves trigger notification.
      const roles=new Map();
      return {state,roles,audience:b&&!b.deleted_at?await boardAudience(db,id,audience,roles):[]};
    } else throw Error('Unknown metadata resource');
    // Only access-changing team/project writes need the previous effective board roles.
    // Keep identities and roles out of audit JSON. An inherited role may survive the change.
    const previousBoards=[];
    if (affected && boardAcl.getBoardRole) {
      const users=ids(affected==='scope'?audience:affected);
      const boards=await query(db,type==='team'
        ? 'SELECT b.id FROM boards b LEFT JOIN projects p ON p.id=b.project_id WHERE COALESCE(b.direct_team_id,p.team_id)=? AND b.deleted_at IS NULL'
        : 'SELECT id FROM boards WHERE project_id=? AND deleted_at IS NULL',[id]);
      for(let i=0;boards.length && i<users.length;i+=100){
        const part=users.slice(i,i+100);
        const accounts=await query(db,'SELECT id,email FROM user_accounts WHERE id IN ('+part.map(()=>'?').join(',')+')',part);
        const subjects=[];
        async function flush() {
          const roles=await rolesFor(db,subjects);
          subjects.forEach((subject,index)=>{
            if(roles[index])previousBoards.push({subject,role:roles[index]});
          });
          subjects.length=0;
        }
        for(const account of accounts)for(const board of boards){
          subjects.push({boardId:board.id,userId:account.id,email:account.email});
          if(subjects.length===100)await flush();
        }
        if(subjects.length)await flush();
      }
    }
    return {state,audience:ids(audience),previousBoards};
  }
  async function append(db,{actor,action,type,id,before,detail={},notices=[]}) {
    const actorId=actor?.id??actor?.userId;
    if(!actorId||actor.anonymousDev||actor.anonymousGuest)return;
    const after=await capture(db,type,id);
    const previous=before?.previousBoards??[];
    const current=await rolesFor(db,previous.map(entry=>entry.subject));
    const changes=previous.map(({subject,role},i)=>({
      userId:subject.userId,resourceId:subject.boardId,role,current:current[i],
    }));
    const notified=await recordSharingEvents(db,{type,id,action,before,after,detail,notices,changes});
    const recipients=ids([actorId,...notified,...(before?.audience??[]),...after.audience]);
    // Lock the existing schema-version row as a commit-order sequencer, at the END of the mutation.
    // No other business locks may be acquired after append. This avoids auto-increment allocation/commit inversion.
    const lock=await query(db,'SELECT version FROM schema_migrations WHERE version=? FOR UPDATE',[schemaVersion]);
    if(lock.length!==1)throw Error('Metadata sequencer unavailable');
    const requestId=randomUUID();
    await db.execute('INSERT INTO audit_logs(actor_user_id,action,resource_type,resource_id,request_id,details_json,created_at) VALUES (?,?,?,?,?,?,CURRENT_TIMESTAMP(3))',[actorId,action,type,id,requestId,JSON.stringify({before:before?.state??null,after:after.state,detail})]);
    await db.execute('INSERT INTO event_outbox(audit_id,recipient_ids,created_at) VALUES (LAST_INSERT_ID(),?,CURRENT_TIMESTAMP(3))',[JSON.stringify(recipients)]);
  }
  return {capture,append};
}
