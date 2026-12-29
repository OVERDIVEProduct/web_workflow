import { getAccountSession } from './accountSessions.js';
import { readJsonBody } from './readJsonBody.js';
import { createTeamRepository } from './teamRepository.js';
import { checkInvitationRegistration } from './invitationEmailRegistration.js';
import { protectMutationOrigin } from './security/requestOrigin.js';
const reply=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(body));return true;};
export async function handleTeamRequest({req,res,pool,pathname,allowedOrigins,journal,repository=createTeamRepository(pool,{journal})}) {
  const team=pathname.match(/^\/api\/teams(?:\/([^/]+)(?:\/(members|invitations|email-registration)(?:\/([^/]+))?)?)?$/);
  const inbox=pathname.match(/^\/api\/team-invitations(?:\/([^/]+)\/(accept|reject))?$/);
  if(!team&&!inbox)return false;
  if(protectMutationOrigin(req,res,pathname,allowedOrigins))return true;
  try {
    const actor=await getAccountSession(pool,req);
    if(!actor)return reply(res,401,{error:'請先登入。'});
    const method=req.method;
    let body={};
    if(method!=='GET') {
      body=await readJsonBody(req,32768);
      if(!body||typeof body!=='object'||Array.isArray(body))return reply(res,400,{error:'資料格式錯誤。'});
      if(body.expectedAccountId!==actor.id)return reply(res,409,{code:'TEAM_SESSION_CHANGED',error:'會員工作階段已變更，請重新整理。'});
    }
    if(inbox) {
      if(!inbox[1]&&method==='GET')return reply(res,200,{accountId:actor.id,invitations:await repository.inbox(actor)});
      if(inbox[1]&&method==='POST')return reply(res,200,await repository.respond(actor,decodeURIComponent(inbox[1]),inbox[2]==='accept',body.expectedRole,body.expectedJoinImpact));
    } else {
      const id=team[1]&&decodeURIComponent(team[1]),kind=team[2],sub=team[3]&&decodeURIComponent(team[3]);
      if(kind==='email-registration'&&!sub&&method==='POST'){
        return reply(res,200,await checkInvitationRegistration({pool,req,actor,body,repository,id}));
      }
      if(!id&&method==='GET')return reply(res,200,{accountId:actor.id,teams:await repository.list(actor)});
      if(!id&&method==='POST')return reply(res,201,await repository.create(actor,body));
      if(id&&!kind&&method==='GET'){const t=(await repository.list(actor)).find(t=>t.id===id);return t?reply(res,200,{accountId:actor.id,team:t}):reply(res,404,{error:'找不到團隊或沒有權限。'});}
      if(id&&!kind&&method==='PATCH')return reply(res,200,await repository.update(actor,id,body));
      if(id&&!kind&&method==='DELETE')return reply(res,200,await repository.remove(actor,id));
      if(kind==='members'&&!sub&&method==='GET'){const t=(await repository.list(actor)).find(t=>t.id===id);return t?reply(res,200,{accountId:actor.id,members:t.members}):reply(res,404,{error:'找不到團隊或沒有權限。'});}
      if(kind==='members'&&sub&&['PATCH','DELETE'].includes(method))return reply(res,200,await repository.memberChange(actor,id,sub,body.role,method==='DELETE'));
      if(kind==='invitations'&&!sub&&method==='GET')return reply(res,200,{accountId:actor.id,invitations:await repository.invitations(actor,id)});
      if(kind==='invitations'&&!sub&&method==='POST')return reply(res,201,await repository.sendInvite(actor,id,body));
      if(kind==='invitations'&&sub&&method==='PATCH')return reply(res,200,await repository.editInvitationRole(actor,id,sub,body));
      if(kind==='invitations'&&sub&&method==='DELETE')return reply(res,200,await repository.revoke(actor,id,sub));
    }
    return reply(res,405,{error:'Method not allowed'});
  } catch(error) {
    const status=Number.isInteger(error.status)?error.status:error.code==='ER_DUP_ENTRY'||error.code==='ER_ROW_IS_REFERENCED_2'?409:error instanceof URIError?400:500;
    return reply(res,status,{code:error.code==='DUPLICATE_RESOURCE_NAME'?error.code:undefined,error:error.status?error.message:status===409?'資料衝突，請重新整理後再試。':status===400?'路徑格式錯誤。':'團隊服務暫時無法使用。'});
  }
}
