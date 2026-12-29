import { randomUUID } from 'node:crypto';
import { projectAccess, readProjectContext } from './projectAccess.js';
import { revokeInvalidProjectInvitations, visibleInvitations } from './pendingInvitations.js';
import { invitationDays, normalizeTeamEmail, teamVerifiedEmailSql } from './teamRepository.js';

const rows = async (db, sql, args = []) => (await db.execute(sql, args))[0];
const one = async (db, sql, args = []) => (await rows(db, sql, args))[0];
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const roles = new Set(['編輯者', '檢視者']);
const live = "status='pending' AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP(3))";

function emailValue(value) {
  const email = normalizeTeamEmail(value);
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, '請輸入有效的 Email。');
  return email;
}

export function createProjectInvitationRepository(pool, { journal, checkSession } = {}) {
  async function transaction(projectId, actor, work) {
    // Match project writes: team lock first, then project lock. The routing read
    // is repeated after the locks so a concurrent move cannot change scope.
    const route = await one(pool, 'SELECT team_id FROM projects WHERE id=?', [projectId]);
    if (!route) fail(404, '找不到專案或邀請。');
    const db = await pool.getConnection();
    try {
      await db.execute('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await db.beginTransaction();
      if (!await one(db, 'SELECT id FROM teams WHERE id=? FOR UPDATE', [route.team_id])) fail(404, '找不到專案或邀請。');
      const context = await readProjectContext(db, projectId, actor.id, { lock: true });
      if (!context || context.teamId !== route.team_id) fail(409, '專案歸屬已變更，請重新整理。');
      const fresh = checkSession ? await checkSession(db) : actor;
      if (!fresh || fresh.id !== actor.id || normalizeTeamEmail(fresh.email) !== normalizeTeamEmail(actor.email)) fail(401, '會員工作階段已變更。');
      const result = await work(db, fresh, context);
      await db.commit();
      return result;
    } catch (error) {
      await db.rollback().catch(() => {});
      throw error;
    } finally {
      db.release();
    }
  }

  function requireManager(context, actor) {
    const access = projectAccess(context, actor.id);
    if (!access.canView) fail(404, '找不到專案或沒有權限。');
    if (!access.canManage || !access.teamMember) fail(403, '沒有專案成員管理權限。');
  }

  async function requireInvitationManager(actor, projectId) {
    requireManager(await readProjectContext(pool, projectId, actor.id), actor);
  }

  async function sendInvite(actor, projectId, input) {
    const email = emailValue(input.email);
    const role = input.role;
    if (!roles.has(role)) fail(400, '角色必須是編輯者或檢視者。');
    const days = invitationDays(input.duration);
    return transaction(projectId, actor, async (db, fresh, context) => {
      requireManager(context, fresh);
      if (email === normalizeTeamEmail(fresh.email)) fail(400, '不能邀請自己。');
      const matches = await rows(db, 'SELECT id FROM user_accounts WHERE LOWER(email)=? LIMIT 2', [email]);
      if (!matches.length) throw Object.assign(Error('此 Email 尚未註冊，請對方先完成註冊。'), {
        status: 400, code: 'PROJECT_MEMBER_UNREGISTERED',
      });
      if (matches.length !== 1) fail(409, 'Email 對應多個帳號，請先確認會員身分。');
      const recipient = await one(db, 'SELECT id,email FROM user_accounts WHERE id=? FOR UPDATE', [matches[0].id]);
      if (!recipient || normalizeTeamEmail(recipient.email) !== email) fail(409, '會員 Email 已變更，請重新查詢。');
      if (await one(db, 'SELECT 1 FROM team_members WHERE team_id=? AND user_id=?', [context.teamId, recipient.id])) fail(409, '已是團隊成員，請至專案成員名單設定權限。');
      const grant = await one(db, 'SELECT role FROM project_members WHERE project_id=? AND user_id=? FOR UPDATE', [projectId, recipient.id]);
      if (grant && grant.role !== 'blocked') fail(409, '此會員已有專案存取權限。');
      await db.execute("UPDATE project_invitations SET status='expired',pending_slot=NULL,responded_at=CURRENT_TIMESTAMP(3) WHERE project_id=? AND invited_user_id=? AND status='pending' AND expires_at<=CURRENT_TIMESTAMP(3)", [projectId, recipient.id]);
      if (await one(db, `SELECT 1 FROM project_invitations WHERE project_id=? AND invited_user_id=? AND ${live} FOR UPDATE`, [projectId, recipient.id])) {
        const revoked = await revokeInvalidProjectInvitations(db, { projectId, recipientId: recipient.id });
        if (!revoked.length) fail(409, '已發送邀請，正在等待對方接受。');
      }
      const before = await journal?.capture(db, 'project', projectId);
      const id = randomUUID();
      await db.execute(`INSERT INTO project_invitations (id,project_id,invited_user_id,email_snapshot,invited_by_user_id,role,status,created_at,expires_at,pending_slot)
        VALUES (?,?,?,?,?,?,'pending',CURRENT_TIMESTAMP(3),IF(? IS NULL,NULL,DATE_ADD(CURRENT_TIMESTAMP(3),INTERVAL ? DAY)),1)`,
      [id, projectId, recipient.id, email, fresh.id, role, days, days]);
      await journal?.append(db, { actor: fresh, action: 'project.invitation.created', type: 'project', id: projectId, before, detail: { invitationId: id } });
      return { id, projectId, status: 'pending' };
    });
  }

  async function invitations(actor, projectId) {
    return transaction(projectId, actor, async (db, fresh, context) => {
      requireManager(context, fresh);
      const items = await rows(db, `SELECT i.id,i.invited_user_id AS userId,i.email_snapshot AS email,i.role,
        CASE WHEN i.status='pending' AND i.expires_at<=CURRENT_TIMESTAMP(3) THEN 'expired' ELSE i.status END AS status,
        i.created_at AS createdAt,i.expires_at AS expiresAt,i.responded_at AS respondedAt
        FROM project_invitations i WHERE i.project_id=? ORDER BY i.created_at DESC`, [projectId]);
      return visibleInvitations(db, 'project', items, { projectId });
    });
  }

  async function inbox(actor) {
    const items = await rows(pool, `SELECT i.id,i.project_id AS projectId,p.name AS projectName,i.email_snapshot AS email,i.role,i.status,
      i.created_at AS createdAt,i.expires_at AS expiresAt
      FROM project_invitations i JOIN projects p ON p.id=i.project_id
      WHERE i.invited_user_id=? AND i.email_snapshot=? AND ${live}
      ORDER BY i.created_at DESC`, [actor.id, normalizeTeamEmail(actor.email)]);
    return visibleInvitations(pool, 'project', items, { inboxId: actor.id });
  }

  async function respond(actor, invitationId, accept, expectedRole) {
    const route = await one(pool, 'SELECT project_id FROM project_invitations WHERE id=? AND invited_user_id=?', [invitationId, actor.id]);
    if (!route) fail(404, '找不到有效邀請。');
    const result = await transaction(route.project_id, actor, async (db, fresh, context) => {
      const item = await one(db, `SELECT * FROM project_invitations WHERE id=? AND project_id=? AND invited_user_id=? AND email_snapshot=? AND ${live} FOR UPDATE`,
        [invitationId, route.project_id, fresh.id, normalizeTeamEmail(fresh.email)]);
      if (!item) fail(404, '邀請不存在、已處理或已逾期。');
      if (expectedRole !== undefined && expectedRole !== item.role) fail(409, '邀請權限已變更，請重新確認。');
      const before = await journal?.capture(db, 'project', route.project_id, accept ? [fresh.id] : undefined);
      if (accept) {
        const inviterContext = await readProjectContext(db, route.project_id, item.invited_by_user_id);
        const inviterAccess = projectAccess(inviterContext, item.invited_by_user_id);
        if (!inviterAccess.canManage || !inviterAccess.teamMember) {
          await db.execute("UPDATE project_invitations SET status='revoked',pending_slot=NULL,responded_at=CURRENT_TIMESTAMP(3) WHERE id=?", [invitationId]);
          await journal?.append(db, { actor: fresh, action: 'project.invitation.revoked', type: 'project', id: route.project_id, before, detail: { invitationId, reason: 'inviter_access_lost' } });
          return { invalidated: true };
        }
        if (!roles.has(item.role)) fail(409, '邀請角色無效。');
        if (await one(db, 'SELECT 1 FROM team_members WHERE team_id=? AND user_id=?', [context.teamId, fresh.id])) fail(409, '已是團隊成員，請由專案管理者設定權限。');
        const account = await one(db, `SELECT u.id,u.email,(${teamVerifiedEmailSql}) AS verified FROM user_accounts u WHERE u.id=? FOR UPDATE`, [fresh.id]);
        if (!account || normalizeTeamEmail(account.email) !== item.email_snapshot) fail(403, '受邀會員 Email 已變更。');
        const grant = await one(db, 'SELECT role,source FROM project_members WHERE project_id=? AND user_id=? FOR UPDATE', [route.project_id, fresh.id]);
        if (grant && (grant.role !== 'blocked' || grant.source !== 'external')) fail(409, '已存在有效授權或封鎖狀態已變更。');
        const { count } = await one(db, "SELECT COUNT(*) AS count FROM project_members WHERE project_id=? AND role<>'blocked'", [route.project_id]);
        if (Number(count) >= 200) fail(400, '專案成員已達 200 人上限。');
        if (grant) await db.execute("UPDATE project_members SET role=?,source='external' WHERE project_id=? AND user_id=?", [item.role, route.project_id, fresh.id]);
        else await db.execute("INSERT INTO project_members(project_id,user_id,role,source) VALUES (?,?,?,'external')", [route.project_id, fresh.id, item.role]);
        // An accepted board-only share has its own role. Preserve that role as
        // a board override before project membership makes the direct grant
        // inapplicable. Existing rules (especially an explicit block) win.
        const directShares = await rows(db, `SELECT m.board_id AS boardId,m.role
          FROM board_members m JOIN boards b ON b.id=m.board_id
          WHERE b.project_id=? AND m.user_id=? AND m.revoked_at IS NULL FOR UPDATE`, [route.project_id, fresh.id]);
        for (const share of directShares) {
          if (!roles.has(share.role)) fail(409, '既有白板分享角色無效，請管理者檢查。');
          await db.execute(`INSERT INTO board_member_rules(board_id,user_id,is_allowed,role_override)
            VALUES (?,?,1,?) ON DUPLICATE KEY UPDATE user_id=user_id`, [share.boardId, fresh.id, share.role]);
          await db.execute(`UPDATE board_members SET revoked_at=CURRENT_TIMESTAMP(3),updated_at=CURRENT_TIMESTAMP(3)
            WHERE board_id=? AND user_id=? AND revoked_at IS NULL`, [share.boardId, fresh.id]);
        }
        await db.execute(`UPDATE board_invitations i JOIN boards b ON b.id=i.board_id
          SET i.status='已撤銷',i.pending_slot=NULL,i.responded_at=CURRENT_TIMESTAMP(3)
          WHERE b.project_id=? AND i.invited_user_id=? AND i.status='待接受'`, [route.project_id, fresh.id]);
        await db.execute("UPDATE project_invitations SET status='accepted',pending_slot=NULL,responded_at=CURRENT_TIMESTAMP(3),verification_deferred_at=IF(?,CURRENT_TIMESTAMP(3),NULL) WHERE id=?", [Number(!account.verified), invitationId]);
      } else {
        await db.execute("UPDATE project_invitations SET status='rejected',pending_slot=NULL,responded_at=CURRENT_TIMESTAMP(3) WHERE id=?", [invitationId]);
      }
      await journal?.append(db, { actor: fresh, action: accept ? 'project.invitation.accepted' : 'project.invitation.rejected', type: 'project', id: route.project_id, before, detail: { invitationId, userId: fresh.id, role: item.role } });
      return { ok: true, projectId: route.project_id };
    });
    // Commit the revocation before returning a conflict to a stale client.
    if (result.invalidated) fail(409, '邀請者已失去專案管理權限，請重新取得邀請。');
    return result;
  }

  async function revoke(actor, projectId, invitationId) {
    return transaction(projectId, actor, async (db, fresh, context) => {
      requireManager(context, fresh);
      const item = await one(db, `SELECT id FROM project_invitations WHERE id=? AND project_id=? AND ${live} FOR UPDATE`, [invitationId, projectId]);
      if (!item) fail(404, '找不到待接受的邀請。');
      const before = await journal?.capture(db, 'project', projectId);
      await db.execute("UPDATE project_invitations SET status='revoked',pending_slot=NULL,responded_at=CURRENT_TIMESTAMP(3) WHERE id=?", [invitationId]);
      await journal?.append(db, { actor: fresh, action: 'project.invitation.revoked', type: 'project', id: projectId, before, detail: { invitationId } });
      return { ok: true };
    });
  }

  async function editInvitationRole(actor, projectId, invitationId, { role, expectedRole }) {
    if (!roles.has(role) || !roles.has(expectedRole)) fail(400, '角色必須是編輯者或檢視者。');
    return transaction(projectId, actor, async (db, fresh, context) => {
      requireManager(context, fresh);
      const item = await one(db, `SELECT role FROM project_invitations WHERE id=? AND project_id=? AND ${live} FOR UPDATE`, [invitationId, projectId]);
      if (!item) fail(404, '找不到待接受的邀請。');
      if (item.role !== expectedRole) fail(409, '邀請權限已變更，請重新整理。');
      if (item.role === role) return { ok: true };
      const before = await journal?.capture(db, 'project', projectId);
      const result = await rows(db, `UPDATE project_invitations SET role=? WHERE id=? AND project_id=? AND ${live}`, [role, invitationId, projectId]);
      if (!result.affectedRows) fail(404, '找不到待接受的邀請。');
      await journal?.append(db, { actor: fresh, action: 'project.invitation.role.changed', type: 'project', id: projectId, before,
        detail: { invitationId, oldRole: item.role, newRole: role } });
      return { ok: true };
    });
  }

  return { requireInvitationManager, sendInvite, invitations, inbox, respond, revoke, editInvitationRole };
}
