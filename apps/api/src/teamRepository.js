import { checkName, prepareNameWrite } from './resourceNames.js';
import { randomUUID } from 'node:crypto';
import { projectAccess } from "./projectAccess.js";
import { membershipVersionSql } from './teamMembership.js';
import { revokeInvalidInvitations } from './pendingInvitations.js';

const managers = new Set(['擁有者','管理員','owner','admin']);
const editors = new Set(['編輯者','editor','成員','member']);
const validRoles = new Set(['編輯者','檢視者']);
export const normalizeTeamEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };
const roleLabel = role => ['擁有者','owner'].includes(role) ? '擁有者' : editors.has(role) ? '編輯者' : '檢視者'; // legacy admin is kept in rawRole and management flags, not converted into ownership
function emailValue(value) {
  const email = normalizeTeamEmail(value);
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400,'請輸入有效的 Email。');
  return email;
}
function roleValue(role) { if (!validRoles.has(role)) fail(400,'角色必須是編輯者或檢視者。'); return role; }
function nameValue(value) { if (typeof value !== 'string' || !value.trim() || [...value.trim()].length > 80) fail(400,'請輸入 1–80 字的團隊名稱。'); return value.trim(); }
const ms = value => new Date(value).getTime();
const rows = async (db, sql, args=[]) => (await db.execute(sql,args))[0];
const one = async (db, sql, args=[]) => (await rows(db,sql,args))[0];
const liveInvite = `status='pending' AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP(3))`;
// The historical Google verification flow has a consumed email-bound challenge; a bare password login is not evidence of email ownership.
// A failed challenge is also marked consumed after five attempts. Require successful-attempt shape and matching current verified account.
export const teamVerifiedEmailSql = `u.google_sub IS NOT NULL AND u.google_verified_at IS NOT NULL AND EXISTS (SELECT 1 FROM account_login_verifications v WHERE v.user_account_id=u.id AND LOWER(v.email)=LOWER(u.email) AND v.consumed_at IS NOT NULL AND v.attempts<5 AND v.consumed_at<=v.expires_at)`;
const verifiedEmail = teamVerifiedEmailSql;
// Only the invitee sees these flags. Never expose restricted resource names or IDs.
// Use the same indexed recipient lookups in the inbox and under the team lock.
const joinImpactSql = `CONCAT_WS(',',
  IF(EXISTS (SELECT 1 FROM project_invitations pi JOIN projects p ON p.id=pi.project_id
    WHERE pi.invited_user_id=u.id AND pi.status='pending' AND pi.email_snapshot=LOWER(u.email)
      AND (pi.expires_at IS NULL OR pi.expires_at>CURRENT_TIMESTAMP(3)) AND p.team_id=i.team_id), 'project', NULL),
  IF(EXISTS (SELECT 1 FROM board_invitations bi JOIN boards b ON b.id=bi.board_id
    LEFT JOIN projects p ON p.id=b.project_id
    WHERE bi.invited_user_id=u.id AND bi.status='待接受' AND bi.email_snapshot=LOWER(u.email)
      AND (bi.expires_at IS NULL OR bi.expires_at>CURRENT_TIMESTAMP(3)) AND b.deleted_at IS NULL
      AND COALESCE(b.direct_team_id,p.team_id)=i.team_id), 'board', NULL),
  IF(EXISTS (SELECT 1 FROM project_members pm JOIN projects p ON p.id=pm.project_id
    WHERE pm.user_id=u.id AND pm.source='external' AND pm.role='blocked' AND p.team_id=i.team_id)
    OR EXISTS (SELECT 1 FROM board_member_rules r JOIN boards b ON b.id=r.board_id
      LEFT JOIN projects p ON p.id=b.project_id
      WHERE r.user_id=u.id AND r.is_allowed=0 AND r.role_override='blocked' AND b.deleted_at IS NULL
        AND COALESCE(b.direct_team_id,p.team_id)=i.team_id), 'removed', NULL),
  /* A direct guest share can currently work outside the project. Once the
     recipient joins, retained board exclusions and private projects take precedence.
     External project members already follow project ACL before joining. */
  IF(EXISTS (SELECT 1 FROM board_members m JOIN boards b ON b.id=m.board_id
    LEFT JOIN projects p ON p.id=b.project_id
    LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=m.user_id AND pm.source='external'
    LEFT JOIN board_member_rules r ON r.board_id=b.id AND r.user_id=m.user_id
    WHERE m.user_id=u.id AND m.revoked_at IS NULL AND b.deleted_at IS NULL
      AND COALESCE(b.direct_team_id,p.team_id)=i.team_id AND pm.user_id IS NULL
      AND ((r.is_allowed=0 AND r.role_override='blocked')
        OR (p.visibility='Private' AND NOT (p.owner_user_id <=> u.id)))), 'lostShare', NULL)
) AS joinImpact`;

export const teamInvitationDays = Object.freeze({'24h':1,'3d':3,'7d':7,'30d':30,forever:null});
export function invitationDays(value='7d') {
  if(typeof value!=='string'||!Object.hasOwn(teamInvitationDays,value)) fail(400,'邀請期限無效。');
  return teamInvitationDays[value];
}
// On joining, clear only orphaned inherited grants. Explicit exclusions and
// board rules backed by an independent external Project membership survive.
async function expireTeamGrants(db,teamId,userId) {
  await db.execute(`DELETE pm FROM project_members pm JOIN projects p ON p.id=pm.project_id
    WHERE pm.user_id=? AND pm.source='team' AND p.team_id=?`,[userId,teamId]);
  await db.execute(`DELETE r FROM board_member_rules r JOIN boards b ON b.id=r.board_id
    LEFT JOIN projects p ON p.id=b.project_id
    LEFT JOIN project_members pm ON pm.project_id=b.project_id AND pm.user_id=r.user_id
      AND pm.source='external' AND pm.role IN ('編輯者','檢視者')
    WHERE r.user_id=? AND COALESCE(b.direct_team_id,p.team_id)=?
      AND NOT (r.is_allowed=0 AND r.role_override='blocked') AND pm.user_id IS NULL`,[userId,teamId]);
}

// A board-only invitation can predate Team membership. Once the invitee joins
// the Team, the ACL evaluates their inherited role instead of board_members.
// Carry the accepted share into the board's individual rule without replacing
// an existing explicit role, exclusion, or restricted-board selection.
async function preserveBoardSharesOnJoin(db,teamId,userId) {
  const shares=await rows(db,`SELECT m.board_id AS boardId,m.role,b.access_mode AS accessMode,
      r.user_id AS ruleUserId,r.is_allowed AS isAllowed,r.role_override AS ruleRole
    FROM board_members m JOIN boards b ON b.id=m.board_id
    LEFT JOIN projects p ON p.id=b.project_id
    LEFT JOIN board_member_rules r ON r.board_id=b.id AND r.user_id=m.user_id
    WHERE m.user_id=? AND m.revoked_at IS NULL AND b.deleted_at IS NULL
      AND COALESCE(b.direct_team_id,p.team_id)=?
    ORDER BY m.board_id FOR UPDATE`,[userId,teamId]);
  for(const share of shares) {
    if(!validRoles.has(share.role)) fail(409,'既有白板分享角色無效，請管理者檢查。');
    if(share.ruleUserId==null) {
      await db.execute('INSERT INTO board_member_rules(board_id,user_id,is_allowed,role_override) VALUES (?,?,1,?)',
        [share.boardId,userId,share.role]);
    } else if(share.ruleRole==null && (Number(share.isAllowed)===1 || share.accessMode==='團隊成員皆可存取')) {
      await db.execute('UPDATE board_member_rules SET is_allowed=1,role_override=? WHERE board_id=? AND user_id=?',
        [share.role,share.boardId,userId]);
    }
    // The accepted invitation is immutable history; only its direct grant is
    // superseded. Legacy Private Projects and blocked Projects still deny access
    // before the board rule is considered by the ACL.
    await db.execute(`UPDATE board_members SET revoked_at=CURRENT_TIMESTAMP(3),updated_at=CURRENT_TIMESTAMP(3)
      WHERE board_id=? AND user_id=? AND revoked_at IS NULL`,[share.boardId,userId]);
  }
}

async function closePendingChildInvitations(db,teamId,userId) {
  await db.execute(`UPDATE board_invitations i JOIN boards b ON b.id=i.board_id
    LEFT JOIN projects p ON p.id=b.project_id
    SET i.status='已撤銷',i.pending_slot=NULL,i.responded_at=CURRENT_TIMESTAMP(3)
    WHERE i.invited_user_id=? AND COALESCE(b.direct_team_id,p.team_id)=? AND i.status='待接受'`,[userId,teamId]);
  await db.execute(`UPDATE project_invitations i JOIN projects p ON p.id=i.project_id
    SET i.status='revoked',i.pending_slot=NULL,i.responded_at=CURRENT_TIMESTAMP(3)
    WHERE i.invited_user_id=? AND p.team_id=? AND i.status='pending'`,[userId,teamId]);
}

// A former team member must not keep independent grants or actionable requests
// beneath that team. Keep explicit denial rows, and free pending invitation slots.
async function revokeFormerMemberAccess(db,teamId,userId,reviewerId) {
  await db.execute(`UPDATE project_members pm JOIN projects p ON p.id=pm.project_id
    SET pm.source='external'
    WHERE pm.user_id=? AND p.team_id=? AND pm.role='blocked' AND pm.source='team'`,[userId,teamId]);
  await db.execute(`DELETE pm FROM project_members pm JOIN projects p ON p.id=pm.project_id
    WHERE pm.user_id=? AND p.team_id=? AND pm.role<>'blocked'`,[userId,teamId]);
  await db.execute(`DELETE r FROM board_member_rules r JOIN boards b ON b.id=r.board_id
    LEFT JOIN projects p ON p.id=b.project_id
    WHERE r.user_id=? AND COALESCE(b.direct_team_id,p.team_id)=?
      AND NOT (r.is_allowed=0 AND r.role_override='blocked')`,[userId,teamId]);
  await db.execute(`UPDATE board_members m JOIN boards b ON b.id=m.board_id
    LEFT JOIN projects p ON p.id=b.project_id
    SET m.revoked_at=CURRENT_TIMESTAMP(3),m.updated_at=CURRENT_TIMESTAMP(3)
    WHERE m.user_id=? AND COALESCE(b.direct_team_id,p.team_id)=? AND m.revoked_at IS NULL`,[userId,teamId]);
  await closePendingChildInvitations(db,teamId,userId);
  await db.execute(`UPDATE board_access_requests r JOIN boards b ON b.id=r.board_id
    LEFT JOIN projects p ON p.id=b.project_id
    SET r.status='cancelled',r.pending_slot=NULL,r.reviewer_id=?,r.responded_at=CURRENT_TIMESTAMP(3)
    WHERE r.user_id=? AND COALESCE(b.direct_team_id,p.team_id)=? AND r.status='pending'`,[reviewerId,userId,teamId]);
  await db.execute(`UPDATE team_invitations i JOIN user_accounts u ON u.id=?
    SET i.status='revoked',i.responded_at=CURRENT_TIMESTAMP(3)
    WHERE i.team_id=? AND i.status='pending'
      AND (i.invited_user_id=u.id OR (i.invited_user_id IS NULL AND i.invitee_email=LOWER(u.email)))`,[userId,teamId]);
}

export function createTeamRepository(pool, {journal}={}) {
  async function transaction(work, nameWrite=false) {
    const db=await pool.getConnection();
    try { if(nameWrite) await prepareNameWrite(db); await db.beginTransaction(); const result=await work(db); await db.commit(); return result; }
    catch(error) { await db.rollback(); throw error; }
    finally { db.release(); }
  }
  const capture=(db,id,affected)=>journal?.capture(db,'team',id,affected);
  const record=(db,actor,id,action,before,detail,notices)=>journal?.append(db,{actor,action,type:'team',id,before,detail,notices});
  async function lockTeam(db,id) {
    const team=await one(db,'SELECT id, owner_user_id FROM teams WHERE id=? FOR UPDATE',[id]);
    if(!team) fail(404,'找不到團隊或沒有權限。');
    return team;
  }
  async function access(db,id,actor,manage=false,ownerOnly=false) {
    const team=await lockTeam(db,id);
    const member=await one(db,'SELECT role FROM team_members WHERE team_id=? AND user_id=?',[id,actor.id]);
    return checkAccess(team,member?.role,actor,manage,ownerOnly);
  }
  function checkAccess(team,role,actor,manage,ownerOnly=false) {
    const owner=team.owner_user_id===actor.id;
    if(!owner&&!role) fail(404,'找不到團隊或沒有權限。');
    if((ownerOnly&&!owner)||(manage&&!owner&&!managers.has(role))) fail(403,'沒有團隊管理權限。');
    return {...team,owner,role};
  }
  async function requireInvitationManager(actor,id) {
    // A registration check only reads the current role. Sending still locks the team.
    const team=await one(pool,`SELECT t.owner_user_id, m.role FROM teams t
      LEFT JOIN team_members m ON m.team_id=t.id AND m.user_id=? WHERE t.id=?`,[actor.id,id]);
    if(!team) fail(404,'找不到團隊或沒有權限。');
    checkAccess(team,team.role,actor,true);
  }
  async function list(actor) {
    // Scope every roster/project query again; a cached list never authorizes operations.
    const teams=await rows(pool,`SELECT t.id,t.name,t.privacy,t.owner_user_id AS ownerUserId,u.email AS ownerEmail,u.display_name AS owner,t.created_at AS createdAt,tm.role
      FROM teams t JOIN user_accounts u ON u.id=t.owner_user_id LEFT JOIN team_members tm ON tm.team_id=t.id AND tm.user_id=?
      WHERE t.owner_user_id=? OR tm.user_id IS NOT NULL ORDER BY t.created_at DESC`,[actor.id,actor.id]);
    for(const t of teams) {
      const guard=`EXISTS (SELECT 1 FROM teams a LEFT JOIN team_members m ON m.team_id=a.id AND m.user_id=? WHERE a.id=? AND (a.owner_user_id=? OR m.user_id IS NOT NULL))`;
      const args=[t.id,actor.id,t.id,actor.id];
      const roster=await rows(pool,`SELECT m.user_id AS userId,u.email,u.display_name AS name,m.role,m.created_at AS createdAt,${membershipVersionSql} AS membershipVersion FROM team_members m JOIN user_accounts u ON u.id=m.user_id WHERE m.team_id=? AND ${guard} ORDER BY u.email`,args);
      t.members=roster.map(m=>({...m,role:m.userId===t.ownerUserId?'擁有者':roleLabel(m.role),rawRole:m.role,createdAt:ms(m.createdAt)}));
      const projects=await rows(pool,`SELECT p.id,p.team_id AS teamId,p.name,p.description,p.priority,p.created_at AS createdAt,p.visibility AS projectVisibility,p.owner_user_id AS projectOwnerId,pm.role AS projectRole,pm.source AS projectMemberSource,t.owner_user_id AS ownerId,tm.role AS teamRole FROM projects p LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=? JOIN teams t ON t.id=p.team_id LEFT JOIN team_members tm ON tm.team_id=p.team_id AND tm.user_id=? WHERE p.team_id=? AND (t.owner_user_id=? OR tm.user_id IS NOT NULL) ORDER BY p.created_at DESC`,[actor.id,actor.id,t.id,actor.id]);
      t.projects=projects.filter(p=>projectAccess(p,actor.id).canView);
      t.createdAt=ms(t.createdAt); t.canManage=t.ownerUserId===actor.id||managers.has(t.role); t.canDelete=t.ownerUserId===actor.id;
      t.accessRole=t.canDelete?'擁有者':managers.has(t.role)||editors.has(t.role)?'編輯者':'檢視者';
      t.role=t.ownerUserId===actor.id?'擁有者':roleLabel(t.role);
    }
    return teams;
  }
  async function invite(db,id,actor,input) {
    const email=emailValue(input.email), role=roleValue(input.role??'檢視者'), days=invitationDays(input.duration);
    if(email===normalizeTeamEmail(actor.email)) fail(400,'不能邀請自己。');
    const found=await rows(db,'SELECT id FROM user_accounts WHERE LOWER(email)=? FOR UPDATE',[email]);
    if(found.length>1) fail(409,'Email 對應多個帳號，請先確認會員身分。');
    const target=found[0]?.id;
    if(!target) fail(400,'此 Email 尚未註冊，請對方先完成註冊。');
    if(target&&await one(db,'SELECT 1 FROM team_members WHERE team_id=? AND user_id=?',[id,target])) fail(409,'已是團隊成員。');
    // All writers take the same team row lock. Expired invitations are closed before re-inviting.
    await db.execute("UPDATE team_invitations SET status='expired',responded_at=CURRENT_TIMESTAMP(3) WHERE team_id=? AND invitee_email=? AND status='pending' AND expires_at<=CURRENT_TIMESTAMP(3)",[id,email]);
    if(await one(db,`SELECT 1 FROM team_invitations WHERE team_id=? AND (invitee_email=? OR invited_user_id=?) AND ${liveInvite}`,[id,email,target])) fail(409,'已有待接受的邀請。');
    const inviteId=randomUUID();
    await db.execute('INSERT INTO team_invitations(id,team_id,invited_by_user_id,invited_user_id,invitee_email,role,expires_at) VALUES (?,?,?,?,?,?,TIMESTAMPADD(HOUR,? * 24,CURRENT_TIMESTAMP(3)))',[inviteId,id,actor.id,target,email,role,days]);
    return inviteId;
  }
  async function create(actor,input) {
    const name=nameValue(input.name);
    const invitations=input.invitations??[];
    if(!Array.isArray(invitations)||invitations.length>50||invitations.some(i=>!i||typeof i!=='object')) fail(400,'邀請清單無效（最多 50 筆）。');
    const id=randomUUID();
    return transaction(async db=>{
      await checkName(db,'team',actor.id,name);
      await db.execute('INSERT INTO teams(id,name,owner_email,owner_user_id) VALUES (?,?,?,?)',[id,name,normalizeTeamEmail(actor.email),actor.id]);
      await db.execute('INSERT INTO team_members(team_id,email,role,user_id) VALUES (?,?,?,?)',[id,normalizeTeamEmail(actor.email),'擁有者',actor.id]);
      for(const item of invitations) await invite(db,id,actor,item);
      await record(db,actor,id,'team.created',null);
      return {id};
    },true);
  }
  async function update(actor,id,input) {const name=nameValue(input.name);return transaction(async db=>{const team=await access(db,id,actor,true);await checkName(db,'team',team.owner_user_id,name,id);const before=await capture(db,id);await db.execute('UPDATE teams SET name=? WHERE id=?',[name,id]);await record(db,actor,id,'team.updated',before,{nameChanged:true});return {ok:true};},true);}
  async function remove(actor,id) {return transaction(async db=>{
    await access(db,id,actor,true,true);
    if(await one(db,'SELECT id FROM projects WHERE team_id=? LIMIT 1 FOR UPDATE',[id])) fail(409,'此團隊仍有專案，不能刪除。');
    if(await one(db,'SELECT id FROM boards WHERE direct_team_id=? LIMIT 1 FOR UPDATE',[id])) fail(409,'此團隊仍有白板（含軟刪除），不能刪除。');
    const before=await capture(db,id);await db.execute('DELETE FROM teams WHERE id=?',[id]);await record(db,actor,id,'team.deleted',before);return {ok:true};
  });}
  async function memberChange(actor,id,userId,role,removeMember=false) {if(!removeMember)roleValue(role);return transaction(async db=>{
    const team=await access(db,id,actor,true);
    const target=await one(db,'SELECT role FROM team_members WHERE team_id=? AND user_id=? FOR UPDATE',[id,userId]);
    if(!target) fail(404,'找不到成員。');
    if(userId===team.owner_user_id||userId===actor.id||managers.has(target.role)) fail(403,'不能修改擁有者、管理者或自己的團隊角色。');
    if(removeMember && await one(db,'SELECT id FROM projects WHERE team_id=? AND owner_user_id=? LIMIT 1 FOR UPDATE',[id,userId])) fail(409,'此成員仍是專案擁有者，請先重新指派。');
    const before=await capture(db,id,[userId]);
    if(removeMember) {
      await revokeFormerMemberAccess(db,id,userId,actor.id);
      await db.execute('DELETE FROM team_members WHERE team_id=? AND user_id=?',[id,userId]);
    } else await db.execute('UPDATE team_members SET role=? WHERE team_id=? AND user_id=?',[role,id,userId]);
    const notices=await revokeInvalidInvitations(db,{teamId:id,inviterIds:[userId]});
    await record(db,actor,id,removeMember?'team.member.removed':'team.member.role.changed',before,{userId,oldRole:target.role,newRole:removeMember?null:role},notices);
    return {ok:true};
  });}
  async function sendInvite(actor,id,input) {return transaction(async db=>{await access(db,id,actor,true);const before=await capture(db,id);const inviteId=await invite(db,id,actor,input);await record(db,actor,id,'team.invitation.created',before,{invitationId:inviteId});return {id:inviteId};});}
  async function invitations(actor,id) {return transaction(async db=>{await access(db,id,actor,true);return rows(db,`SELECT id,invitee_email AS email,role,CASE WHEN status='pending' AND expires_at<=CURRENT_TIMESTAMP(3) THEN 'expired' ELSE status END AS status,created_at AS createdAt,expires_at AS expiresAt,responded_at AS respondedAt FROM team_invitations WHERE team_id=? ORDER BY created_at DESC`,[id]);});}
  async function inbox(actor) {return rows(pool,`SELECT i.id,i.team_id AS teamId,t.name AS teamName,i.invitee_email AS email,i.role,i.status,i.created_at AS createdAt,i.expires_at AS expiresAt,(${verifiedEmail}) AS emailVerified, 1 AS canAccept, ${joinImpactSql}
    FROM team_invitations i JOIN teams t ON t.id=i.team_id JOIN user_accounts u ON u.id=?
    WHERE (i.invited_user_id=u.id OR (i.invited_user_id IS NULL AND i.invitee_email=LOWER(u.email) AND ${verifiedEmail})) AND i.invitee_email=LOWER(u.email) AND i.status='pending' AND (i.expires_at IS NULL OR i.expires_at>CURRENT_TIMESTAMP(3)) ORDER BY i.created_at DESC`,[actor.id]);}
  async function respond(actor,inviteId,accept,expectedRole,expectedJoinImpact) {
    // Resolve routing outside the transaction so its consistent reads start after the team lock.
    const route=await one(pool,'SELECT team_id FROM team_invitations WHERE id=?',[inviteId]);
    if(!route) fail(404,'找不到有效邀請。');
    return transaction(async db=>{
    await lockTeam(db,route.team_id);
    const checkImpact=accept&&expectedJoinImpact!==undefined;
    const item=await one(db,`SELECT i.*,u.email AS current_email,(${verifiedEmail}) AS email_verified${checkImpact?', '+joinImpactSql:''} FROM team_invitations i JOIN user_accounts u ON u.id=? WHERE i.id=? AND i.status='pending' AND (i.expires_at IS NULL OR i.expires_at>CURRENT_TIMESTAMP(3)) FOR UPDATE`,[actor.id,inviteId]);
    if(!item||item.team_id!==route.team_id||item.invitee_email!==normalizeTeamEmail(item.current_email)||(item.invited_user_id?item.invited_user_id!==actor.id:!item.email_verified)) fail(404,'找不到有效邀請。');
    if(expectedRole!==undefined&&expectedRole!==item.role) fail(409,'邀請權限已變更，請重新確認。');
    if(checkImpact&&expectedJoinImpact!==item.joinImpact) fail(409,'加入團隊的影響已變更，請重新確認。');
    const before=await capture(db,item.team_id,accept?[actor.id]:undefined);
    if(accept) {
      if(!validRoles.has(item.role)) fail(409,'邀請角色無效。');
      if(await one(db,'SELECT 1 FROM team_members WHERE team_id=? AND user_id=? FOR UPDATE',[item.team_id,actor.id])) fail(409,'已是團隊成員，不能重複接受。');
      // Older versions left orphaned team grants behind. Never run on a role change.
      await expireTeamGrants(db,item.team_id,actor.id);
      await preserveBoardSharesOnJoin(db,item.team_id,actor.id);
      // A team member cannot accept a former external invitation to its children.
      await closePendingChildInvitations(db,item.team_id,actor.id);
      await db.execute('INSERT INTO team_members(team_id,email,role,user_id) VALUES (?,?,?,?)',[item.team_id,item.invitee_email,item.role,actor.id]);
    }
    if(accept&&!item.email_verified) {
      // Track grants issued under the development exception for mandatory pre-release review.
      await db.execute("UPDATE team_invitations SET status='accepted',invited_user_id=?,responded_at=CURRENT_TIMESTAMP(3),verification_deferred_at=CURRENT_TIMESTAMP(3) WHERE id=?",[actor.id,inviteId]);
    } else await db.execute('UPDATE team_invitations SET status=?,invited_user_id=?,responded_at=CURRENT_TIMESTAMP(3) WHERE id=?',[accept?'accepted':'rejected',actor.id,inviteId]);
    await record(db,actor,item.team_id,accept?'team.invitation.accepted':'team.invitation.rejected',before,{invitationId:inviteId,userId:actor.id,role:item.role,verificationDeferred:accept&&!item.email_verified});
    return {ok:true};
  });}
  async function revoke(actor,id,inviteId) {return transaction(async db=>{await access(db,id,actor,true);const before=await capture(db,id);const result=await rows(db,"UPDATE team_invitations SET status='revoked',responded_at=CURRENT_TIMESTAMP(3) WHERE team_id=? AND id=? AND status='pending' AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP(3))",[id,inviteId]);if(!result.affectedRows)fail(404,'找不到待接受的邀請。');await record(db,actor,id,'team.invitation.revoked',before,{invitationId:inviteId});return {ok:true};});}
  async function editInvitationRole(actor, id, inviteId, {role, expectedRole}) {
    roleValue(role);
    roleValue(expectedRole);
    return transaction(async db => {
      await access(db, id, actor, true);
      const item = await one(db, `SELECT role FROM team_invitations WHERE team_id=? AND id=? AND ${liveInvite} FOR UPDATE`, [id, inviteId]);
      if (!item) fail(404, '找不到待接受的邀請。');
      if (item.role !== expectedRole) fail(409, '邀請權限已變更，請重新整理。');
      if (item.role === role) return {ok:true};
      const before = await capture(db, id);
      // A pending invitation can expire while the audit snapshot is being read.
      const result = await rows(db, `UPDATE team_invitations SET role=? WHERE team_id=? AND id=? AND ${liveInvite}`, [role, id, inviteId]);
      if (!result.affectedRows) fail(404, '找不到待接受的邀請。');
      await record(db, actor, id, 'team.invitation.role.changed', before, {invitationId:inviteId, oldRole:item.role, newRole:role});
      return {ok:true};
    });
  }
  return {list,create,update,remove,memberChange,requireInvitationManager,sendInvite,invitations,inbox,respond,revoke,editInvitationRole};
}
