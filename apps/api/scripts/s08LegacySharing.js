// Legacy active records are copied only with an explicit per-board reviewed mapping.
// Historical inactive rows, anonymous grants, and all original legacy tables remain untouched.
const roleOk=r=>['檢視者','編輯者'].includes(r);
const normalize=s=>typeof s==='string'?s.trim().toLowerCase():'';
const rows=async(db,sql,args=[]) => (await db.execute(sql,args))[0];
const key=(board,email)=>JSON.stringify([board,email]);
export async function planLegacyBoardSharing(db,mapping){
  if(!Array.isArray(mapping))throw Error('Identity map must be a JSON array of {boardId,email,userId}.');
  const map=new Map();for(const m of mapping){
    if(typeof m?.boardId!=='string'||typeof m?.email!=='string'||m.email!==normalize(m.email)||typeof m?.userId!=='string'||!m.userId||map.has(key(m.boardId,m.email)))throw Error('Invalid or duplicate identity mapping.');
    map.set(key(m.boardId,m.email),m.userId);
  }
  const scope=`JOIN boards b ON b.id=x.board_id LEFT JOIN projects p ON p.id=b.project_id`;
  const allowed=await rows(db,`SELECT x.board_id,x.email,COALESCE(b.direct_team_id,p.team_id) AS team_id FROM board_allowed_members x ${scope} WHERE b.deleted_at IS NULL ORDER BY x.board_id,x.email`);
  const overrides=await rows(db,`SELECT x.board_id,x.email,x.permission,COALESCE(b.direct_team_id,p.team_id) AS team_id FROM board_member_permissions x ${scope} WHERE b.deleted_at IS NULL ORDER BY x.board_id,x.email`);
  const oldInvites=await rows(db,`SELECT x.*,COALESCE(b.direct_team_id,p.team_id) AS team_id FROM board_team_guest_invitations x ${scope} WHERE b.deleted_at IS NULL AND x.revoked_at IS NULL AND (x.status='已接受' OR (x.status='待接受' AND x.expires_at>CURRENT_TIMESTAMP)) ORDER BY x.board_id,x.id`);
  const issues=[],resolved=new Map(),ruleMap=new Map(),invitations=[],active=new Set();
  async function resolve(r){
    const k=key(r.board_id,r.email);
    if(resolved.has(k))return resolved.get(k);
    const uid=map.get(k);
    if(!r.team_id||r.email!==normalize(r.email)||!uid){issues.push({boardId:r.board_id,email:r.email,reason:!r.team_id?'legacy personal scope not previously supported':!uid?'reviewed mapping required':'noncanonical legacy email'});resolved.set(k,null);return null;}
    // Do not choose an account based on email alone. Require the explicitly reviewed ID AND a unique current email match.
    const accounts=await rows(db,'SELECT id,email FROM user_accounts WHERE LOWER(email)=? LIMIT 2',[r.email]);
    if(accounts.length!==1||accounts[0].id!==uid){issues.push({boardId:r.board_id,email:r.email,reason:'reviewed ID no longer matches a unique current account'});resolved.set(k,null);return null;}
    resolved.set(k,uid);return uid;
  }
  for(const [records,isAllowed] of [[allowed,true],[overrides,false]])for(const r of records){
    const uid=await resolve(r);if(!uid)continue;
    if(!isAllowed&&!roleOk(r.permission)){issues.push({boardId:r.board_id,email:r.email,reason:'invalid role'});continue;}
    const k=key(r.board_id,uid),rule=ruleMap.get(k)??{board_id:r.board_id,user_id:uid,is_allowed:0,role_override:null};
    if(isAllowed)rule.is_allowed=1;else rule.role_override=r.permission;ruleMap.set(k,rule);
  }
  for(const i of oldInvites){
    const uid=await resolve(i);if(!uid)continue;
    const k=key(i.board_id,uid);
    if(active.has(k)||!roleOk(i.permission)||!i.created_at||!i.expires_at||(i.status==='已接受'&&!i.accepted_at)){issues.push({boardId:i.board_id,email:i.email,reason:'duplicate or incomplete legacy invitation/acceptance evidence'});continue;}
    active.add(k);invitations.push({id:i.id,board_id:i.board_id,user_id:uid,email:i.email,role:i.permission,status:i.status,created_at:i.created_at,expires_at:i.expires_at,accepted_at:i.accepted_at??null});
  }
  return {rules:[...ruleMap.values()],invitations,issues};
}
export async function copyLegacyBoardSharing(db,plan){
  if(plan.issues.length)throw Error('Cannot copy unresolved legacy records.');
  for(const r of plan.rules)await db.execute('INSERT INTO board_member_rules(board_id,user_id,is_allowed,role_override) VALUES (?,?,?,?)',[r.board_id,r.user_id,r.is_allowed,r.role_override]);
  for(const i of plan.invitations){
    // Preserve real legacy ID/timestamps and explicit unknown sender; never fabricate provenance.
    await db.execute(`INSERT INTO board_invitations(id,board_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,origin,created_at,expires_at,responded_at,pending_slot) VALUES (?,?,?,?,NULL,?,?,'legacy',?,?,?,?)`,[i.id,i.board_id,i.user_id,i.email,i.role,i.status,i.created_at,i.expires_at,i.accepted_at,i.status==='待接受'?1:null]);
    if(i.status==='已接受')await db.execute('INSERT INTO board_members(board_id,user_id,source_invitation_id,role,granted_at,updated_at) VALUES (?,?,?,?,?,?)',[i.board_id,i.user_id,i.id,i.role,i.accepted_at,i.accepted_at]);
  }
}
