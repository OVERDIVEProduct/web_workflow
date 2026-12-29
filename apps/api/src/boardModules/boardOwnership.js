import { checkBoardName } from '../resourceNames.js';
import { createHash } from 'node:crypto';
import { rejectUntrustedOrigin } from '../security/requestOrigin.js';
import { getAccountSession } from '../accountSessions.js';
import { readJsonBody } from '../readJsonBody.js';
import { projectAccess, readProjectContext } from '../projectAccess.js';
import { isBoardId } from './mysqlBoardRepository.js';
import { BoardPersistenceError } from './errors.js';
import { boardAccessMode } from './boardAccessMode.js';
import { TRIGGER_MODULE } from './triggerState.js';
const rows = async (db, sql, args=[]) => (await db.execute(sql,args))[0];
const one = async (...args) => (await rows(...args))[0];
const fail=(status,code,message)=>{throw new BoardPersistenceError(code,message,status);};
const normalizeEmail=e=>String(e??'').trim().toLowerCase();
const TEAM_ACCESS='團隊成員皆可存取';
const scopeOf=b=>({kind:b.project_id?'project':b.direct_team_id?'team':'personal',teamId:b.direct_team_id??null,projectId:b.project_id??null});
function validateTarget(input) {
  const id=v=>typeof v==='string'&&v.length>0&&v.length<=36;
  if(input?.kind==='personal'&&input.teamId==null&&input.projectId==null)return {kind:'personal',teamId:null,projectId:null};
  if(input?.kind==='project'&&id(input.teamId)&&id(input.projectId))return {kind:'project',teamId:input.teamId,projectId:input.projectId};
  fail(400,'INVALID_BOARD_TARGET','請選擇未分類白板或指定專案。');
}
async function teamContext(db,id,userId) {
  return one(db,`SELECT t.id AS teamId,t.name AS teamName,t.owner_user_id AS ownerId,m.role AS teamRole,'Public' AS projectVisibility
    FROM teams t LEFT JOIN team_members m ON m.team_id=t.id AND m.user_id=? WHERE t.id=?`,[userId,id]);
}
async function contextFor(db,target,userId) {
  return target.kind==='project'?readProjectContext(db,target.projectId,userId):target.kind==='team'?teamContext(db,target.teamId,userId):null;
}
function fingerprint(value){return createHash('sha256').update(JSON.stringify(value)).digest('hex');}

/** All writes modify only the scope columns and revision of the existing board.
 * The preview is not authority: the same locked validation runs again on commit. */
export async function changeBoardOwnership({repository,acl,session,boardId,input,commit=false,checkSession,journal,accessModeStorage=boardAccessMode}) {
  if(!session?.id||!session.email||!isBoardId(boardId))fail(403,'BOARD_FORBIDDEN','無法管理此白板。');
  const target=validateTarget(input);
  return repository.transaction(async db=>{
    const board=await repository.lockBoard(db,boardId);
    if(!board)fail(404,'BOARD_NOT_FOUND','找不到白板。');
    const source=scopeOf(board);
    // Lock project routing rows and both team rows before reading memberships or grants.
    // Existing project/team writers acquire their own scope locks; deadlocks roll back.
    const projectRows=new Map();
    for(const id of [...new Set([source.projectId,target.projectId].filter(Boolean))].sort()){
      const p=await one(db,'SELECT id,team_id FROM projects WHERE id=? FOR UPDATE',[id]);
      if(!p)fail(409,'BOARD_SCOPE_CHANGED','專案歸屬已變更，請重新整理。');
      projectRows.set(id,p);
    }
    const sourceTeam=source.teamId??projectRows.get(source.projectId)?.team_id??null;
    if(target.projectId&&projectRows.get(target.projectId)?.team_id!==target.teamId)fail(400,'INVALID_BOARD_TARGET','專案不屬於所選團隊。');
    for(const id of [...new Set([sourceTeam,target.teamId].filter(Boolean))].sort()){
      if(!await one(db,'SELECT id FROM teams WHERE id=? FOR UPDATE',[id]))fail(404,'BOARD_SCOPE_NOT_FOUND','找不到團隊。');
    }
    const fresh=checkSession?await checkSession(db):session;
    if(!fresh||fresh.id!==session.id||normalizeEmail(fresh.email)!==normalizeEmail(session.email))fail(401,'SESSION_CHANGED','登入身分已變更。');
    if(!await acl.authorizeBoard(db,{userId:session.id,email:fresh.email,boardId,action:'board:manage'}))fail(403,'BOARD_FORBIDDEN','沒有來源白板管理權限。');
    // A board-specific external editor may edit the content but cannot relocate organizational assets.
    if(sourceTeam){const c=await contextFor(db,{...source,teamId:sourceTeam},session.id);if(!projectAccess(c,session.id).teamMember)fail(403,'BOARD_MOVE_FORBIDDEN','外部協作者不能移動組織白板。');}
    const destination=await contextFor(db,target,session.id);
    const destAccess=projectAccess(destination,session.id);
    if(target.kind!=='personal'&&(!destAccess.teamMember||!destAccess.canCreateBoard))fail(403,'BOARD_TARGET_FORBIDDEN','沒有目標團隊或專案的白板建立權限。');
    if(source.kind===target.kind&&(source.projectId===target.projectId)&&(source.teamId=== (target.kind==='team'?target.teamId:null)))fail(400,'BOARD_SAME_SCOPE','白板已位於此位置。');
    const settings=await one(db,accessModeStorage.select(true),[boardId]);
    const mode=settings?.access_mode??TEAM_ACCESS;
    // A move clears the trigger. Return only its type, never credentials or delivery history.
    const trigger=await one(db,"SELECT data_json->>'$.type' AS type FROM board_modules WHERE board_id=? AND module_type=? FOR UPDATE",[boardId,TRIGGER_MODULE]);
    const automation=['scheduleTrigger','webhookTrigger'].includes(trigger?.type)?trigger.type:null;
    const rules=await rows(db,`SELECT r.user_id AS userId,u.email,r.is_allowed,r.role_override AS permission FROM board_member_rules r JOIN user_accounts u ON u.id=r.user_id WHERE r.board_id=? ORDER BY r.user_id FOR UPDATE`,[boardId]);
    const allowed=rules.filter(r=>Number(r.is_allowed)===1),overrides=rules.filter(r=>r.permission);
    const accepted=await rows(db,`SELECT m.source_invitation_id AS id,m.user_id AS userId,u.email,m.role AS permission,'已接受' AS status,m.updated_at AS changedAt
      FROM board_members m JOIN user_accounts u ON u.id=m.user_id WHERE m.board_id=? AND m.revoked_at IS NULL ORDER BY m.user_id FOR UPDATE`,[boardId]);
    const pending=await rows(db,`SELECT i.id,i.invited_user_id AS userId,u.email,i.email_snapshot AS emailSnapshot,i.role AS permission,i.status,i.expires_at FROM board_invitations i JOIN user_accounts u ON u.id=i.invited_user_id WHERE i.board_id=? AND i.status='待接受' AND (i.expires_at IS NULL OR i.expires_at>CURRENT_TIMESTAMP(3)) ORDER BY i.id FOR UPDATE`,[boardId]);
    const grants=[...accepted,...pending];
    const conflicts=[]; const contextRecords=[];
    const ruleByMember=new Map(rules.map(rule=>[rule.userId,rule]));
    const grantsByMember=Map.groupBy(grants,grant=>grant.userId);
    const ids=[...new Set([...ruleByMember.keys(),...grantsByMember.keys()])].sort();
    for(const uid of ids){
      const rule=ruleByMember.get(uid),shares=grantsByMember.get(uid)??[];
      const email=normalizeEmail((rule??shares[0]).email);
      const conflict=(code,reason)=>conflicts.push({email,code,reason});
      if(!uid||!email){conflict('MEMBER_UNKNOWN','無法確認現有授權會員。');continue;}
      const ctx=await contextFor(db,target,uid), access=projectAccess(ctx,uid);
      contextRecords.push({email,uid,ctx:ctx?{ownerId:ctx.ownerId,teamRole:ctx.teamRole,projectRole:ctx.projectRole,projectOwnerId:ctx.projectOwnerId,projectVisibility:ctx.projectVisibility,projectMemberSource:ctx.projectMemberSource}:null});
      // Removal is a denial, not a grant requiring membership at the destination.
      // Keep the row (and fingerprint it) so a later project rejoin cannot undo it.
      if(rule?.permission==='blocked'&&Number(rule.is_allowed)===0){
        if(shares.length)conflict('BLOCKED_SHARE','已移除的成員仍有其他分享或邀請。');
        if(ctx?.ownerId===uid)
          conflict('BLOCKED_OWNER','已移除的成員在新位置有管理權限。');
        continue;
      }
      if(rule&&!access.canView)conflict('MEMBER_ACCESS','這位成員的白板權限不適用於新位置。');
      for(const grant of shares){
        if(access.excluded)conflict('MEMBER_REMOVED','此成員已從目標專案移除，請先確認分享權限。');
        if(grant.status==='待接受'&&normalizeEmail(grant.emailSnapshot)!==email)conflict('EMAIL_CHANGED','待接受邀請的 Email 已變更，請先處理。');
        if(sourceTeam && projectAccess(await contextFor(db,{...source,teamId:sourceTeam},uid),uid).teamMember && !access.teamMember)conflict('OLD_INVITE','移動後之前的邀請可能重新生效。');
        if(access.teamMember)conflict('NEW_TEAM_MEMBER','這位受邀者已加入新團隊。');
        else if(access.canView&&mode===TEAM_ACCESS&&((grant.permission==='編輯者')!==access.canManage))conflict('ROLE_MISMATCH','這位成員的白板角色和新專案的角色不同。');
      }
    }
    const targetScope={...target,teamName:destination?.teamName,projectName:target.kind==='project'?destination?.name:null};
    const review={source:{...source,teamId:sourceTeam},target:targetScope,conflicts,restricted:mode!==TEAM_ACCESS,automation,
      retained:{allowed:allowed.length,overrides:overrides.length,invites:grants.length},
      notice:'白板內容和個別分享設定會保留。移動後，可以開啟白板的成員可能會改變。'};
    const token=fingerprint({boardId,actorId:session.id,source,sourceTeam,target,mode,automation,allowed,overrides,grants,contextRecords,destination: destination?{ownerId:destination.ownerId,teamRole:destination.teamRole,projectOwnerId:destination.projectOwnerId,projectVisibility:destination.projectVisibility,projectRole:destination.projectRole}:null,conflicts});
    if(!commit)return {...review,token,canMove:conflicts.length===0};
    if(conflicts.length)fail(409,'BOARD_MOVE_CONFLICT','既有分享權限不符合目標位置；請先處理衝突後重新預覽。');
    if(input.token!==token)fail(409,'BOARD_MOVE_PREVIEW_STALE','歸屬或分享設定已變更，請重新預覽。');
    await checkBoardName(db,target.projectId,session.id,board.name,board.id);
    const before=await journal?.capture(db,'board',boardId);
    const result=await rows(db,'UPDATE boards SET owner_user_id=?,direct_team_id=?,project_id=?,revision=revision+1 WHERE id=? AND deleted_at IS NULL',[target.kind==='personal'?session.id:null,target.kind==='team'?target.teamId:null,target.projectId,boardId]);
    if(result.affectedRows!==1)fail(409,'BOARD_SCOPE_CHANGED','白板已變更，請重新整理。');
    await repository.revokeAutomation?.(db, boardId);
    await journal?.append(db,{actor:session,action:'board.ownership.changed',type:'board',id:boardId,before});
    return {ok:true,id:boardId,...review};
  }, { nameWrite: commit });
}
export async function handleBoardOwnershipRequest({req,res,pathname,pool,repository,acl,allowedOrigins,rooms,journal}){
  const match=pathname.match(/^\/api\/boards\/([^/]+)\/ownership(\/preview)?$/);
  if(!match)return false;
  const send=(status,value)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(value));return true;};
  try{
    if(req.method!==(match[2]?'POST':'PATCH'))return send(405,{error:'Method not allowed'});
    if(rejectUntrustedOrigin(req,res,allowedOrigins))return true;
    const session=await getAccountSession(pool,req);
    if(!session)return send(401,{error:'請先登入。'});
    const input=await readJsonBody(req,16384);
    if(input.expectedAccountId!==session.id)return send(409,{error:'登入身分已變更。'});
    const boardId=decodeURIComponent(match[1]);
    const result=await changeBoardOwnership({repository,acl,session,boardId,input,commit:!match[2],checkSession:db=>getAccountSession(db,req),journal});
    // Do not call closeBoard: it permanently tombstones this ID in the room registry.
    if(!match[2])try{await rooms?.recheckBoardAccess?.(boardId);}catch{/* committed; outbox retries */}
    return send(200,result);
  }catch(error){return send(error.status??500,{error:error.status?error.message:'白板歸屬操作失敗，請重新整理後再試。',code:error.code});}
}
