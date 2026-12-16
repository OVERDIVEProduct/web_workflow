import {readProjectContext,projectAccess} from './projectAccess.js';
// Compatibility endpoint: no private project or team roster leak to outsiders.
export async function handleTeamProjectAccessRequest({req,res,pool,session,pathname}) {
 const match=pathname.match(/^\/api\/projects\/([^/]+)\/access-context$/);if(!match)return false;
 const send=(status,body)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(body));return true;};
 if(!session?.id)return send(401,{error:'請先登入。'});if(req.method!=='GET')return send(405,{error:'目前僅提供專案權限資料查詢。'});
 let projectId;try{projectId=decodeURIComponent(match[1]);}catch{return send(400,{error:'路徑格式錯誤。'});}
 const p=await readProjectContext(pool,projectId,session.id), access=projectAccess(p,session.id);
 if(!access.canView)return send(404,{error:'找不到專案或沒有存取權限。'});
 const [members]=access.teamMember?await pool.execute('SELECT LOWER(u.email) AS email,m.role FROM team_members m JOIN user_accounts u ON u.id=m.user_id WHERE m.team_id=? ORDER BY u.email',[p.teamId]):[[]];
 return send(200,{projectId:p.id,teamId:p.teamId,projectName:p.name,ownerId:p.projectOwnerId,ownerEmail:p.ownerEmail,teamRole:p.teamRole,isOwner:access.projectOwner,isManager:access.canManage,canCreateBoard:access.canCreateBoard,members});
}
