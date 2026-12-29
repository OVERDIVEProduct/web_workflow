export const isTeamManager = role=>['擁有者','管理員','owner','admin'].includes(role);
export const isEditor = role=>['編輯者','editor','成員','member'].includes(role);

export function projectAccess(context,actorId) {
  if(!context||!actorId)return {canView:false,canManage:false,canCreateBoard:false,canDelete:false,projectOwner:false};
  const teamOwner=context.ownerId===actorId;
  const teamMember=teamOwner||Boolean(context.teamRole);
  const projectOwner=teamMember&&context.projectOwnerId===actorId;
  const applies=context.projectMemberSource==='external'||(context.projectMemberSource==='team'&&teamMember);
  const explicit=applies&&['編輯者','檢視者'].includes(context.projectRole);
  // Deleting the override restores inheritance. Removal must survive later team changes.
  const excluded=!teamOwner&&!projectOwner&&applies&&context.projectRole==='blocked';
  const inherits=teamMember&&context.projectVisibility==='Public'&&!excluded&&!explicit;
  const canDelete=teamOwner||projectOwner;
  const canManage=canDelete||(explicit&&isEditor(context.projectRole))||
    (inherits&&(isTeamManager(context.teamRole)||isEditor(context.teamRole)));
  const canView=canManage||explicit||inherits;
  const inheritsOwner=teamOwner&&!context.projectOwnerId;
  const accessRole=projectOwner||inheritsOwner?'擁有者':canManage?'編輯者':canView?'檢視者':null;
  return {canView,canManage,canCreateBoard:canManage,canDelete,teamMember,projectOwner,explicit,excluded,accessRole};
}
export async function readProjectContext(db,id,actorId,{lock=false}={}) {
 const [rows]=await db.execute(`SELECT p.id,p.team_id AS teamId,p.name,p.description,p.priority,p.created_at AS createdAt,p.visibility AS projectVisibility,p.owner_user_id AS projectOwnerId,t.name AS teamName,t.owner_user_id AS ownerId,tm.role AS teamRole,pm.role AS projectRole,pm.source AS projectMemberSource,u.email AS ownerEmail
 FROM projects p JOIN teams t ON t.id=p.team_id LEFT JOIN team_members tm ON tm.team_id=p.team_id AND tm.user_id=? LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=? LEFT JOIN user_accounts u ON u.id=p.owner_user_id WHERE p.id=?${lock?' FOR UPDATE':''}`,[actorId,actorId,id]);
 return rows[0]??null;
}
