import { randomUUID } from 'node:crypto';
import { readJsonBody } from '../readJsonBody.js';
import { getAccountSession } from '../accountSessions.js';

const TEAM = '團隊成員皆可存取';
const RESTRICTED = '僅限指定成員';
const normalizeEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const reply = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); return true; };

async function boardContext(pool, boardId, session) {
  const email = normalizeEmail(session?.email);
  if (!session?.id || !email) return null;
  const [rows] = await pool.execute(
    `SELECT b.id, b.project_id AS projectId, b.created_by_user_id AS creatorId,
            u.email AS creatorEmail, p.team_id AS teamId, t.owner_email AS ownerEmail,
            tm.role AS teamRole, COALESCE(s.access_mode, ?) AS accessMode
       FROM boards b LEFT JOIN user_accounts u ON u.id = b.created_by_user_id
       LEFT JOIN projects p ON p.id = b.project_id LEFT JOIN teams t ON t.id = p.team_id
       LEFT JOIN team_members tm ON tm.team_id = p.team_id AND tm.email = ?
       LEFT JOIN board_access_settings s ON s.board_id = b.id
      WHERE b.id = ? AND b.deleted_at IS NULL LIMIT 1`, [TEAM, email, boardId]);
  const board = rows[0];
  if (!board) return null;
  const creator = board.creatorId === session.id;
  const manager = normalizeEmail(board.ownerEmail) === email || ['擁有者', '管理員', 'owner', 'admin'].includes(board.teamRole);
  const member = Boolean(board.teamRole);
  if (creator || manager) return { board, email, creator, manager, member, canManage: true, guestPermission: null };
  if (member) {
    const [allowed] = await pool.execute('SELECT 1 FROM board_allowed_members WHERE board_id = ? AND email = ? LIMIT 1', [boardId, email]);
    const [override] = await pool.execute('SELECT permission FROM board_member_permissions WHERE board_id = ? AND email = ? LIMIT 1', [boardId, email]);
    const canRead = board.accessMode === TEAM || allowed.length > 0 || override.length > 0;
    return canRead ? { board, email, creator, manager, member, canManage: true, guestPermission: null } : null;
  }
  const [guest] = await pool.execute(`SELECT permission FROM board_team_guest_invitations
    WHERE board_id = ? AND email = ? AND status = '已接受' AND revoked_at IS NULL
    LIMIT 1`, [boardId, email]);
  if (!guest.length) return null;
  return { board, email, creator, manager, member, canManage: false, guestPermission: guest[0].permission };
}

export async function handleBoardSharingRequest({ req, res, pathname, pool, allowedOrigins = new Set() }) {
  const invitationCollection = pathname === '/api/board-guest-invitations';
  const invitationAction = pathname.match(/^\/api\/board-guest-invitations\/([^/]+)\/(accept|reject)$/);
  const match = pathname.match(/^\/api\/boards\/([^/]+)\/(sharing|guests)$/);
  if (!invitationCollection && !invitationAction && !match) return false;
  try {
    const session = await getAccountSession(pool, req);
    if (!session) return reply(res, 401, { error: '請先登入。' });
    const mutation = req.method !== 'GET';
    if (mutation && (!req.headers.origin || !allowedOrigins.has(req.headers.origin))) return reply(res, 403, { error: '來源未授權。' });

    if (invitationCollection && req.method === 'GET') {
      const [rows] = await pool.execute(`SELECT i.id, i.board_id AS boardId, b.name AS boardName, i.email, i.permission,
          i.status, i.expires_at AS expiresAt FROM board_team_guest_invitations i
        JOIN boards b ON b.id = i.board_id WHERE i.email = ? AND i.status = '待接受'
          AND i.revoked_at IS NULL AND i.expires_at > CURRENT_TIMESTAMP ORDER BY i.created_at DESC`, [normalizeEmail(session.email)]);
      return reply(res, 200, { invitations: rows });
    }
    if (invitationAction && req.method === 'POST') {
      const id = decodeURIComponent(invitationAction[1]);
      const status = invitationAction[2] === 'accept' ? '已接受' : '已拒絕';
      const [result] = await pool.execute(`UPDATE board_team_guest_invitations SET status = ?,
          accepted_at = CASE WHEN ? = '已接受' THEN CURRENT_TIMESTAMP ELSE accepted_at END
        WHERE id = ? AND email = ? AND status = '待接受' AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
        [status, status, id, normalizeEmail(session.email)]);
      if (!result.affectedRows) return reply(res, 404, { error: '邀請不存在、已撤銷或已逾期。' });
      return reply(res, 200, { ok: true });
    }
    if (!match) return reply(res, 405, { error: 'Method not allowed' });
    const boardId = decodeURIComponent(match[1]);
    const action = match[2];
    const access = await boardContext(pool, boardId, session);
    if (!access) return reply(res, 404, { error: '找不到白板或沒有存取權限。' });
    if (!access.canManage) return reply(res, 403, { error: '外部協作者不能管理分享設定。' });

    if (action === 'sharing' && req.method === 'GET') {
      const [allowed] = await pool.execute('SELECT email FROM board_allowed_members WHERE board_id = ? ORDER BY email', [boardId]);
      const [permissions] = await pool.execute('SELECT email, permission FROM board_member_permissions WHERE board_id = ? ORDER BY email', [boardId]);
      const [members] = access.board.teamId ? await pool.execute('SELECT email, role FROM team_members WHERE team_id = ? ORDER BY email', [access.board.teamId]) : [[]];
      const [guests] = await pool.execute(`SELECT id, email, permission, status, expires_at AS expiresAt, created_at AS createdAt
        FROM board_team_guest_invitations WHERE board_id = ? AND revoked_at IS NULL ORDER BY created_at DESC`, [boardId]);
      return reply(res, 200, { accessMode: access.board.accessMode, allowedMembers: allowed.map(row => row.email),
        memberPermissions: permissions, createdByEmail: normalizeEmail(access.board.creatorEmail), members, guests });
    }

    if (action === 'sharing' && req.method === 'PUT') {
      const body = await readJsonBody(req, 32000);
      const mode = body.accessMode;
      if (![TEAM, RESTRICTED].includes(mode)) return reply(res, 400, { error: '白板存取模式無效。' });
      const emails = [...new Set((Array.isArray(body.allowedMembers) ? body.allowedMembers : []).map(normalizeEmail).filter(Boolean))];
      const raw = Array.isArray(body.memberPermissions) ? body.memberPermissions : [];
      if (raw.some(item => !item || !normalizeEmail(item.email) || !['檢視者', '編輯者'].includes(item.permission))) return reply(res, 400, { error: '團隊成員白板權限無效。' });
      const overrides = [...new Map(raw.map(item => [normalizeEmail(item.email), item.permission])).entries()];
      if (!access.board.teamId && (emails.length || overrides.length)) return reply(res, 400, { error: '個人白板不能設定團隊成員權限。' });
      if (access.board.teamId) {
        const all = [...new Set([...emails, ...overrides.map(([email]) => email)])];
        if (all.length) {
          const [valid] = await pool.execute(`SELECT email FROM team_members WHERE team_id = ? AND email IN (${all.map(() => '?').join(',')})`, [access.board.teamId, ...all]);
          if (valid.length !== all.length) return reply(res, 400, { error: '只能設定給目前團隊成員。' });
        }
      }
      if (mode === RESTRICTED && access.board.teamId && !emails.includes(access.email)) emails.push(access.email);
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        await connection.execute(`INSERT INTO board_access_settings (board_id, access_mode) VALUES (?, ?)
          ON DUPLICATE KEY UPDATE access_mode = VALUES(access_mode)`, [boardId, mode]);
        await connection.execute('DELETE FROM board_allowed_members WHERE board_id = ?', [boardId]);
        for (const email of emails) await connection.execute('INSERT INTO board_allowed_members (board_id, email) VALUES (?, ?)', [boardId, email]);
        await connection.execute('DELETE FROM board_member_permissions WHERE board_id = ?', [boardId]);
        for (const [email, permission] of overrides) await connection.execute('INSERT INTO board_member_permissions (board_id, email, permission) VALUES (?, ?, ?)', [boardId, email, permission]);
        await connection.commit();
      } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
      return reply(res, 200, { ok: true, accessMode: mode });
    }

    if (action === 'guests' && req.method === 'POST') {
      const body = await readJsonBody(req, 4096);
      const email = normalizeEmail(body.email);
      const permission = body.permission;
      if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 254) return reply(res, 400, { error: '請輸入有效的 Email。' });
      if (!['檢視者', '編輯者'].includes(permission)) return reply(res, 400, { error: '外部協作者權限無效。' });
      if (!access.board.teamId) return reply(res, 400, { error: '外部協作者邀請目前僅支援團隊白板。' });
      if (access.board.teamId) {
        const [internal] = await pool.execute('SELECT 1 FROM team_members WHERE team_id = ? AND email = ? LIMIT 1', [access.board.teamId, email]);
        if (internal.length) return reply(res, 400, { error: '此 Email 已是團隊成員，請在團隊成員權限區設定。' });
      }
      const id = randomUUID();
      await pool.execute(`INSERT INTO board_team_guest_invitations (id, board_id, email, permission, status, expires_at)
        VALUES (?, ?, ?, ?, '待接受', DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 1 DAY))
        ON DUPLICATE KEY UPDATE id = VALUES(id), permission = VALUES(permission), status = '待接受',
          expires_at = VALUES(expires_at), accepted_at = NULL, revoked_at = NULL`, [id, boardId, email, permission]);
      return reply(res, 201, { ok: true, email, permission, status: '待接受', expiresInHours: 24 });
    }
    if (action === 'guests' && req.method === 'PUT') {
      const body = await readJsonBody(req, 4096);
      const email = normalizeEmail(body.email);
      if (!email || !['檢視者', '編輯者'].includes(body.permission)) return reply(res, 400, { error: '協作者 Email 或權限無效。' });
      const [result] = await pool.execute(`UPDATE board_team_guest_invitations SET permission = ? WHERE board_id = ? AND email = ?
        AND status IN ('待接受', '已接受') AND revoked_at IS NULL AND (status = '已接受' OR expires_at > CURRENT_TIMESTAMP)`, [body.permission, boardId, email]);
      if (!result.affectedRows) return reply(res, 404, { error: '找不到有效的外部協作者。' });
      return reply(res, 200, { ok: true });
    }
    if (action === 'guests' && req.method === 'DELETE') {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const email = normalizeEmail(url.searchParams.get('email'));
      if (!email) return reply(res, 400, { error: '請指定協作者 Email。' });
      const [result] = await pool.execute(`UPDATE board_team_guest_invitations SET status = '已撤銷', revoked_at = CURRENT_TIMESTAMP
        WHERE board_id = ? AND email = ? AND revoked_at IS NULL`, [boardId, email]);
      if (!result.affectedRows) return reply(res, 404, { error: '找不到可撤銷的協作者或邀請。' });
      return reply(res, 200, { ok: true });
    }
    return reply(res, 405, { error: 'Method not allowed' });
  } catch (error) {
    return reply(res, Number.isInteger(error.status) ? error.status : 500, { error: error.status ? error.message : '分享設定服務暫時無法使用。' });
  }
}
