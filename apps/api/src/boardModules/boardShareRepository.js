import { boardRequests, avatarSql } from './boardAccessRequests.js';
import { createHash, randomUUID } from 'node:crypto';
import { createTeamBoardAclAdapter } from './teamBoardAcl.js';
import { teamVerifiedEmailSql, invitationDays } from '../teamRepository.js';

import { boardAccessMode } from './boardAccessMode.js';

export const TEAM_ACCESS = '團隊成員皆可存取';
const RESTRICTED = '僅限指定成員';
export const normalizeShareEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const rows = async (db, sql, args = []) => (await db.execute(sql, args))[0];
const one = async (...args) => (await rows(...args))[0];
const live = `status='待接受' AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP(3))`;
function validRole(role) { if (!['檢視者','編輯者'].includes(role)) fail(400,'白板權限無效。'); return role; }
export function boardInvitationDays(value = '24h') { return invitationDays(value); }

const readRules=async(db,boardId)=>await rows(db,`SELECT r.user_id AS userId,LOWER(u.email) AS email,r.is_allowed,r.role_override AS permission FROM board_member_rules r JOIN user_accounts u ON u.id=r.user_id WHERE r.board_id=? ORDER BY u.email`,[boardId]);
const version=(mode,rules)=>createHash("sha256").update(JSON.stringify([mode,rules])).digest("hex");
async function context(db, boardId, userId, accessModeStorage) {
  return one(db, `SELECT b.created_by_user_id AS creatorId,
      b.owner_user_id AS boardOwnerId,b.name AS boardName,u.email AS creatorEmail,COALESCE(b.direct_team_id,p.team_id) AS teamId,
      t.owner_user_id AS ownerId,tm.role AS teamRole,COALESCE(p.visibility,'Public') AS projectVisibility,p.owner_user_id AS projectOwnerId,pm.role AS projectRole,pm.source AS projectMemberSource,COALESCE(${accessModeStorage.expression},?) AS accessMode
    FROM boards b LEFT JOIN user_accounts u ON u.id=b.created_by_user_id
    LEFT JOIN projects p ON p.id=b.project_id LEFT JOIN teams t ON t.id=COALESCE(b.direct_team_id,p.team_id)
    LEFT JOIN team_members tm ON tm.team_id=t.id AND tm.user_id=?
    LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=?
    ${accessModeStorage.join}
    WHERE b.id = ? AND b.deleted_at IS NULL LIMIT 1`,[TEAM_ACCESS,userId,userId,boardId]);
}
async function recipientAllowed(db,boardId,userId,accessModeStorage){
  const c=await context(db,boardId,userId,accessModeStorage);
  if(!c)fail(404,'找不到白板或邀請。');
  if(c.boardOwnerId===userId||c.ownerId===userId||c.teamRole)fail(409,'此會員已有內部身分，請使用原有成員權限設定。');
}
async function resolveAccount(db,email){
  const matches=await rows(db,'SELECT id,email FROM user_accounts WHERE LOWER(email)=? LIMIT 2 FOR UPDATE',[email]);
  if(!matches.length)fail(400,'此 Email 尚未註冊，請對方先完成註冊。');
  if(matches.length!==1)fail(400,'無法確認會員身分，請確認 Email 是否正確。');
  return matches[0];
}

export function createBoardShareRepository(pool,{checkSession,journal,accessModeStorage=boardAccessMode}={}){
  const acl=createTeamBoardAclAdapter(pool,{accessModeStorage});
  async function manager(db,boardId,actor){
    const board=await context(db,boardId,actor.id,accessModeStorage);
    if(!board)fail(404,'找不到白板或沒有存取權限。');
    const role=await acl.getBoardRole(db,{boardId,userId:actor.id,email:actor.email});
    if(role!=='owner'&&role!=='editor')fail(403,'只有白板擁有者與內部編輯者可管理分享。');
    return board;
  }
  // Serialize with S07 move, project/team writes, and each competing invite mutation.
  async function transaction(boardId,actor,work,action){
    const db=await pool.getConnection();
    try{
      await db.beginTransaction();
      const b=await one(db,'SELECT id,project_id,direct_team_id FROM boards WHERE id=? AND deleted_at IS NULL FOR UPDATE',[boardId]);
      if(!b)fail(404,'找不到白板或邀請。');
      let teamId=b.direct_team_id;
      if(b.project_id){const p=await one(db,'SELECT id,team_id FROM projects WHERE id=? FOR UPDATE',[b.project_id]);if(!p)fail(409,'專案歸屬已變更。');teamId=p.team_id;}
      if(teamId&&!await one(db,'SELECT id FROM teams WHERE id=? FOR UPDATE',[teamId]))fail(409,'團隊歸屬已變更。');
      const fresh=checkSession?await checkSession(db):actor;
      if(!fresh||fresh.id!==actor.id||normalizeShareEmail(fresh.email)!==normalizeShareEmail(actor.email))fail(401,'會員工作階段已變更。');
      const before=action?await journal?.capture(db,'board',boardId):null;
      const result=await work(db,fresh,before);
      if(action)await journal?.append(db,{actor:fresh,action,type:'board',id:boardId,before,notices:result.notices,detail:result.auditDetail??{invitationId:result.id??null}});
      // Audit-only data is never returned to a client.
      delete result.notices;
      if(result.auditDetail)delete result.auditDetail;
      await db.commit();return result;
    }catch(e){await db.rollback().catch(()=>{});throw e;}finally{db.release();}
  }
  async function expire(db,boardId,userId){
    await db.execute(`UPDATE board_invitations SET status='已逾期',pending_slot=NULL,responded_at=CURRENT_TIMESTAMP(3)
      WHERE board_id=? AND invited_user_id=? AND status='待接受' AND expires_at IS NOT NULL AND expires_at<=CURRENT_TIMESTAMP(3)`,[boardId,userId]);
  }
  const requests=boardRequests({transaction,manager,acl,context,storage:accessModeStorage,validRole});
  async function search(actor,boardId,term){
    if(typeof term!=='string'||term.trim().length<2||term.length>254)fail(400,'請輸入完整姓名或 Email。');
    return transaction(boardId,actor,async(db,a)=>{
      await manager(db,boardId,a);
      const query=term.trim();
      // Exact matches only. Do not disclose full addresses on a name lookup.
      const matches=await rows(db,`SELECT u.id AS userId,u.display_name AS name,u.email,${avatarSql}
        FROM user_accounts u WHERE u.email=? OR u.display_name=? ORDER BY u.id LIMIT 6`,[query.toLowerCase(),query]);
      return {users:matches.map(u=>({...u,email:u.email===query.toLowerCase()?u.email:u.email.slice(0,1)+'***@'+u.email.split('@')[1]}))};
    });
  }
  async function sharing(actor,boardId){
    return transaction(boardId,actor,async(db,a)=>{
    const b=await manager(db,boardId,a);
    const rules=await readRules(db,boardId);
    const members=b.teamId?await rows(db,`SELECT m.user_id AS userId,LOWER(u.email) AS email,m.role,u.display_name AS name,${avatarSql} FROM team_members m JOIN user_accounts u ON u.id=m.user_id WHERE m.team_id=? ORDER BY u.email`,[b.teamId]):[];
    // Display current active grant, not the invitation's former role, and retain history in MySQL.
    const guests=await rows(db,`SELECT i.id,i.invited_user_id AS userId,u.email,COALESCE(m.role,i.role) AS permission,
      i.status,i.expires_at AS expiresAt,i.created_at AS createdAt,u.display_name AS name,${avatarSql} FROM board_invitations i JOIN user_accounts u ON u.id=i.invited_user_id
      LEFT JOIN board_members m ON m.source_invitation_id=i.id AND m.board_id=i.board_id AND m.user_id=i.invited_user_id AND m.revoked_at IS NULL
      WHERE i.board_id=? AND ((i.status='待接受' AND (i.expires_at IS NULL OR i.expires_at>CURRENT_TIMESTAMP(3))) OR (i.status='已接受' AND m.user_id IS NOT NULL)) ORDER BY i.created_at DESC`,[boardId]);
    const memberIds = new Set(members.map(member => member.userId));
    const pendingRequests = await requests.listRequests(db,boardId);
    const people = [...members, ...pendingRequests];
    const unique = new Map(people.map(({userId,email}) => [userId,{boardId,userId,email}]));
    const subjects = [...unique.values()];
    const roles = await acl.getBoardRoles(db, subjects);
    const byId = new Map(subjects.map(({userId},i) => [userId, roles[i]]));
    for(const person of people) person.currentRole = byId.get(person.userId);
    return {boardName:b.boardName,version:version(b.accessMode,rules),requests:pendingRequests,teamId:b.teamId??null,accessMode:b.accessMode,allowedMemberIds:rules.filter(r=>Number(r.is_allowed)===1).map(r=>r.userId),allowedMembers:rules.filter(r=>Number(r.is_allowed)===1).map(r=>r.email),memberPermissions:rules.filter(r=>r.permission&&(b.accessMode!==RESTRICTED||Number(r.is_allowed)===1)).map(({userId,email,permission})=>({userId,email,permission})),createdByEmail:normalizeShareEmail(b.creatorEmail),creatorId:b.creatorId,members,guests,staleRules:rules.filter(r=>!memberIds.has(r.userId)).map(({userId,email})=>({userId,email}))};
    });
  }
  async function updateRules(actor,boardId,body){
    return transaction(boardId,actor,async(db,a)=>{
      const b=await manager(db,boardId,a),mode=body.accessMode;
      if(!b.teamId)fail(400,'未分類白板不設定團隊內部權限。');
      if(![TEAM_ACCESS,RESTRICTED].includes(mode))fail(400,'白板存取模式無效。');
      if(body.version!==undefined&&body.version!==version(b.accessMode,await readRules(db,boardId)))fail(409,'權限已變更，請依最新設定重新操作。');
      // Never turn a stale email from a previously loaded roster into a new member ID.
      const allowed=body.allowedMemberIds,overrides=body.memberPermissions;
      const validId=id=>typeof id==='string'&&id.length>0&&id.length<=36;
      if(!Array.isArray(allowed)||!Array.isArray(overrides)||allowed.length+overrides.length>1000||allowed.some(id=>!validId(id))||overrides.some(r=>!validId(r?.userId)))fail(400,'成員權限必須以會員 ID 指定。');
      const map=new Map();
      const add=(id,patch)=>map.set(id,{...(map.get(id)??{allowed:0,role:null}),...patch});
      for(const id of allowed)add(id,{allowed:1});for(const r of overrides){
        const role=validRole(r.permission);
        if(mode!==RESTRICTED||map.has(r.userId))add(r.userId,{role});
      }
      if(mode===RESTRICTED)add(a.id,{allowed:1});
      const prepared=[];
      for(const [id,rule] of map){
        const c=await context(db,boardId,id,accessModeStorage);
        if(!c||!(c.teamRole||c.ownerId===id))fail(400,'只能設定目前團隊成員；請移除已離隊的舊規則。');
        prepared.push([boardId,id,rule.allowed,rule.role]);
      }
      await accessModeStorage.write(db,boardId,mode);
      await db.execute('DELETE FROM board_member_rules WHERE board_id=?',[boardId]);
      for(const args of prepared)await db.execute('INSERT INTO board_member_rules (board_id,user_id,is_allowed,role_override) VALUES (?,?,?,?)',args);
      return {ok:true,accessMode:mode};
    },'board.rules.changed');
  }
  async function invite(actor,boardId,input){
    const email=normalizeShareEmail(input.email),role=validRole(input.permission),days=boardInvitationDays(input.duration);
    if(!input.userId&&(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))fail(400,'請輸入有效 Email。');
    return transaction(boardId,actor,async(db,a)=>{
      await manager(db,boardId,a);
      if(input.userId!=null&&(typeof input.userId!=='string'||input.userId.length>36))fail(400,'會員 ID 無效。');
      const recipient=input.userId?await one(db,'SELECT id,email FROM user_accounts WHERE id=? FOR UPDATE',[input.userId]):await resolveAccount(db,email);
      if(!recipient)fail(400,'找不到這位會員，請重新搜尋。');
      if(recipient.id===a.id)fail(400,'不能邀請自己。');
      await recipientAllowed(db,boardId,recipient.id,accessModeStorage);
      await expire(db,boardId,recipient.id);
      if(await one(db,'SELECT 1 FROM board_members WHERE board_id=? AND user_id=? AND revoked_at IS NULL FOR UPDATE',[boardId,recipient.id])||
         await one(db,`SELECT 1 FROM board_invitations WHERE board_id=? AND invited_user_id=? AND ${live} FOR UPDATE`,[boardId,recipient.id]))fail(409,'已存在有效授權或待接受邀請。');
      const id=randomUUID();
      await db.execute(`INSERT INTO board_invitations (id,board_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,origin,created_at,expires_at,pending_slot)
        VALUES (?,?,?,?,?,?,'待接受','live',CURRENT_TIMESTAMP(3),DATE_ADD(CURRENT_TIMESTAMP(3),INTERVAL ? DAY),1)`,[id,boardId,recipient.id,normalizeShareEmail(recipient.email),a.id,role,days]);
      return {ok:true,id,boardId,status:'待接受'};
    },'board.invitation.created');
  }
  async function inbox(actor){
    return rows(pool,`SELECT i.id,i.board_id AS boardId,b.name AS boardName,i.email_snapshot AS email,i.role AS permission,i.status,i.expires_at AS expiresAt,
      i.created_at AS createdAt,u.display_name AS inviterName,
      CASE WHEN pm.source='external' AND pm.role IN ('檢視者','編輯者') THEN p.name END AS projectName,
      ${avatarSql}
      FROM board_invitations i JOIN boards b ON b.id=i.board_id LEFT JOIN user_accounts u ON u.id=i.invited_by_user_id
      LEFT JOIN projects p ON p.id=b.project_id
      LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=i.invited_user_id
      WHERE i.invited_user_id=? AND i.email_snapshot=? AND b.deleted_at IS NULL
      AND i.status='待接受' AND (i.expires_at IS NULL OR i.expires_at>CURRENT_TIMESTAMP(3)) ORDER BY i.created_at DESC`,[actor.id,normalizeShareEmail(actor.email)]);
  }
  async function respond(actor,id,accept,expectedRole){
    const candidate=await one(pool,'SELECT board_id FROM board_invitations WHERE id=? AND invited_user_id=?',[id,actor.id]);
    if(!candidate)fail(404,'找不到有效邀請。');
    const boardId=candidate.board_id;
    return transaction(boardId,actor,async(db,a)=>{
      const invite=await one(db,`SELECT * FROM board_invitations WHERE id=? AND board_id=? AND invited_user_id=? AND email_snapshot=? AND ${live} FOR UPDATE`,[id,boardId,a.id,normalizeShareEmail(a.email)]);
      if(!invite)fail(404,'邀請不存在、已處理或已逾期。');
      if(expectedRole!==undefined&&expectedRole!==invite.role)fail(409,'邀請權限已變更，請重新確認。');
      if(!accept){const [result]=await db.execute(`UPDATE board_invitations SET status='已拒絕',pending_slot=NULL,responded_at=CURRENT_TIMESTAMP(3) WHERE id=? AND ${live}`,[id]);if(!result.affectedRows)fail(404,'邀請已逾期。');return {ok:true,boardId,auditDetail:{invitationId:id,userId:a.id,role:invite.role}};}
      await recipientAllowed(db,boardId,a.id,accessModeStorage);
      const account=await one(db,`SELECT u.id,u.email,(${teamVerifiedEmailSql}) AS verified FROM user_accounts u WHERE u.id=? FOR UPDATE`,[a.id]);
      if(!account||normalizeShareEmail(account.email)!==invite.email_snapshot)fail(403,'受邀會員 Email 已變更。');
      const deferred=!Number(account.verified);
      if(await one(db,'SELECT 1 FROM board_members WHERE board_id=? AND user_id=? AND revoked_at IS NULL FOR UPDATE',[boardId,a.id]))fail(409,'已存在有效授權。');
      const [result]=await db.execute(`UPDATE board_invitations SET status='已接受',pending_slot=NULL,responded_at=CURRENT_TIMESTAMP(3),verification_deferred_at=IF(?,CURRENT_TIMESTAMP(3),NULL) WHERE id=? AND ${live}`,[deferred?1:0,id]);
      if(!result.affectedRows)fail(404,'邀請已逾期。');
      await db.execute(`INSERT INTO board_members (board_id,user_id,source_invitation_id,role,granted_at,updated_at,revoked_at)
        VALUES (?,?,?,?,CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3),NULL) ON DUPLICATE KEY UPDATE source_invitation_id=VALUES(source_invitation_id),role=VALUES(role),granted_at=VALUES(granted_at),updated_at=VALUES(updated_at),revoked_at=NULL`,[boardId,a.id,id,validRole(invite.role)]);
      return {ok:true,boardId,auditDetail:{invitationId:id,userId:a.id,role:invite.role,verificationDeferred:deferred}};
    },accept?'board.invitation.accepted':'board.invitation.rejected');
  }
  async function change(actor,boardId,id,role,remove,expectedStatus){
    if(typeof id!=='string'||!id)fail(400,'請指定邀請 ID。');
    if(!remove)validRole(role);
    return transaction(boardId,actor,async(db,a)=>{
      await manager(db,boardId,a);
      const i=await one(db,`SELECT * FROM board_invitations WHERE id=? AND board_id=? FOR UPDATE`,[id,boardId]);
      if(!i)fail(404,'找不到邀請。');
      if(expectedStatus!==undefined&&expectedStatus!==i.status)fail(409,'授權狀態已變更，請重新確認。');
      if(i.status==='待接受'){
        const result=await db.execute(remove?`UPDATE board_invitations SET status='已撤銷',pending_slot=NULL,responded_at=CURRENT_TIMESTAMP(3) WHERE id=? AND ${live}`:`UPDATE board_invitations SET role=? WHERE id=? AND ${live}`,remove?[id]:[role,id]);
        if(!result[0].affectedRows)fail(404,'找不到有效邀請。');
      }else if(i.status==='已接受'){
        // Keep original accepted invitation immutable; change only the effective grant.
        const [result]=await db.execute(remove?'UPDATE board_members SET revoked_at=CURRENT_TIMESTAMP(3),updated_at=CURRENT_TIMESTAMP(3) WHERE board_id=? AND user_id=? AND source_invitation_id=? AND revoked_at IS NULL':'UPDATE board_members SET role=?,updated_at=CURRENT_TIMESTAMP(3) WHERE board_id=? AND user_id=? AND source_invitation_id=? AND revoked_at IS NULL',remove?[boardId,i.invited_user_id,id]:[role,boardId,i.invited_user_id,id]);
        if(!result.affectedRows)fail(404,'找不到有效授權。');
      }else fail(404,'邀請已失效。');
      return {ok:true,boardId,accessChanged:i.status==='已接受',auditDetail:{invitationId:id,userId:i.invited_user_id,invitationStatus:i.status,newRole:remove?null:role}};
    },remove?'board.sharing.revoked':'board.sharing.role.changed');
  }
  return {sharing,updateRules,invite,inbox,respond,change,search,...requests};
}
