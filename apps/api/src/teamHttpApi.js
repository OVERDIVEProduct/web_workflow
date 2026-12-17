import { getAccountSession } from './accountSessions.js';
import { readJsonBody } from './readJsonBody.js';
import { allowsLocalUnverifiedInvitation } from './boardModules/memberAccessPolicy.js';
import { createTeamRepository } from './teamRepository.js';
const reply=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(body));return true;};
// This exception never changes account verification evidence, and is not available through a public tunnel.
export function allowsUnverifiedTeamInvitation(env,req) {
  return allowsLocalUnverifiedInvitation(env, req, 'OVERDRIVE_UNVERIFIED_TEAM_INVITE_DEV');
}
export async function handleTeamRequest({req,res,pool,pathname,allowedOrigins,journal,repository=createTeamRepository(pool,{allowUnverifiedInvitation:allowsUnverifiedTeamInvitation(process.env,req),journal})}) {
  const team=pathname.match(/^\/api\/teams(?:\/([^/]+)(?:\/(members|invitations)(?:\/([^/]+))?)?)?$/);
  const inbox=pathname.match(/^\/api\/team-invitations(?:\/([^/]+)\/(accept|reject))?$/);
  if(!team&&!inbox)return false;
  try {
    const actor=await getAccountSession(pool,req);
    if(!actor)return reply(res,401,{error:'請先登入。'});
    const method=req.method;
    let body={};
    if(method!=='GET') {
      if(!allowedOrigins.has(req.headers.origin))return reply(res,403,{error:'來源未授權。'});
      body=await readJsonBody(req,32768);
      if(!body||typeof body!=='object'||Array.isArray(body))return reply(res,400,{error:'資料格式錯誤。'});
      if(body.expectedAccountId!==actor.id)return reply(res,409,{error:'會員工作階段已變更，請重新整理。'});
    }
    if(inbox) {
      if(!inbox[1]&&method==='GET')return reply(res,200,{accountId:actor.id,invitations:await repository.inbox(actor)});
      if(inbox[1]&&method==='POST')return reply(res,200,await repository.respond(actor,decodeURIComponent(inbox[1]),inbox[2]==='accept'));
    } else {
      const id=team[1]&&decodeURIComponent(team[1]),kind=team[2],sub=team[3]&&decodeURIComponent(team[3]);
      if(!id&&method==='GET')return reply(res,200,{accountId:actor.id,teams:await repository.list(actor)});
      if(!id&&method==='POST')return reply(res,201,await repository.create(actor,body));
      if(id&&!kind&&method==='GET'){const t=(await repository.list(actor)).find(t=>t.id===id);return t?reply(res,200,{accountId:actor.id,team:t}):reply(res,404,{error:'找不到團隊或沒有權限。'});}
      if(id&&!kind&&method==='PATCH')return reply(res,200,await repository.update(actor,id,body));
      if(id&&!kind&&method==='DELETE')return reply(res,200,await repository.remove(actor,id));
      if(kind==='members'&&!sub&&method==='GET'){const t=(await repository.list(actor)).find(t=>t.id===id);return t?reply(res,200,{accountId:actor.id,members:t.members}):reply(res,404,{error:'找不到團隊或沒有權限。'});}
      if(kind==='members'&&sub&&['PATCH','DELETE'].includes(method))return reply(res,200,await repository.memberChange(actor,id,sub,body.role,method==='DELETE'));
      if(kind==='invitations'&&!sub&&method==='GET')return reply(res,200,{accountId:actor.id,invitations:await repository.invitations(actor,id)});
      if(kind==='invitations'&&!sub&&method==='POST')return reply(res,201,await repository.sendInvite(actor,id,body));
      if(kind==='invitations'&&sub&&method==='DELETE')return reply(res,200,await repository.revoke(actor,id,sub));
    }
    return reply(res,405,{error:'Method not allowed'});
  } catch(error) {
    const status=Number.isInteger(error.status)?error.status:error.code==='ER_DUP_ENTRY'||error.code==='ER_ROW_IS_REFERENCED_2'?409:error instanceof URIError?400:500;
    return reply(res,status,{error:error.status?error.message:status===409?'資料衝突，請重新整理後再試。':status===400?'路徑格式錯誤。':'團隊服務暫時無法使用。'});
  }
}
