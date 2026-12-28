import { checkName, prepareNameWrite } from './resourceNames.js';
import {randomUUID} from 'node:crypto';
import {projectAccess,readProjectContext,isTeamManager,isEditor} from './projectAccess.js';
import {normalizeTeamEmail} from './teamRepository.js';
import {membershipVersionSql} from './teamMembership.js';
const rows=async(db,sql,args=[]) => (await db.execute(sql,args))[0];
const one=async(db,sql,args=[]) => (await rows(db,sql,args))[0];
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const roles=new Set(['編輯者','檢視者']);
function values(input) {
 const {name,description='',privacy='Public',priority=null,teamId,ownerEmail}=input;
 if(typeof name!=='string'||!name.trim()||[...name.trim()].length>80||typeof description!=='string'||[...description].length>400||!['Public','Private'].includes(privacy)||![null,'high','medium','low'].includes(priority)||typeof teamId!=='string'||!teamId||teamId.length>36|| (ownerEmail!=null&&typeof ownerEmail!=='string'))fail(400,'專案資料格式錯誤。');
 return {name:name.trim(),description:description.trim(),privacy,priority,teamId,ownerEmail:normalizeTeamEmail(ownerEmail)};
}
export function createProjectRepository(pool,{journal}={}) {
 const capture=(db,id,affected)=>journal?.capture(db,'project',id,affected);
 const record=(db,actor,id,action,before,detail)=>journal?.append(db,{actor,action,type:'project',id,before,detail});
 async function tx(work, prepare){const db=await pool.getConnection();try{await prepare?.(db); await db.beginTransaction();const result=await work(db);await db.commit();return result;}catch(e){await db.rollback();throw e;}finally{db.release();}}
 async function lockTeams(db,ids){for(const id of [...new Set(ids)].sort()){if(!await one(db,'SELECT id FROM teams WHERE id=? FOR UPDATE',[id]))fail(404,'找不到團隊。');}}
 async function teamWrite(db,id,actor){const row=await one(db,'SELECT t.owner_user_id AS ownerId, m.role FROM teams t LEFT JOIN team_members m ON m.team_id=t.id AND m.user_id=? WHERE t.id=?',[actor.id,id]);if(!row||!(row.ownerId===actor.id||isTeamManager(row.role)||isEditor(row.role)))fail(403,'沒有建立或移動專案的團隊權限。');return row;}
 async function resolveOwner(db,teamId,email){if(!email)return null;const found=await rows(db,'SELECT u.id FROM team_members m JOIN user_accounts u ON u.id=m.user_id WHERE m.team_id=? AND LOWER(u.email)=?',[teamId,email]);if(found.length!==1)fail(400,'專案擁有者必須是所屬團隊成員。');return found[0].id;}
 async function context(db,id,actor,manage=false,lock=false){const p=await readProjectContext(db,id,actor.id,{lock});const access=projectAccess(p,actor.id);if(!access.canView)fail(404,'找不到專案或沒有權限。');if(manage&&!access.canManage)fail(403,'沒有專案管理權限。');return {...p,...access};}
 async function mutateContext(db,id,actor,extraTeam){const route=await one(db,'SELECT team_id FROM projects WHERE id=?',[id]);if(!route)fail(404,'找不到專案或沒有權限。');await lockTeams(db,[route.team_id,...(extraTeam?[extraTeam]:[])]);const p=await context(db,id,actor,true,true);if(p.teamId!==route.team_id)fail(409,'專案歸屬已變更，請重新整理。');return p;}
 async function grants(db,p,lock=false) {
  const records=await rows(db,`SELECT u.email,pm.user_id AS userId,pm.role,pm.source,
    CASE WHEN pm.source='team' THEN ${membershipVersionSql} END AS membershipVersion
    FROM project_members pm JOIN user_accounts u ON u.id=pm.user_id
    LEFT JOIN team_members m ON m.team_id=? AND m.user_id=pm.user_id
    WHERE pm.project_id=? ${lock?'FOR UPDATE':"AND (pm.source='external' OR m.user_id IS NOT NULL) ORDER BY u.email"}`,[p.teamId,p.id]);
  return records;
 }
 async function shape(db,p) {
  const members=p.canManage&&p.teamMember?await grants(db,p):[];
  const teamGrants=members.filter(m=>m.source==='team');
  return {
   id:p.id,teamId:p.teamId,teamName:p.teamName,name:p.name,description:p.description??'',
   priority:p.priority,privacy:p.projectVisibility,createdAt:new Date(p.createdAt).getTime(),
   ownerEmail:p.ownerEmail??undefined,ownerUserId:p.projectOwnerId,canManage:p.canManage,canDelete:p.canDelete,
   canManageMembers:p.canManage&&p.teamMember,canCreateBoard:p.canCreateBoard,accessRole:p.accessRole,
   memberGrants:members,
   authorizedMemberEmails:teamGrants.map(m=>m.email),
   authorizedMemberRoles:Object.fromEntries(teamGrants.map(m=>[m.email,m.role])),
   externalMembers:members.filter(m=>m.source==='external').map(({email,role})=>({email,role})),
  };
 }
 async function list(actor){const candidates=await rows(pool,`SELECT DISTINCT p.id FROM projects p JOIN teams t ON t.id=p.team_id LEFT JOIN team_members tm ON tm.team_id=p.team_id AND tm.user_id=? LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=? WHERE t.owner_user_id=? OR tm.user_id IS NOT NULL OR pm.user_id IS NOT NULL`,[actor.id,actor.id,actor.id]);const result=[];for(const row of candidates){const p=await readProjectContext(pool,row.id,actor.id);const access=projectAccess(p,actor.id);if(access.canView)result.push(await shape(pool,{...p,...access}));}return result;}
 async function get(actor,id){return shape(pool,await context(pool,id,actor));}
 async function create(actor,input) {
  const v=values(input);
  return tx(async db=>{
   await lockTeams(db,[v.teamId]);
   const team=await teamWrite(db,v.teamId,actor);
   let owner=await resolveOwner(db,v.teamId,v.ownerEmail);
   if(!owner&&v.privacy==='Private'&&team.ownerId!==actor.id)owner=actor.id;
   const id=randomUUID();
   await checkName(db,'project',v.teamId,v.name);
   await db.execute('INSERT INTO projects(id,team_id,name,description,priority,owner_user_id,visibility) VALUES (?,?,?,?,?,?,?)',[id,v.teamId,v.name,v.description,v.priority,owner,v.privacy]);
   await record(db,actor,id,'project.created',null);
   return {id};
  },prepareNameWrite);
 }
 async function update(actor,id,input) {
  const v=values(input);
  return tx(async db=>{
   const p=await mutateContext(db,id,actor,v.teamId);
   if(input.privacy===undefined)v.privacy=p.projectVisibility;
   // An editor must not acquire deletion rights by changing ownership or scope.
   if(!p.canDelete && (p.teamId!==v.teamId || p.projectVisibility!==v.privacy ||
      (input.ownerEmail!=null && v.ownerEmail!==normalizeTeamEmail(p.ownerEmail)))){
    fail(403,p.teamMember?'沒有專案管理權限。':'外部成員不可變更專案擁有者或隱私設定。');
   }
   if(p.teamId!==v.teamId){
    await teamWrite(db,p.teamId,actor);
    await teamWrite(db,v.teamId,actor);
    if(await one(db,'SELECT id FROM boards WHERE project_id=? LIMIT 1 FOR UPDATE',[id])||await one(db,'SELECT user_id FROM project_members WHERE project_id=? LIMIT 1',[id]))fail(409,'專案仍有白板或指定成員，不可跨團隊移動；請先處理歸屬。');
   }
   // Omit ownerEmail to keep the assignment, or send '' to inherit team ownership.
   const changeOwner=p.canDelete && (p.teamId!==v.teamId || input.ownerEmail!=null);
   const owner=changeOwner?await resolveOwner(db,v.teamId,v.ownerEmail):p.projectOwnerId;
   await checkName(db,'project',v.teamId,v.name,id);
   const before=await capture(db,id,p.projectVisibility!==v.privacy||p.projectOwnerId!==owner?'scope':undefined);
   await db.execute('UPDATE projects SET team_id=?,name=?,description=?,priority=?,owner_user_id=?,visibility=? WHERE id=?',[v.teamId,v.name,v.description,v.priority,owner,v.privacy,id]);
   await record(db,actor,id,'project.updated',before,{metadataChanged:true});
   return {ok:true};
  },prepareNameWrite);
 }
 async function remove(actor,id){return tx(async db=>{
  const p=await mutateContext(db,id,actor);
  if(!p.canDelete)fail(403,'沒有專案管理權限。');
  if(await one(db,'SELECT id FROM boards WHERE project_id=? AND deleted_at IS NULL LIMIT 1 FOR UPDATE',[id]))fail(409,'專案仍有未刪除白板，不可刪除。');
  const deletedBoards=await rows(db,'SELECT id FROM boards WHERE project_id=? AND deleted_at IS NOT NULL ORDER BY id FOR UPDATE',[id]);
  const before=await capture(db,id);
  for(const {id:boardId} of deletedBoards){
   // workflows and comments restrict board deletion; remove replies before roots because comments self-reference roots.
   await db.execute('DELETE FROM workflows WHERE board_id=?',[boardId]);
   await db.execute('DELETE FROM comments WHERE board_id=? AND comment_id<>thread_id',[boardId]);
   await db.execute('DELETE FROM comments WHERE board_id=? AND comment_id=thread_id',[boardId]);
   await db.execute('DELETE FROM boards WHERE id=? AND project_id=? AND deleted_at IS NOT NULL',[boardId,id]);
  }
  await db.execute('DELETE FROM projects WHERE id=?',[id]);
  await record(db,actor,id,'project.deleted',before);
  return {ok:true};
 });}
 async function members(actor,id) {
  const p=await context(pool,id,actor,true);
  if(!p.teamMember)fail(403,'外部協作者不能管理專案成員。');
  return grants(pool,p);
 }
 function conflict() {
  throw Object.assign(Error('此成員的權限已變更，請確認最新資料後再儲存。'),{status:409,code:'PROJECT_MEMBER_CONFLICT'});
 }
 async function resolveAddition(db,teamId,change) {
  const email=normalizeTeamEmail(change.email);
  if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!roles.has(change.role))fail(400,'專案成員格式錯誤。');
  const accounts=await rows(db,'SELECT id FROM user_accounts WHERE LOWER(email)=?',[email]);
  if(!accounts.length)throw Object.assign(Error('此 Email 尚未註冊，請對方先完成註冊。'),{status:400,code:'PROJECT_MEMBER_UNREGISTERED'});
  if(accounts.length!==1)fail(400,'無法確認會員身分，請確認 Email 是否正確。');
  // Lock the resolved account by primary key. A locking LOWER(email) scan
  // would also lock unrelated accounts. Only the server assigns the source.
  const account=await one(db,`SELECT u.id,m.user_id AS teamUserId,${membershipVersionSql} AS membershipVersion
    FROM user_accounts u LEFT JOIN team_members m ON m.team_id=? AND m.user_id=u.id
    WHERE u.id=? AND LOWER(u.email)=? FOR UPDATE`,[teamId,accounts[0].id,email]);
  if(!account||account.teamUserId!==change.userId||account.membershipVersion!==change.membershipVersion)conflict();
  return {userId:account.id,source:account.teamUserId?'team':'external'};
 }
 async function patchMembers(actor,id,input) {
  const {teamId,changes}=input;
  // A single save can replace all 200 grants with 200 different grants.
  if(!Array.isArray(changes)||changes.length>400||typeof teamId!=='string'||'members' in input)fail(400,'成員清單無效。');
  return tx(async db=>{
   const p=await mutateContext(db,id,actor);
   if(!p.teamMember)fail(403,'外部編輯者不能修改專案授權。');
   if(teamId!==p.teamId)conflict();
   if(!changes.length)return {ok:true};
   const current=new Map((await grants(db,p,true)).map(grant=>[grant.userId,grant]));
   const seen=new Set(),writes=[];
   let count=current.size;
   for(const change of changes) {
    if(!change||typeof change!=='object'||(change.role!==null&&!roles.has(change.role)))fail(400,'專案成員格式錯誤。');
    const {role,expected}=change;
    const addition=expected===null?await resolveAddition(db,p.teamId,change):null;
    const userId=addition?.userId??change.userId;
    if(typeof userId!=='string'||!userId||userId.length>36)fail(400,'專案成員格式錯誤。');
    if(seen.has(userId))fail(400,'專案成員重複。');
    seen.add(userId);
    const grant=current.get(userId);
    if(addition) {
     if(grant)conflict();
     count++;
    } else {
     if(!roles.has(expected?.role)||!['team','external'].includes(expected.source))fail(400,'專案成員格式錯誤。');
     if(!grant||grant.role!==expected.role||grant.source!==expected.source||
        grant.membershipVersion!==expected.membershipVersion||(grant.source==='team'&&grant.membershipVersion===null))conflict();
     if(grant.role===role)continue;
     if(role===null)count--;
    }
    writes.push({userId,role,addition});
   }
   if(count>200)throw Object.assign(Error('成員清單無效（最多 200 筆）。'),{status:400,code:'PROJECT_MEMBER_LIMIT'});
   if(!writes.length)return {ok:true};
   const before=await capture(db,id,writes.map(w=>w.userId));
   for(const {userId,role,addition} of writes) {
    if(addition)await db.execute('INSERT INTO project_members(project_id,user_id,role,source) VALUES (?,?,?,?)',[id,userId,role,addition.source]);
    else if(role===null)await db.execute('DELETE FROM project_members WHERE project_id=? AND user_id=?',[id,userId]);
    else await db.execute('UPDATE project_members SET role=? WHERE project_id=? AND user_id=?',[role,id,userId]);
   }
   await record(db,actor,id,'project.members.changed',before);
   return {ok:true};
  // The routing read precedes the team lock. Re-read membership history and
  // journal snapshots after a concurrent writer has committed and released it.
  },db=>db.execute('SET TRANSACTION ISOLATION LEVEL READ COMMITTED'));
 }
 return {list,get,create,update,remove,members,patchMembers};
}
