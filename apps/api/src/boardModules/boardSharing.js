import { readJsonBody } from '../readJsonBody.js';
import { getAccountSession, isMemberSession } from '../accountSessions.js';
import { createBoardShareRepository } from './boardShareRepository.js';
import { protectMutationOrigin } from '../security/requestOrigin.js';

const reply=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(body));return true;};
const rates=new Map();
function overLimit(userId,kind) {
  const now=Date.now();
  for(const [key,slot] of rates)if(slot.until<=now)rates.delete(key);
  const key=userId+':'+kind;
  if(!rates.has(key)){
    if(rates.size>=5000)return true;
    rates.set(key,{until:now+60000,count:0});
  }
  return ++rates.get(key).count>(kind==='email-registration'?30:12);
}
// Preserve existing URL family for the original Dialog and inbox; no redeemable token route.
export async function handleBoardSharingRequest({req,res,pathname,pool,allowedOrigins=new Set(),rooms,journal,repository=createBoardShareRepository(pool,{checkSession:db=>getAccountSession(db,req),journal})}){
  const inbox=pathname.match(/^\/api\/board-guest-invitations(?:\/([^/]+)\/(accept|reject))?$/);
  const board=pathname.match(/^\/api\/boards\/([^/]+)\/(sharing|guests|email-registration|access-requests)(?:\/([^/]+))?$/);
  if(!inbox&&!board)return false;
  if(protectMutationOrigin(req,res,pathname,allowedOrigins))return true;
  try{
    const actor=await getAccountSession(pool,req);if(!actor)return reply(res,401,{error:'請先登入。'});
    const method=req.method;let body={};
    if(method!=='GET'){
      body=await readJsonBody(req,32000);
      if(!body||typeof body!=='object'||Array.isArray(body))return reply(res,400,{error:'資料格式錯誤。'});
      if(body.expectedAccountId!==actor.id)return reply(res,409,{error:'會員工作階段已變更，請重新整理。'});
    }
    let result,status=200,boardId;
    if(inbox){
      if(!inbox[1]&&method==='GET')return reply(res,200,{accountId:actor.id,invitations:await repository.inbox(actor)});
      if(inbox[1]&&method==='POST'){result=await repository.respond(actor,decodeURIComponent(inbox[1]),inbox[2]==='accept',body.expectedRole);boardId=result.boardId;}
    }else{
      boardId=decodeURIComponent(board[1]);const kind=board[2],id=board[3]&&decodeURIComponent(board[3]);
      if(kind==='email-registration'&&!id&&method==='POST'){
        if(!isMemberSession(actor))return reply(res,401,{error:'請先登入。'});
        if(overLimit(actor.id,kind))return reply(res,429,{error:'查詢過於頻繁，請稍後再試。'});
        if(Object.keys(body).some(key=>key!=='email'&&key!=='expectedAccountId'))return reply(res,400,{error:'請輸入單一完整 Email。'});
        const {registered}=await repository.emailRegistration(actor,boardId,body.email);
        return reply(res,200,{registered,accountId:actor.id});
      }
      if(kind==='access-requests'){
        if(!id&&method==='GET')result=await repository.own(actor,boardId);
        if(!id&&method==='POST'){
          if(overLimit(actor.id,kind))return reply(res,429,{error:'申請過於頻繁，請稍後再試。'});
          result=await repository.submit(actor,boardId,body);status=201;
        }
        if(id&&method==='POST')result=await repository.decide(actor,boardId,id,body.decision);
      }
      if(kind==='sharing'&&!id&&method==='GET')return reply(res,200,{accountId:actor.id,...await repository.sharing(actor,boardId)});
      if(kind==='sharing'&&!id&&method==='PUT')result=await repository.updateRules(actor,boardId,body);
      if(kind==='guests'&&!id&&method==='POST'){result=await repository.invite(actor,boardId,body);status=201;}
      // Mutation uses an immutable invitation ID, never an email address that can be reassigned.
      if(kind==='guests'&&['PUT','DELETE'].includes(method))result=await repository.change(actor,boardId,id??body.invitationId,body.permission,method==='DELETE',body.expectedStatus,body.expectedRole);
    }
    if(!result)return reply(res,405,{error:'Method not allowed'});
    // After commit only. Existing local recheck; cross-process invalidation is S09.
    try{if(boardId&&(result.accessChanged===true||(board?.[2]==='sharing'&&method==='PUT')))await rooms?.recheckBoardAccess?.(boardId);}catch{/* committed mutation remains successful */}
    return reply(res,status,{...result,accountId:actor.id});
  }catch(e){const status=e.status??(e.code==='ER_DUP_ENTRY'||e.code==='ER_LOCK_DEADLOCK'?409:e instanceof URIError?400:500);return reply(res,status,{error:e.status?e.message:status===409?'資料衝突，請重新整理後再試。':'分享設定服務暫時無法使用。'});}
}
