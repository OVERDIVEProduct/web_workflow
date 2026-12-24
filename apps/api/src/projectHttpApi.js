import {getAccountSession} from './accountSessions.js';
import {readJsonBody} from './readJsonBody.js';
import {createProjectRepository} from './projectRepository.js';
import {protectMutationOrigin} from './security/requestOrigin.js';
const reply=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(body));return true;};
export async function handleProjectRequest({req,res,pool,pathname,allowedOrigins,journal,repository=createProjectRepository(pool,{journal})}) {
 const match=pathname.match(/^\/api\/projects(?:\/([^/]+)(?:\/(members))?)?$/);if(!match)return false;
 if(protectMutationOrigin(req,res,pathname,allowedOrigins))return true;
 try{const actor=await getAccountSession(pool,req);if(!actor)return reply(res,401,{error:'請先登入。'});const method=req.method,id=match[1]&&decodeURIComponent(match[1]),kind=match[2];let body={};
 if(method!=='GET'){body=await readJsonBody(req,65536);if(!body||typeof body!=='object'||Array.isArray(body))return reply(res,400,{error:'資料格式錯誤。'});if(body.expectedAccountId!==actor.id)return reply(res,409,{error:'會員工作階段已變更。'});}
 if(!id&&method==='GET')return reply(res,200,{accountId:actor.id,projects:await repository.list(actor)});
 if(!id&&method==='POST')return reply(res,201,await repository.create(actor,body));
 if(id&&!kind&&method==='GET')return reply(res,200,{accountId:actor.id,project:await repository.get(actor,id)});
 if(id&&!kind&&method==='PATCH')return reply(res,200,await repository.update(actor,id,body));
 if(id&&!kind&&method==='DELETE')return reply(res,200,await repository.remove(actor,id));
 if(kind==='members'&&method==='GET')return reply(res,200,{accountId:actor.id,members:await repository.members(actor,id)});
 if(kind==='members'&&method==='PUT')return reply(res,200,await repository.replaceMembers(actor,id,body));
 return reply(res,405,{error:'Method not allowed'});
 }catch(e){const status=Number.isInteger(e.status)?e.status:e.code==='ER_DUP_ENTRY'||e.code==='ER_ROW_IS_REFERENCED_2'?409:e instanceof URIError?400:500;return reply(res,status,{code:e.code==='DUPLICATE_RESOURCE_NAME'?e.code:undefined,error:e.status?e.message:status===409?'資料衝突，請重新整理。':'專案服務暫時無法使用。'});}
}
