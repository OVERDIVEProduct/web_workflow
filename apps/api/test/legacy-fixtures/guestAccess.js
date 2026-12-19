import { readJsonBody } from "../../src/readJsonBody.js";
import { randomBytes, randomUUID } from 'node:crypto';
import { getAccountSession, hashSessionToken } from '../../src/accountSessions.js';
import { establishAnonymousSession } from './anonymousSessions.js';
import { isBoardId } from '../../src/boardModules/mysqlBoardRepository.js';

export async function handleGuestAccess({req, res, pathname, pool, service, adapter, allowedOrigins, collaborationRooms}) {
  const match = pathname.match(/^\/api\/boards\/([^/]+)\/guest-(invite|redeem)$/);
  if (!match) return false;
  const reply = (status, body) => { res.writeHead(status, {'content-type':'application/json; charset=utf-8','cache-control':'no-store'}); res.end(JSON.stringify(body)); return true; };
  if (adapter?.supportsPersonalBoards !== true) return reply(404, {error:'訪客邀請目前未啟用。'});
  if (!req.headers.origin || !allowedOrigins.has(req.headers.origin)) return reply(403,{error:'來源未授權。'});
  if (!['POST','DELETE'].includes(req.method) || (match[2] === 'redeem' && req.method !== 'POST')) return reply(405,{error:'Method not allowed'});
  try {
    const boardId = decodeURIComponent(match[1]);
    if (!isBoardId(boardId)) return reply(400,{error:'白板 ID 無效。'});
    const member = await getAccountSession(pool,req);
    if (match[2] === 'invite') {
      if (!member) return reply(401,{error:'請先登入。'});
      const result = await service.repository.transaction(async connection => {
        // Serialize invitation changes with durable writes and board deletion.
        if (!await service.repository.lockBoard(connection, boardId)) return null;
        if (!await adapter.authorizeBoard(connection,{userId:member.id,email:member.email,boardId,action:'board:delete'})) return null;
        const [personalBoard] = await connection.execute('SELECT id FROM boards WHERE id = ? AND project_id IS NULL AND direct_team_id IS NULL AND deleted_at IS NULL LIMIT 1', [boardId]);
        if (!personalBoard.length) return null;
        if (req.method === 'DELETE') {
          await connection.execute('UPDATE board_guest_invites SET revoked_at = UTC_TIMESTAMP(3) WHERE board_id = ? AND revoked_at IS NULL',[boardId]);
          return {revoked:true};
        }
        const token = randomBytes(32).toString('base64url');
        await connection.execute(`INSERT INTO board_guest_invites (id,board_id,token_hash,expires_at) VALUES (?,?,?,DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 7 DAY))`,[randomUUID(),boardId,hashSessionToken(token)]);
        return {token,validDays:7};
      });
      if (result?.revoked) collaborationRooms?.closeGuests?.(boardId);
      return result ? reply(200,result) : reply(403,{error:'僅個人白板擁有者可管理邀請。'});
    }
    if (member) return reply(409,{error:'請在未登入的瀏覽器開啟匿名訪客邀請。'});
    let token;
    try { token = (await readJsonBody(req, 4096)).token; }
    catch (error) { return reply(error.status === 413 ? 413 : 400, {error:'邀請格式錯誤或超過大小限制。'}); }
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return reply(400,{error:'邀請格式錯誤。'});
    // Check the invite before issuing any anonymous DB session.
    const [active] = await pool.execute(`SELECT i.id FROM board_guest_invites i JOIN boards b ON b.id=i.board_id WHERE i.board_id=? AND i.token_hash=? AND i.revoked_at IS NULL AND i.expires_at>UTC_TIMESTAMP(3) AND b.deleted_at IS NULL AND b.project_id IS NULL AND b.direct_team_id IS NULL AND b.created_by_user_id IS NOT NULL LIMIT 1`,[boardId,hashSessionToken(token)]);
    if (!active.length) return reply(403,{error:'邀請無效或已失效。'});
    const identity = await establishAnonymousSession(pool,req,{secure:req.headers.origin.startsWith('https:')});
    const granted = await service.repository.transaction(async connection => {
      if (!await service.repository.lockBoard(connection, boardId)) return false;
      const [rows] = await connection.execute(`SELECT i.id FROM board_guest_invites i JOIN boards b ON b.id=i.board_id WHERE i.board_id=? AND i.token_hash=? AND i.revoked_at IS NULL AND i.expires_at>UTC_TIMESTAMP(3) AND b.deleted_at IS NULL AND b.project_id IS NULL AND b.direct_team_id IS NULL AND b.created_by_user_id IS NOT NULL FOR UPDATE`,[boardId,hashSessionToken(token)]);
      if (!rows.length) return false;
      await connection.execute('INSERT IGNORE INTO board_guest_grants (board_id,invite_id,anonymous_session_id) VALUES (?,?,?)',[boardId,rows[0].id,identity.session.anonymousSessionId]);
      return true;
    });
    if (!granted) return reply(403,{error:'邀請已失效。'});
    res.setHeader('Set-Cookie',identity.cookie);
    return reply(200,{id:identity.session.anonymousSessionId,displayName:identity.session.display_name,color:identity.session.color});
  } catch { return reply(503,{error:'訪客邀請服務暫時無法使用，請確認 S4.1 資料表已安裝。'}); }
}
