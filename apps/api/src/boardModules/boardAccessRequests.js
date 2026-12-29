import { randomUUID } from 'node:crypto';
import { projectAccess } from '../projectAccess.js';
import { revokeInvalidBoardInvitations, visibleInvitations } from '../pendingInvitations.js';

const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
const rows = async (db, sql, args) => (await db.execute(sql, args))[0];
const one = async (...args) => (await rows(...args))[0];
const pending = "status='pending' AND pending_slot=1";
const canWrite = (role) => ['owner', 'editor', 'guest-editor'].includes(role);
const activeInvite = `SELECT id FROM board_invitations WHERE board_id=? AND invited_user_id=?
  AND status='待接受' AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP(3))`;
export const avatarSql = `IF(OCTET_LENGTH(u.avatar_data)<=64000 AND u.avatar_mime_type IN ('image/png','image/jpeg','image/webp'),
  CONCAT('data:',u.avatar_mime_type,';base64,',TO_BASE64(u.avatar_data)),NULL) AS avatar`;

export function boardRequests({ transaction, manager, acl, context, storage, validRole }) {
  const roleOf = (db, boardId, user) => acl.getBoardRole(db, { boardId, userId: user.id, email: user.email });
  const excluded = async (db, boardId, userId) =>
    projectAccess(await context(db, boardId, userId, storage), userId).excluded;
  // Before creating or approving a request, release stale invitations under the board lock.
  async function hasPendingInvitation(db, boardId, recipientId) {
    if (!await one(db, activeInvite, [boardId, recipientId])) return false;
    const revoked = await revokeInvalidBoardInvitations(db, { boardId, recipientId, acl });
    return revoked.length === 0;
  }
  async function listRequests(db, boardId) {
    return rows(
      db,
      `SELECT r.id,r.user_id AS userId,r.role AS permission,r.reason,r.created_at AS createdAt,
      u.display_name AS name,u.email,${avatarSql} FROM board_access_requests r JOIN user_accounts u ON u.id=r.user_id
      WHERE r.board_id=? AND r.status='pending' ORDER BY r.created_at`,
      [boardId],
    );
  }
  function own(actor, boardId) {
    return transaction(boardId, actor, async (db, a) => {
      const request = await one(
        db,
        `SELECT id,role AS permission FROM board_access_requests WHERE board_id=? AND user_id=? AND ${pending}`,
        [boardId, a.id],
      );
      // Keep an old request cancellable without exposing project or board details.
      if (await excluded(db, boardId, a.id))
        return { request: request ?? null, invitationId: null, projectAccessRequired: true };
      const invite = await one(db, activeInvite + ' AND email_snapshot=?', [boardId, a.id, a.email.toLowerCase()]);
      const [visible] = invite ? await visibleInvitations(db, 'board', [{ id: invite.id, status: '待接受' }],
        { boardId, recipientId: a.id, acl }) : [];
      return { request: request ?? null, invitationId: visible?.id ?? null };
    });
  }
  function submit(actor, boardId, input) {
    const role = validRole(input.permission);
    const reason = input.reason ?? '';
    if (typeof reason !== 'string' || reason.length > 400) fail(400, '申請理由限 400 字。');
    return transaction(
      boardId,
      actor,
      async (db, a, before) => {
        if (await excluded(db, boardId, a.id)) fail(403, '請先聯絡專案管理者恢復專案權限，再申請白板存取。');
        const existing = await roleOf(db, boardId, a);
        if (canWrite(existing) || (existing && role === '檢視者')) fail(409, '你已擁有所需權限。');
        const args = [boardId, a.id];
        if (await hasPendingInvitation(db, boardId, a.id)) fail(409, '已有待接受邀請，請先查看邀請。');
        // Serialize the per-account limit even when requests target different boards.
        await db.execute('SELECT id FROM user_accounts WHERE id=? FOR UPDATE', [a.id]);
        const recent = await rows(
          db,
          `SELECT board_id AS boardId FROM board_access_requests
        WHERE user_id=? AND created_at>CURRENT_TIMESTAMP(3)-INTERVAL 1 HOUR LIMIT 10 FOR UPDATE`,
          [a.id],
        );
        if (
          await one(
            db,
            `SELECT id FROM board_access_requests WHERE board_id=? AND user_id=? AND ${pending} FOR UPDATE`,
            args,
          )
        )
          fail(409, '申請正在等待審核。');
        if (recent.length >= 10 || recent.filter((r) => r.boardId === boardId).length >= 3)
          fail(429, '申請次數過多，請稍後再試。');
        const id = randomUUID();
        const notices = [];
        for (const [userId, access] of before?.roles ?? [])
          if (['owner', 'editor'].includes(access)) notices.push({ userId, kind: 'request.created', key: id });
        if (!notices.length) fail(409, '暫時無法送出申請。');
        await db.execute(
          `INSERT INTO board_access_requests (id,board_id,user_id,role,reason,status,pending_slot)
        VALUES (?,?,?,?,?,'pending',1)`,
          [id, ...args, role, reason.trim()],
        );
        return { ok: true, id, notices, auditDetail: { requestId: id, role } };
      },
      'board.request.created',
    );
  }
  function decide(actor, boardId, id, decision) {
    if (!['approve', 'reject', 'cancel'].includes(decision)) fail(400, '無效的審核操作。');
    return transaction(
      boardId,
      actor,
      async (db, a) => {
        const cancel = decision === 'cancel';
        if (!cancel) await manager(db, boardId, a);
        const r = await one(
          db,
          `SELECT r.user_id AS userId,r.role,u.email FROM board_access_requests r
        JOIN user_accounts u ON u.id=r.user_id WHERE r.id=? AND r.board_id=? AND r.status='pending' FOR UPDATE`,
          [id, boardId],
        );
        if (!r || (cancel ? r.userId !== a.id : r.userId === a.id)) fail(409, '申請不存在或已處理。');
        const approved = decision === 'approve';
        if (approved) {
          const user = { id: r.userId, email: r.email };
          const current = await roleOf(db, boardId, user);
          const role = validRole(r.role);
          if (!canWrite(current) && (!current || role === '編輯者')) {
            const c = await context(db, boardId, user.id, storage);
            const access = projectAccess(c, user.id);
            if (access.excluded) fail(403, '請先恢復這位會員的專案權限。');
            if (c.projectVisibility === 'Private' && !current && !access.canView)
              fail(403, '請先確認申請人的私人專案存取資格。');
            if (access.canView) {
              await db.execute(
                `INSERT INTO board_member_rules(board_id,user_id,is_allowed,role_override)
              VALUES (?,?,1,?) ON DUPLICATE KEY UPDATE is_allowed=1,role_override=VALUES(role_override)`,
                [boardId, user.id, role],
              );
            } else {
              if (await hasPendingInvitation(db, boardId, user.id)) fail(409, '已有待接受邀請，請先處理邀請。');
              // Preserve the composite grant FK. The applicant already opted in; record the actual origin.
              await db.execute(
                `INSERT INTO board_invitations (id,board_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,origin,created_at,responded_at)
              VALUES (?,?,?,?,?,?,'已接受','request',CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3))`,
                [id, boardId, user.id, user.email.toLowerCase(), a.id, role],
              );
              await db.execute(
                `INSERT INTO board_members (board_id,user_id,source_invitation_id,role,granted_at,updated_at)
              VALUES (?,?,?,?,CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE source_invitation_id=VALUES(source_invitation_id),
              role=VALUES(role),granted_at=VALUES(granted_at),updated_at=VALUES(updated_at),revoked_at=NULL`,
                [boardId, user.id, id, role],
              );
            }
            const effective = await roleOf(db, boardId, user);
            if (!effective || (role === '編輯者' && !canWrite(effective))) fail(409, '目前專案規則不允許此授權。');
          }
        }
        const status = cancel ? 'cancelled' : approved ? 'approved' : 'rejected';
        const result = await rows(
          db,
          `UPDATE board_access_requests SET status=?,pending_slot=NULL,reviewer_id=?,responded_at=CURRENT_TIMESTAMP(3)
         WHERE id=? AND board_id=? AND ${pending}`,
          [status, cancel ? null : a.id, id, boardId],
        );
        if (result.affectedRows !== 1) fail(409, '申請已處理。');
        return {
          ok: true,
          accessChanged: approved,
          auditDetail: { requestId: id, userId: r.userId, status },
          notices: cancel ? [] : [{ userId: r.userId, kind: 'request.' + status, key: id }],
        };
      },
      'board.request.' + decision,
    );
  }
  return { own, submit, decide, listRequests };
}
